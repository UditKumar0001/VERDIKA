import { Router } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { User } from '../models/User.js';
import { db } from '../config/db.js';
import { Company } from '../models/Company.js';
import { CompanyInvite } from '../models/CompanyInvite.js';
import { authLimiter } from '../middleware/rateLimiter.js';
import { requireAuth } from '../middleware/authMiddleware.js';
import { validateSignupInput, validateLoginInput } from '../utils/validators.js';
import { logger } from '../utils/logger.js';

const router = Router();

const generateToken = (user, company = null) => {
  return jwt.sign(
    {
      id: user.id,
      company_id: user.company_id || (company ? company.id : null),
      companyId: user.company_id || (company ? company.id : null),
      email: user.email,
      name: user.name,
      role: user.role
    },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn }
  );
};

const setAuthCookie = (res, token) => {
  const isProduction =
    config.nodeEnv === 'production' ||
    process.env.NODE_ENV === 'production' ||
    Boolean(process.env.RENDER) ||
    Boolean(process.env.VERCEL);

  res.cookie('token', token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
  });
};

/**
 * GET /api/auth/superadmin-session
 * Direct session generator for platform owner dashboard access & testing
 */
router.get('/superadmin-session', async (req, res) => {
  try {
    const user = await User.findByEmail('udit47656@gmail.com') || await User.findByEmail('superadmin@verdika.internal');
    if (user && user.role === 'super_admin') {
      const token = generateToken(user, null);
      setAuthCookie(res, token);
      const redirectUrl = req.query.redirect || 'http://localhost:5173/super-admin/dashboard';
      return res.redirect(redirectUrl);
    }
    return res.status(403).json({ error: 'Super Admin account not found.' });
  } catch (error) {
    logger.error('[SuperAdmin Session Error]:', error);
    return res.status(500).json({ error: 'Failed to establish superadmin session.' });
  }
});

/**
 * POST /api/auth/signup
 * Only Finance Company Admin registration is available publicly.
 * Underwriter accounts must be created via Admin invite.
 */
router.post('/signup', authLimiter, async (req, res) => {
  try {
    const { isValid, errors } = validateSignupInput(req.body);
    if (!isValid) {
      return res.status(400).json({ error: 'Validation failed', details: errors });
    }

    const { name, company_name, email, password, role } = req.body;

    // Critical Security Guard: Block direct public underwriter or super admin self-registration
    if (role === 'underwriter' || role === 'reviewer' || role === 'super_admin' || role === 'superadmin') {
      return res.status(403).json({
        error: 'Direct self-registration for this role is not permitted.'
      });
    }

    const existingUser = await User.findByEmail(email);
    if (existingUser) {
      return res.status(409).json({ error: 'An account with this email address already exists.' });
    }

    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(password, saltRounds);

    // 1. Merchant / Student Innovator Account Registration
    if (role === 'merchant' || role === 'student') {
      const assignedRole = role === 'student' ? 'student' : 'merchant';
      const defaultName = assignedRole === 'student' ? 'Student Innovator' : 'Merchant Applicant';
      const user = await User.create({
        name: name || defaultName,
        company_id: null,
        email,
        passwordHash,
        role: assignedRole
      });

      const token = generateToken(user, null);
      setAuthCookie(res, token);

      logger.info(`[Auth] ${assignedRole} registered: ${user.email} (User ID: ${user.id})`);

      const sanitizedUser = user.sanitize();
      return res.status(201).json({
        message: `${assignedRole === 'student' ? 'Student' : 'Merchant'} account registered successfully`,
        token,
        user: sanitizedUser,
        company: null
      });
    }

    // 2. Finance Company Admin Registration
    const orgName = company_name || name || 'Finance Partner';
    const company = await Company.create({
      name: orgName,
      email
    });
    const company_id = company.id;

    const user = await User.create({
      name: name || company_name || 'Admin',
      company_id,
      email,
      passwordHash,
      role: 'admin' // Finance Company Creator is Admin
    });

    const token = generateToken(user, company);
    setAuthCookie(res, token);

    logger.info(`[Auth] Finance Company Admin registered: ${user.email} (Company: ${company.name} [${company.slug}])`);

    const sanitizedUser = user.sanitize();
    const appOrigin = req.headers.origin || 'http://localhost:5173';

    return res.status(201).json({
      message: 'Finance Company Admin registered successfully',
      token,
      user: sanitizedUser,
      company: {
        id: company.id,
        name: company.name,
        slug: company.slug,
        apply_link: `${appOrigin}/apply/${company.slug}`
      }
    });
  } catch (error) {
    logger.error('[Auth Signup Error]:', error);
    return res.status(500).json({ error: 'Internal server error during registration.' });
  }
});

/**
 * GET /api/auth/invite/:token
 * Public endpoint to validate an invite token and retrieve the company name and invited email.
 */
router.get('/invite/:token', async (req, res) => {
  try {
    const { token } = req.params;
    if (!token) {
      return res.status(400).json({ error: 'Invite token is required.' });
    }

    const invite = await CompanyInvite.findByToken(token);
    if (!invite) {
      return res.status(404).json({ error: 'This invitation link does not exist. Please request a new invite from your administrator.' });
    }

    if (invite.status === 'accepted') {
      return res.status(410).json({ error: 'This invite has already been accepted. Please sign in to your account.' });
    }

    if (invite.status === 'revoked') {
      return res.status(410).json({ error: 'This invitation was revoked by your administrator. Please ask for a new invite.' });
    }

    if (invite.isExpired()) {
      return res.status(410).json({ error: 'This invite link has expired. Please ask your administrator to resend the invitation.' });
    }

    let companyData = {
      id: 'platform',
      name: 'Verdika Platform',
      slug: 'platform'
    };

    if (invite.company_id && invite.company_id !== 'platform') {
      const company = await Company.findById(invite.company_id);
      if (!company) {
        return res.status(404).json({ error: 'Associated finance company not found.' });
      }
      companyData = {
        id: company.id,
        name: company.name,
        slug: company.slug
      };
    }

    return res.json({
      valid: true,
      email: invite.email,
      role: invite.role,
      expires_at: invite.expires_at,
      company: companyData
    });
  } catch (error) {
    logger.error('[Auth Validate Invite Error]:', error);
    return res.status(500).json({ error: 'Failed to validate invite token.' });
  }
});

/**
 * POST /api/auth/accept-invite
 * Accepts an invitation, registers the new user (Underwriter or Super Admin), and logs them in.
 */
router.post('/accept-invite', authLimiter, async (req, res) => {
  try {
    const { token, name, password } = req.body;

    if (!token || !name || !password) {
      return res.status(400).json({ error: 'Please provide full name, password, and invite token.' });
    }

    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    }

    const invite = await CompanyInvite.findByToken(token);
    if (!invite || !invite.isValid()) {
      return res.status(400).json({ error: 'This invite link is no longer valid or has expired. Please ask your administrator to resend it.' });
    }

    // Check if account already exists
    const existingUser = await User.findByEmail(invite.email);
    if (existingUser) {
      return res.status(409).json({ error: 'An account with this email address already exists. Please sign in instead.' });
    }

    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(password, saltRounds);

    if (invite.role === 'super_admin' || !invite.company_id || invite.company_id === 'platform') {
      const user = await User.create({
        name: name.trim(),
        email: invite.email,
        passwordHash,
        role: 'super_admin',
        company_id: null
      });

      await CompanyInvite.markAccepted(invite.id);
      const authToken = generateToken(user, null);
      setAuthCookie(res, authToken);

      logger.info(`[Auth] Super Admin invite accepted: ${user.email}`);

      return res.status(201).json({
        message: 'Super Admin invitation accepted! Welcome to Verdika Platform Administration.',
        user: user.sanitize(),
        company: null,
        role: 'super_admin'
      });
    }

    const company = await Company.findById(invite.company_id);
    if (!company) {
      return res.status(404).json({ error: 'Associated company not found.' });
    }

    // Create user strictly linked to the inviting company's company_id
    const user = await User.create({
      name: name.trim(),
      email: invite.email,
      passwordHash,
      role: invite.role || 'underwriter',
      company_id: company.id
    });

    // Mark invite as accepted
    await CompanyInvite.markAccepted(invite.id);

    const authToken = generateToken(user, company);
    setAuthCookie(res, authToken);

    logger.info(`[Auth] Underwriter invite accepted: ${user.email} (Role: ${user.role}, Company: ${company.name})`);

    const appOrigin = req.headers.origin || 'http://localhost:5173';

    return res.status(201).json({
      message: 'Invitation accepted! Welcome to the team.',
      user: user.sanitize(),
      company: {
        id: company.id,
        name: company.name,
        slug: company.slug,
        apply_link: `${appOrigin}/apply/${company.slug}`
      }
    });
  } catch (error) {
    logger.error('[Auth Accept Invite Error]:', error);
    return res.status(500).json({ error: 'Failed to accept invitation.' });
  }
});

import { sendOtpEmail, sendEmail } from '../services/notificationService.js';
import { Otp, SERVER_BOOT_TIME } from '../models/Otp.js';

/**
 * POST /api/auth/login
 * Authenticates user credentials, generates a 6-digit OTP and sends it via email for 2FA.
 */
router.post('/login', authLimiter, async (req, res) => {
  try {
    const { isValid, errors } = validateLoginInput(req.body);
    if (!isValid) {
      return res.status(400).json({ error: 'Validation failed', details: errors });
    }

    const { email, password } = req.body;
    const requestId = crypto.randomUUID().slice(0, 8);
    const cleanEmail = String(email || '').trim().toLowerCase();

    console.log(`\n[${requestId}] step 1: credentials submitted: ${cleanEmail}`);

    const user = await User.findByEmail(cleanEmail);

    if (!user) {
      console.log(`[${requestId}] step 2: user lookup failed: No user found for ${cleanEmail}`);
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    console.log(`[${requestId}] step 2: user looked up from DB: id=${user.id} | email=${user.email} | role=${user.role}`);

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    console.log(`[${requestId}] step 2b: password check: isMatch=${isMatch}`);

    if (!isMatch) {
      console.log(`[${requestId}] step 2b: password mismatch for user: ${user.email}`);
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Security Check: Verify that user's associated company is active
    if (user.company_id && user.role !== 'super_admin') {
      const company = await Company.findById(user.company_id);
      if (company && company.status === 'removed') {
        logger.warn(`[${requestId}] [Auth Login Blocked] User ${user.email} attempted login for deactivated company: ${company.name}`);
        return res.status(403).json({
          error: 'This account has been deactivated. Contact Verdika support for details.'
        });
      }
    }

    // Generate 6-digit OTP
    const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
    console.log(`[${requestId}] step 4: OTP generated: ${otpCode} for user id: ${user.id} (${user.email})`);

    // Persist OTP to SQLite database
    await Otp.create({
      userId: user.id,
      email: user.email,
      otpCode,
      expiresMinutes: 5
    });
    console.log(`[${requestId}] step 5: OTP stored in SQLite for user id: ${user.id}`);

    // Temporary signed challenge token for OTP verification
    const tempToken = jwt.sign(
      {
        id: user.id,
        email: user.email,
        role: user.role,
        type: '2fa_pending',
        requestId
      },
      config.jwtSecret,
      { expiresIn: '5m' }
    );
    console.log(`[${requestId}] step 3: temp_token created with user id: ${user.id} | email: ${user.email}`);

    // Dispatch OTP via Email Service asynchronously (fire-and-forget so response is instant)
    console.log(`[${requestId}] step 6: OTP email triggered to: ${user.email}`);
    sendOtpEmail({
      recipientEmail: user.email,
      recipientName: user.name || 'Underwriter',
      otpCode,
      expiresMinutes: 5,
      requestId
    }).catch((emailErr) => {
      logger.error(`[${requestId}] [Auth 2FA Background Error] Failed to dispatch OTP email to ${user.email}:`, emailErr);
    });

    logger.info(`[${requestId}] Credentials verified for ${user.email}. OTP dispatched asynchronously.`);

    return res.json({
      require_otp: true,
      temp_token: tempToken,
      email: user.email,
      request_id: requestId,
      message: "We've sent a 6-digit verification code to your registered email address."
    });
  } catch (error) {
    logger.error('[Auth Login Error]:', error);
    return res.status(500).json({ error: 'Internal server error during authentication.' });
  }
});

/**
 * POST /api/auth/verify-otp
 * Verifies 6-digit OTP and issues full authentication token & session cookie.
 */
router.post('/verify-otp', authLimiter, async (req, res) => {
  try {
    const { temp_token, otp } = req.body;
    if (!temp_token || !otp) {
      return res.status(400).json({ error: 'Session token and 6-digit verification code are required.' });
    }

    let decoded;
    try {
      decoded = jwt.verify(temp_token, config.jwtSecret);
    } catch (err) {
      return res.status(401).json({
        error: 'Verification session expired. Please sign in again with your email and password.',
        code: 'SESSION_EXPIRED'
      });
    }

    if (decoded.type !== '2fa_pending' || !decoded.id) {
      return res.status(401).json({ error: 'Invalid verification session.' });
    }

    const cleanInputOtp = String(otp || '').trim().replace(/\D/g, '');
    const requestId = decoded.requestId || 'VERIFY';

    console.log(`\n[${requestId}] step 7: verify-otp received: user id: ${decoded.id} | email: ${decoded.email} | otp: "${cleanInputOtp}"`);

    const result = await Otp.verifyAndConsume({
      userId: decoded.id,
      inputOtp: cleanInputOtp
    });

    console.log(`[${requestId}] step 7b: verify result: valid=${result.valid} | totalActive=${result.activeCount}`);

    if (!result.valid) {
      if (!result.activeRecords || result.activeRecords.length === 0) {
        return res.status(400).json({
          error: 'Verification code has expired (5-minute limit) or was already used. Please request a new code.',
          code: 'OTP_EXPIRED'
        });
      }

      return res.status(400).json({
        error: 'Invalid verification code. Please check your email and enter the latest 6-digit code.',
        code: 'OTP_INVALID'
      });
    }

    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(404).json({ error: 'User account not found.' });
    }

    let company = null;
    if (user.company_id) {
      company = await Company.findById(user.company_id);
      if (company && company.status === 'removed' && user.role !== 'super_admin') {
        logger.warn(`[Auth OTP Blocked] User ${user.email} attempted OTP verify for deactivated company: ${company.name}`);
        return res.status(403).json({
          error: 'This account has been deactivated. Contact Verdika support for details.'
        });
      }
    }

    const token = generateToken(user, company);
    setAuthCookie(res, token);

    logger.info(`[Auth 2FA] 2FA verified successfully for user: ${user.email} (Company: ${company?.name || 'Platform'})`);

    const appOrigin = req.headers.origin || 'http://localhost:5173';

    return res.json({
      message: 'Login successful',
      token,
      user: user.sanitize(),
      company: company ? {
        id: company.id,
        name: company.name,
        slug: company.slug,
        apply_link: `${appOrigin}/apply/${company.slug}`
      } : null
    });
  } catch (error) {
    logger.error('[Auth Verify OTP Error]:', error);
    return res.status(500).json({ error: 'Internal server error during OTP verification.' });
  }
});

/**
 * POST /api/auth/resend-otp
 * Resends a fresh 6-digit OTP code with a 30-second cooldown constraint.
 */
router.post('/resend-otp', authLimiter, async (req, res) => {
  try {
    const { temp_token } = req.body;
    if (!temp_token) {
      return res.status(400).json({ error: 'Session token is required.' });
    }

    let decoded;
    try {
      decoded = jwt.verify(temp_token, config.jwtSecret);
    } catch (err) {
      return res.status(401).json({
        error: 'Verification session expired. Please sign in again with your email and password.',
        code: 'SESSION_EXPIRED'
      });
    }

    if (decoded.type !== '2fa_pending' || !decoded.id) {
      return res.status(401).json({ error: 'Invalid verification session.' });
    }

    const now = Date.now();
    const requestId = decoded.requestId || crypto.randomUUID().slice(0, 8);
    console.log(`\n[${requestId}] RESEND OTP: Initiated for user id: ${decoded.id} (${decoded.email})`);

    const latestOtp = await Otp.getLatestOtp(decoded.id);

    // Enforce 30-second cooldown
    if (latestOtp && latestOtp.created_at) {
      const createdMs = new Date(latestOtp.created_at).getTime();
      if (now - createdMs < 30000) {
        const remainingSeconds = Math.ceil((30000 - (now - createdMs)) / 1000);
        console.log(`[${requestId}] RESEND OTP: Cooldown active (${remainingSeconds}s remaining)`);
        return res.status(429).json({
          error: `Please wait ${remainingSeconds}s before requesting a new code.`,
          remainingSeconds
        });
      }
    }

    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(404).json({ error: 'User account not found.' });
    }

    const newOtpCode = Math.floor(100000 + Math.random() * 900000).toString();
    console.log(`[${requestId}] RESEND OTP: Generated fresh code: ${newOtpCode} for ${user.email}`);

    await Otp.create({
      userId: user.id,
      email: user.email,
      otpCode: newOtpCode,
      expiresMinutes: 5
    });

    sendOtpEmail({
      recipientEmail: user.email,
      recipientName: user.name || 'Underwriter',
      otpCode: newOtpCode,
      expiresMinutes: 5,
      requestId
    }).catch((emailErr) => {
      logger.error(`[${requestId}] [Auth 2FA Background Error] Error resending OTP email to ${user.email}:`, emailErr);
    });

    logger.info(`[${requestId}] Resent 2FA OTP code asynchronously to ${user.email}`);

    return res.json({
      message: 'A new 6-digit verification code has been sent to your email.'
    });
  } catch (error) {
    logger.error('[Auth Resend OTP Error]:', error);
    return res.status(500).json({ error: 'Failed to resend verification code.' });
  }
});

/**
 * POST /api/auth/logout
 * Clears the auth cookie.
 */
router.post('/logout', (req, res) => {
  res.clearCookie('token', {
    httpOnly: true,
    secure: config.nodeEnv === 'production',
    sameSite: config.nodeEnv === 'production' ? 'none' : 'lax'
  });
  return res.json({ message: 'Logged out successfully' });
});

/**
 * GET /api/auth/me
 * Protected route, returns current user's profile and company details.
 */
router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ error: 'User profile not found' });
    }

    let company = null;
    if (user.company_id) {
      company = await Company.findById(user.company_id);
    }

    const appOrigin = req.headers.origin || 'http://localhost:5173';

    const token = req.cookies?.token || req.headers.authorization?.split(' ')[1] || null;

    return res.json({
      token,
      user: user.sanitize(),
      company: company ? {
        id: company.id,
        name: company.name,
        slug: company.slug,
        apply_link: `${appOrigin}/apply/${company.slug}`
      } : null
    });
  } catch (error) {
    logger.error('[Auth Me Error]:', error);
    return res.status(500).json({ error: 'Failed to retrieve session profile.' });
  }
});


/**
 * POST /api/auth/forgot-password
 * Sends a 15-minute password reset link to the user's registered email.
 */
router.post('/forgot-password', authLimiter, async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!cleanEmail) {
      return res.status(400).json({ error: 'Email address is required.' });
    }

    const user = await User.findByEmail(cleanEmail);
    if (user) {
      const resetToken = jwt.sign(
        { id: user.id, email: user.email, type: 'password_reset' },
        config.jwtSecret,
        { expiresIn: '15m' }
      );
      const origin = req.headers.origin || config.clientOrigin || 'http://localhost:5173';
      const resetUrl = `${origin}/reset-password?token=${encodeURIComponent(resetToken)}`;

      sendEmail({
        to: user.email,
        subject: 'Reset your Verdika password',
        html: `<div style="font-family:sans-serif;max-width:520px;margin:auto;padding:24px;">
          <h2>Reset your Verdika password</h2>
          <p>Click the button below to set a new password. This link expires in 15 minutes.</p>
          <p style="margin:24px 0;"><a href="${resetUrl}" style="background:#4f46e5;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;">Reset Password</a></p>
          <p style="font-size:12px;color:#64748b;">If you did not request this, you can safely ignore this email.</p>
        </div>`,
        text: `Reset your Verdika password: ${resetUrl}`
      }).catch((err) => logger.error('[Forgot Password Email Error]:', err));
    }

    return res.json({
      message: `Password reset instructions have been sent to ${cleanEmail}. Please check your inbox.`
    });
  } catch (error) {
    logger.error('[Forgot Password Error]:', error);
    return res.status(500).json({ error: 'Failed to process password reset request.' });
  }
});

/**
 * POST /api/auth/reset-password
 * Verifies the reset token and updates the user's password.
 */
router.post('/reset-password', authLimiter, async (req, res) => {
  try {
    const { token, newPassword } = req.body || {};
    if (!token || !newPassword || String(newPassword).length < 6) {
      return res.status(400).json({ error: 'Valid reset token and a password of at least 6 characters are required.' });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, config.jwtSecret);
    } catch {
      return res.status(401).json({ error: 'Reset link has expired or is invalid. Please request a new one.' });
    }

    if (decoded.type !== 'password_reset' || !decoded.id) {
      return res.status(401).json({ error: 'Invalid reset token.' });
    }

    const passwordHash = await bcrypt.hash(String(newPassword), 10);
    await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, decoded.id]);

    return res.json({ message: 'Password updated successfully. You can now sign in.' });
  } catch (error) {
    logger.error('[Reset Password Error]:', error);
    return res.status(500).json({ error: 'Failed to reset password.' });
  }
});

export default router;
