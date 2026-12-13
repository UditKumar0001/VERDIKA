import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { requireAuth } from '../middleware/authMiddleware.js';
import { Application } from '../models/Application.js';
import { AuditLog } from '../models/AuditLog.js';
import { User } from '../models/User.js';
import { Company } from '../models/Company.js';
import { Notification } from '../models/Notification.js';
import { agentPipeline } from '../services/agentPipeline.js';
import { validateBankAccountRazorpay, checkValidationStatus, handleRazorpayWebhook } from '../services/razorpayBankValidationService.js';

import { sendDecisionNotification } from '../services/notificationService.js';
import { validateApplicationInput, validateGSTIN } from '../utils/validators.js';
import { logger } from '../utils/logger.js';
import { documentUploadFields } from '../middleware/uploadMiddleware.js';
import { processUploadedDocument } from '../services/documentProcessorService.js';

const router = Router();

/**
 * Optionally resolves an authenticated merchant/user from Authorization header or auth cookie
 * without rejecting unauthenticated public requests.
 */
async function resolveOptionalUser(req) {
  let token = null;
  const authHeader = req.headers.authorization || req.headers.Authorization;
  if (authHeader && typeof authHeader === 'string') {
    const parts = authHeader.split(' ');
    token = (parts.length === 2 && /^Bearer$/i.test(parts[0])) ? parts[1].trim() : authHeader.trim();
  }
  if (!token && req.cookies?.token) {
    token = req.cookies.token;
  }
  if (!token) return null;

  try {
    const decoded = jwt.verify(token, config.jwtSecret);
    if (!decoded?.id) return null;
    const dbUser = await User.findById(decoded.id).catch(() => null);
    return dbUser || decoded;
  } catch {
    return null;
  }
}

/**
 * Resolves the merchant's email on an application payload/record and persists it inside merchant_data.
 */
async function attachApplicantContact(merchantPayload, userObj) {
  if (!merchantPayload || typeof merchantPayload !== 'object') return null;
  let resolvedEmail = merchantPayload.applicant_email || merchantPayload.email || userObj?.email || null;
  if (!resolvedEmail && userObj?.id) {
    const dbUser = await User.findById(userObj.id).catch(() => null);
    resolvedEmail = dbUser?.email || null;
  }
  if (resolvedEmail) {
    const cleanEmail = String(resolvedEmail).trim();
    merchantPayload.applicant_email = cleanEmail;
    merchantPayload.email = merchantPayload.email || cleanEmail;
  }
  if (!merchantPayload.applicant_name && userObj?.name) {
    merchantPayload.applicant_name = userObj.name;
  }
  return merchantPayload.applicant_email || null;
}

/**
 * POST /api/underwriting/validate-bank-account
 * Penny-drop bank account validation via Razorpay Fund Account Validation API
 */
router.post('/validate-bank-account', async (req, res) => {
  try {
    const { account_number, ifsc, account_holder, simulatePending, applicationId } = req.body || {};
    const result = await validateBankAccountRazorpay(
      { account_number, ifsc, account_holder },
      { simulatePending, applicationId }
    );
    return res.json(result);
  } catch (error) {
    logger.error('[Validate Bank Account Route Error]:', error);
    return res.status(500).json({
      status: 'Failed',
      bankVerificationStatus: 'Failed',
      nameMatchResult: 'No Match',
      error: error.message || 'Bank validation failed.'
    });
  }
});

/**
 * GET /api/underwriting/fund-account-validation/:validationId/status
 * Polling endpoint for asynchronous Razorpay Fund Account Validation status.
 */
router.get('/fund-account-validation/:validationId/status', async (req, res) => {
  try {
    const { validationId } = req.params;
    const { applicationId } = req.query;
    const result = await checkValidationStatus(validationId, applicationId);
    return res.json(result);
  } catch (error) {
    logger.error('[FAV Status Check Route Error]:', error);
    return res.status(500).json({
      status: 'Failed',
      error: error.message || 'Failed to check validation status.'
    });
  }
});

/**
 * POST /api/underwriting/razorpay-webhook
 * Webhook listener for Razorpay Fund Account Validation events
 */
router.post('/razorpay-webhook', async (req, res) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const result = await handleRazorpayWebhook(req.body, signature);
    return res.status(200).json({ status: 'ok', result });
  } catch (error) {
    logger.warn('[Razorpay Webhook Error]:', error.message);
    return res.status(400).json({ error: error.message });
  }
});


/**
 * GET /api/underwriting/applications
 * Returns list of underwriting applications with optional status filtering and search.
 * Role-Based Access Control & Scoping:
 *  - 'merchant': strictly filtered by user_id = req.user.id (returns only own submitted applications)
 *  - 'underwriter' | 'admin' | 'risk_officer' | 'viewer': strictly filtered by company_id = req.user.company_id
 */
router.get('/applications', requireAuth, async (req, res) => {
  try {
    const userRole = req.user?.role || 'merchant';
    const userCompanyId = req.user?.company_id || req.user?.companyId;
    const { status, search } = req.query;

    const filters = { status, search };

    // 1. Merchant Role -> Scoped to user's own submitted applications
    if (userRole === 'merchant') {
      filters.user_id = req.user.id;
    }
    // 2. Underwriter / Admin / Risk Officer / Finance Company -> Scoped to company queue
    else if (['underwriter', 'admin', 'risk_officer', 'viewer', 'finance_company'].includes(userRole)) {
      if (userCompanyId) {
        filters.company_id = userCompanyId;
      }
    } else {
      return res.status(403).json({ error: 'Forbidden: Valid role required.' });
    }

    const applications = await Application.findAll(filters);
    return res.json({ applications, total: applications.length });
  } catch (error) {
    logger.error('[Underwriting Get Applications Error]:', error);
    return res.status(500).json({ error: 'Failed to retrieve applications.' });
  }
});

/**
 * GET /api/underwriting/applications/:id
 * Fetches an individual application with its complete audit trail.
 * Enforces role-based applicant and company-level tenant isolation.
 */
router.get('/applications/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const application = await Application.findById(id);
    if (!application) {
      return res.status(404).json({ error: 'Application not found.' });
    }

    const userRole = req.user?.role || 'merchant';
    const userCompanyId = req.user?.company_id || req.user?.companyId;

    // Role-based Access Control:
    if (userRole === 'merchant') {
      if (application.user_id && application.user_id !== req.user.id) {
        return res.status(403).json({ error: 'Access denied: You can only view your own applications.' });
      }
    } else if (['underwriter', 'admin', 'risk_officer', 'viewer', 'finance_company'].includes(userRole)) {
      if (userCompanyId && application.company_id && application.company_id !== userCompanyId) {
        return res.status(403).json({ error: 'Access denied: Application belongs to another company.' });
      }
    } else {
      return res.status(403).json({ error: 'Forbidden: Access denied.' });
    }

    // Record reviewer view activity in audit log (debounced to avoid duplicate logs on rapid refresh)
    if (req.user && ['underwriter', 'admin', 'risk_officer'].includes(userRole)) {
      const reviewerName = req.user.name || req.user.email || 'Underwriter';
      const existingLogs = await AuditLog.findByApplicationId(id);
      const lastView = existingLogs.filter(l => (l.actor === reviewerName || l.actor === req.user.id) && (l.agent_name === 'ReviewerActivity' || l.agentName === 'ReviewerActivity')).pop();
      const twoMinutesAgo = Date.now() - 2 * 60 * 1000;

      if (!lastView || new Date(lastView.createdAt || lastView.created_at).getTime() < twoMinutesAgo) {
        await AuditLog.create({
          applicationId: id,
          agentName: 'ReviewerActivity',
          actor: reviewerName,
          inputSnapshot: { action: 'view_application', userId: req.user.id, role: req.user.role },
          outputSnapshot: { status: application.status },
          confidenceScore: 1.0,
          executionTimeMs: 0,
          summary: `Application viewed and inspected by ${reviewerName}`
        });
      }
    }

    const auditLogs = await AuditLog.findByApplicationId(id);

    let reviewer_name = null;
    if (application.reviewer_id) {
      const reviewerUser = await User.findById(application.reviewer_id);
      if (reviewerUser) {
        reviewer_name = reviewerUser.name;
      }
    }

    let company_name = null;
    if (application.company_id) {
      const comp = await Company.findById(application.company_id);
      if (comp) company_name = comp.name;
    }

    const appResponse = JSON.parse(JSON.stringify(application));
    appResponse.reviewer_name = reviewer_name;
    appResponse.company_name = company_name;

    return res.json({
      application: appResponse,
      auditLogs
    });
  } catch (error) {
    logger.error(`[Underwriting Get Application ${req.params.id} Error]:`, error);
    return res.status(500).json({ error: 'Failed to retrieve application details.' });
  }
});

/**
 * GET /api/underwriting/applications/:id/pdf
 * Authorization check endpoint for application PDF report generation/downloads.
 * Verifies that a merchant requesting a PDF report genuinely owns the application (user_id match).
 * Returns 403 Forbidden if attempting to access another merchant's report.
 */
router.get('/applications/:id/pdf', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const application = await Application.findById(id);
    if (!application) {
      return res.status(404).json({ error: 'Application not found.' });
    }

    const userRole = req.user?.role || 'merchant';
    const userCompanyId = req.user?.company_id || req.user?.companyId;

    // Authorization Check:
    if (userRole === 'merchant') {
      if (application.user_id && application.user_id !== req.user.id) {
        logger.warn(`[PDF Auth Blocked] Merchant ID ${req.user.id} attempted to access application PDF ${id} owned by user ${application.user_id}`);
        return res.status(403).json({ error: 'Access denied: You can only access PDF reports for your own applications.' });
      }
    } else if (['underwriter', 'admin', 'risk_officer', 'viewer', 'finance_company'].includes(userRole)) {
      if (userCompanyId && application.company_id && application.company_id !== userCompanyId) {
        return res.status(403).json({ error: 'Access denied: Application belongs to another company.' });
      }
    } else {
      return res.status(403).json({ error: 'Forbidden: Access denied.' });
    }

    return res.json({
      status: 'authorized',
      applicationId: application.id,
      role: userRole,
      message: 'PDF access authorized.'
    });
  } catch (error) {
    logger.error(`[PDF Authorization Check ${req.params.id} Error]:`, error);
    return res.status(500).json({ error: 'Failed to verify PDF authorization.' });
  }
});

/**
 * POST /api/underwriting/apply-public/:companySlug
/**
 * Helper to process payload & multipart uploaded files
 */
async function parseIncomingApplicationBody(req) {
  let bodyData = {};
  if (req.body && req.body.payload) {
    try {
      bodyData = typeof req.body.payload === 'string' ? JSON.parse(req.body.payload) : req.body.payload;
    } catch {
      bodyData = req.body;
    }
  } else if (req.body) {
    bodyData = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  }

  const documents = bodyData.documents || {};

  if (req.files) {
    if (req.files.gst_certificate?.[0]) {
      documents.gst_certificate = await processUploadedDocument(req.files.gst_certificate[0], 'gst_certificate');
    }
    if (req.files.pan_card?.[0]) {
      documents.pan_card = await processUploadedDocument(req.files.pan_card[0], 'pan_card');
    }
    if (req.files.bank_statement?.[0]) {
      documents.bank_statement = await processUploadedDocument(req.files.bank_statement[0], 'bank_statement');
    }
  }

  for (const key of ['gst_certificate', 'pan_card', 'bank_statement']) {
    if (documents[key] && (documents[key].path || documents[key].filePath)) {
      documents[key] = await processUploadedDocument(documents[key], key);
    }
  }

  bodyData.documents = documents;
  return bodyData;
}

/**
 * POST /api/underwriting/apply-public/:companySlug
 * Public endpoint for merchants applying through a finance company's specific public shareable link.
 * Accepts multipart files (gst_certificate, pan_card, bank_statement).
 */
router.post('/apply-public/:companySlug', documentUploadFields, async (req, res) => {
  try {
    const { companySlug } = req.params;
    if (!companySlug) {
      return res.status(400).json({ error: 'Company slug is required in URL.' });
    }

    const company = await Company.findBySlug(companySlug);
    if (!company) {
      return res.status(404).json({ error: 'Invalid or expired application link. Company not found.' });
    }

    if (company.status === 'removed') {
      logger.warn(`[Apply Public Blocked] Merchant attempted application to deactivated company: ${company.name}`);
      return res.status(403).json({
        error: 'This application link is no longer active. Submissions are temporarily paused for this finance company.'
      });
    }

    const merchantPayload = await parseIncomingApplicationBody(req);

    if (!merchantPayload || typeof merchantPayload !== 'object') {
      return res.status(400).json({ error: 'Invalid request payload.' });
    }

    // Validate GSTIN format & Mod-36 checksum if provided
    if (merchantPayload.gstin) {
      const gstinVal = validateGSTIN(merchantPayload.gstin);
      if (!gstinVal.valid) {
        return res.status(400).json({
          error: gstinVal.error,
          reason: gstinVal.reason
        });
      }
    }

    // Resolve logged-in applicant if Bearer token or cookie is present so dashboard & emails stay linked
    const applicantUser = await resolveOptionalUser(req);
    const resolvedEmail = await attachApplicantContact(merchantPayload, applicantUser);

    // Create Application tagged with company.id and optional user_id
    const appData = {
      company_id: company.id,
      user_id: applicantUser?.id || null,
      merchant_data: merchantPayload,
      status: 'pending_review'
    };
    const createdApp = await Application.create(appData);

    // Run Multi-Agent Evaluation Pipeline
    const pipelineResult = await agentPipeline.execute(createdApp.merchant_data);

    // Persist Audit Logs
    if (pipelineResult.auditLogs && Array.isArray(pipelineResult.auditLogs)) {
      for (const log of pipelineResult.auditLogs) {
        await AuditLog.create({
          applicationId: createdApp.id,
          agentName: log.agentName,
          inputSnapshot: log.inputSnapshot,
          outputSnapshot: log.outputSnapshot,
          confidenceScore: log.confidenceScore,
          executionTimeMs: log.executionTimeMs,
          summary: log.summary,
          actor: 'system'
        });
      }
    }

    const status = (pipelineResult.decision === 'auto_approve' || pipelineResult.decision === 'auto_reject') ? 'closed' : 'pending_review';

    const enrichedMerchantData = {
      ...createdApp.merchant_data,
      data_source: pipelineResult.data_source || 'Synthetic/Sample Data',
      data_source_flag: pipelineResult.data_source_flag || 'SYNTHETIC_FALLBACK',
      extraction_notes: pipelineResult.extraction_notes || '',
      transaction_history: pipelineResult.transaction_history || createdApp.merchant_data.transaction_history
    };

    const evaluation = {
      merchant_data: enrichedMerchantData,
      features: pipelineResult.features,
      risk_result: pipelineResult.risk_result,
      adversarial_result: pipelineResult.adversarial_result,
      decision: pipelineResult.decision,
      routing_reason: pipelineResult.routing_reason ?? pipelineResult.routingReason ?? null,
      applicant_message: pipelineResult.applicant_message ?? pipelineResult.applicantMessage ?? null,
      underwriter_summary: pipelineResult.underwriter_summary ?? pipelineResult.underwriterSummary ?? null,
      status
    };
    const updatedApp = await Application.updateEvaluation(createdApp.id, evaluation);

    if (status === 'closed' && resolvedEmail) {
      try {
        await sendDecisionNotification({
          application: updatedApp,
          decision: updatedApp.decision,
          customNotes: updatedApp.applicant_message || updatedApp.routing_reason || ''
        });
      } catch (notifErr) {
        logger.warn(`[Public Auto-Decision Notification Warning] ${updatedApp.id}:`, notifErr.message);
      }
    }

    logger.info(`[Public Application Ingested] ID: ${updatedApp.id} for Company: ${company.name} (${company.slug}) [Data Source: ${pipelineResult.data_source}]`);

    return res.status(201).json({
      applicationId: updatedApp.id,
      decision: updatedApp.decision,
      applicantMessage: updatedApp.applicant_message,
      data_source: pipelineResult.data_source,
      extraction_notes: pipelineResult.extraction_notes,
      company: {
        id: company.id,
        name: company.name,
        slug: company.slug
      }
    });
  } catch (error) {
    logger.error(`[Apply Public ${req.params.companySlug} Error]:`, error);
    return res.status(500).json({ error: 'Failed to process application.' });
  }
});

/**
 * POST /api/underwriting/apply
 * Authenticated merchant loan application submission.
 * Accepts multipart files (gst_certificate, pan_card, bank_statement).
 */
router.post('/apply', requireAuth, documentUploadFields, async (req, res) => {
  try {
    const merchantPayload = await parseIncomingApplicationBody(req);

    if (!merchantPayload || typeof merchantPayload !== 'object') {
      return res.status(400).json({ error: 'Invalid request payload' });
    }

    // Validate GSTIN format & Mod-36 checksum if provided
    if (merchantPayload.gstin) {
      const gstinVal = validateGSTIN(merchantPayload.gstin);
      if (!gstinVal.valid) {
        return res.status(400).json({
          error: gstinVal.error,
          reason: gstinVal.reason
        });
      }
    }

    let targetCompanyId = req.user.company_id || null;
    if (merchantPayload.company_slug) {
      const comp = await Company.findBySlug(merchantPayload.company_slug);
      if (comp) targetCompanyId = comp.id;
    }

    const resolvedEmail = await attachApplicantContact(merchantPayload, req.user);

    const appData = {
      company_id: targetCompanyId,
      user_id: req.user.id,
      merchant_data: merchantPayload,
      status: 'pending_review'
    };
    const createdApp = await Application.create(appData);

    const pipelineResult = await agentPipeline.execute(createdApp.merchant_data);

    if (pipelineResult.auditLogs && Array.isArray(pipelineResult.auditLogs)) {
      for (const log of pipelineResult.auditLogs) {
        await AuditLog.create({
          applicationId: createdApp.id,
          agentName: log.agentName,
          inputSnapshot: log.inputSnapshot,
          outputSnapshot: log.outputSnapshot,
          confidenceScore: log.confidenceScore,
          executionTimeMs: log.executionTimeMs,
          summary: log.summary,
          actor: 'system'
        });
      }
    }

    const status = (pipelineResult.decision === 'auto_approve' || pipelineResult.decision === 'auto_reject') ? 'closed' : 'pending_review';

    const enrichedMerchantData = {
      ...createdApp.merchant_data,
      data_source: pipelineResult.data_source || 'Synthetic/Sample Data',
      data_source_flag: pipelineResult.data_source_flag || 'SYNTHETIC_FALLBACK',
      extraction_notes: pipelineResult.extraction_notes || '',
      transaction_history: pipelineResult.transaction_history || createdApp.merchant_data.transaction_history
    };

    const evaluation = {
      merchant_data: enrichedMerchantData,
      features: pipelineResult.features,
      risk_result: pipelineResult.risk_result,
      adversarial_result: pipelineResult.adversarial_result,
      decision: pipelineResult.decision,
      routing_reason: pipelineResult.routing_reason ?? pipelineResult.routingReason ?? null,
      applicant_message: pipelineResult.applicant_message ?? pipelineResult.applicantMessage ?? null,
      underwriter_summary: pipelineResult.underwriter_summary ?? pipelineResult.underwriterSummary ?? null,
      status
    };
    const updatedApp = await Application.updateEvaluation(createdApp.id, evaluation);

    if (status === 'closed' && resolvedEmail) {
      try {
        await sendDecisionNotification({
          application: updatedApp,
          decision: updatedApp.decision,
          customNotes: updatedApp.applicant_message || updatedApp.routing_reason || ''
        });
      } catch (notifErr) {
        logger.warn(`[Auto-Decision Notification Warning] ${updatedApp.id}:`, notifErr.message);
      }
    }

    return res.status(201).json({
      applicationId: updatedApp.id,
      decision: updatedApp.decision,
      applicantMessage: updatedApp.applicant_message,
      data_source: pipelineResult.data_source,
      extraction_notes: pipelineResult.extraction_notes
    });
  } catch (error) {
    logger.error('[Underwriting Apply Error]:', error);
    return res.status(500).json({ error: 'Failed to process application.' });
  }
});

/**
 * GET /api/underwriting/my-applications
 * Returns a merchant's own application history (trimmed for applicant view).
 */
router.get('/my-applications', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { status } = req.query;

    let rawApps = await Application.findAll({ user_id: userId, status });
    const currentUser = await User.findById(userId).catch(() => null);
    const effectiveUserEmail = (req.user?.email || currentUser?.email || '').trim().toLowerCase();

    if (effectiveUserEmail) {
      const allApps = await Application.findAll({ status });
      const seen = new Set(rawApps.map(a => a.id));
      for (const app of allApps) {
        if (seen.has(app.id)) continue;
        const appEmail = String(
          app.applicant_email || app.merchant_data?.applicant_email || app.merchant_data?.email || ''
        ).trim().toLowerCase();
        if (appEmail && appEmail === effectiveUserEmail) {
          rawApps.push(app);
          seen.add(app.id);
        }
      }
    }

    rawApps.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    const applications = rawApps.map(app => {
      const merchantData = app.merchant_data || {};
      const business_name = merchantData.business_name || merchantData.businessName || null;
      const effectiveDecision = app.reviewer_decision || app.decision;
      const reviewerNotes = app.underwriter_summary?.reviewer_notes || null;
      const decisionReason =
        reviewerNotes ||
        app.underwriter_summary?.final_decision_reason ||
        app.applicant_message ||
        app.routing_reason ||
        null;

      return {
        id: app.id,
        company_id: app.company_id,
        business_name,
        decision: effectiveDecision,
        ai_decision: app.decision,
        reviewer_decision: app.reviewer_decision,
        status: app.status,
        applicant_message: app.applicant_message,
        routing_reason: app.routing_reason,
        decision_reason: decisionReason,
        reviewer_notes: reviewerNotes,
        updated_at: app.updated_at,
        created_at: app.created_at
      };
    });

    return res.json({ applications, total: applications.length });
  } catch (error) {
    logger.error('[Underwriting Get My Applications Error]:', error);
    return res.status(500).json({ error: 'Failed to retrieve application history.' });
  }
});

/**
 * POST /api/underwriting/applications/:id/review
 * Submits human underwriter decision. Enforces tenant isolation.
 * Restricted to roles: underwriter, admin.
 */
router.post('/applications/:id/review', requireAuth, async (req, res) => {
  try {
    if (!req.user || !['underwriter', 'admin'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden: Underwriter or Admin access required.' });
    }

    const { id } = req.params;
    const { decision, notes } = req.body || {};

    const normalizedDecision = typeof decision === 'string' ? decision.toLowerCase() : '';
    if (!['approved', 'rejected'].includes(normalizedDecision)) {
      return res.status(400).json({ error: 'Invalid decision. Must be "approved" or "rejected".' });
    }

    const application = await Application.findById(id);
    if (!application) {
      return res.status(404).json({ error: 'Application not found.' });
    }

    const userCompanyId = req.user.company_id || req.user.companyId;
    if (userCompanyId && application.company_id && application.company_id !== userCompanyId && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied: Application belongs to another company.' });
    }

    // Critical Security Check: Underwriters cannot review their own application
    const merchantEmail = application.merchant_data?.applicant_email || application.merchant_data?.email || '';
    const isSelfApplication = (merchantEmail && merchantEmail.toLowerCase() === req.user.email.toLowerCase()) || (application.user_id && application.user_id === req.user.id);
    if (isSelfApplication && req.user.role !== 'admin') {
      return res.status(403).json({
        error: 'Anti-Collusion Policy: You cannot review or approve your own loan application.'
      });
    }

    const reviewerName = req.user.name || req.user.email || 'Underwriter';

    // 1. Update Application status to 'closed', setting reviewer_id, reviewer_decision, and merchant-visible rationale
    const updatedApp = await Application.updateStatus(
      id,
      'closed',
      req.user.id,
      normalizedDecision,
      notes || '',
      reviewerName
    );

    // 2. Append AuditLog entry with clear action and actor
    const summary = `Decision rendered: ${normalizedDecision.toUpperCase()}. Status updated from ${application.status} to closed.${notes ? ` Reviewer Notes: "${notes}"` : ''}`;
    await AuditLog.create({
      applicationId: id,
      agentName: 'HumanReviewer',
      actor: reviewerName,
      inputSnapshot: { reviewerId: req.user.id, reviewerName, decision: normalizedDecision, notes: notes || '' },
      outputSnapshot: { previousStatus: application.status, newStatus: 'closed', reviewerDecision: normalizedDecision },
      confidenceScore: 1.0,
      executionTimeMs: 0,
      summary
    });

    // 3. Trigger automatic merchant notification email (with PDF decision report) & audit record
    let notificationResult = null;
    try {
      notificationResult = await sendDecisionNotification({
        application: updatedApp,
        decision: normalizedDecision,
        customNotes: notes || ''
      });
    } catch (notifErr) {
      logger.warn(`[Notification Warning] Failed to dispatch decision email for ${id}:`, notifErr.message);
    }

    const auditLogs = await AuditLog.findByApplicationId(id);

    return res.json({
      message: `Application reviewed successfully as ${normalizedDecision}.`,
      application: updatedApp,
      auditLogs,
      notification: notificationResult?.notification || null
    });
  } catch (error) {
    logger.error(`[Underwriting Review Application ${req.params.id} Error]:`, error);
    return res.status(500).json({ error: 'Failed to submit review decision.' });
  }
});

/**
 * POST /api/underwriting/applications/:id/request-info
 * Logs reviewer requesting additional KYC documents, clarifications, or inspection details from the merchant.
 */
router.post('/applications/:id/request-info', requireAuth, async (req, res) => {
  try {
    if (!req.user || !['underwriter', 'admin'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden: Underwriter or Admin access required.' });
    }

    const { id } = req.params;
    const { request_type, notes } = req.body || {};

    const application = await Application.findById(id);
    if (!application) {
      return res.status(404).json({ error: 'Application not found.' });
    }

    const userCompanyId = req.user.company_id || req.user.companyId;
    if (userCompanyId && application.company_id && application.company_id !== userCompanyId && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied: Application belongs to another company.' });
    }

    const reviewerName = req.user.name || req.user.email || 'Underwriter';
    const requestTitle = request_type || 'Supplemental KYC & Document Verification';
    const summary = `Information Request: ${requestTitle}.${notes ? ` Reviewer Notes: "${notes}"` : ' Requested merchant verification update.'}`;

    await AuditLog.create({
      applicationId: id,
      agentName: 'ReviewerAction',
      actor: reviewerName,
      inputSnapshot: { action: 'request_info', requestType: requestTitle, notes: notes || '', reviewerId: req.user.id },
      outputSnapshot: { currentStatus: application.status, requestedAt: new Date().toISOString() },
      confidenceScore: 1.0,
      executionTimeMs: 0,
      summary
    });

    const auditLogs = await AuditLog.findByApplicationId(id);

    return res.json({
      message: 'Information request logged to activity timeline.',
      auditLogs
    });
  } catch (error) {
    logger.error(`[Underwriting Request Info Error for ${req.params.id}]:`, error);
    return res.status(500).json({ error: 'Failed to record information request.' });
  }
});

/**
 * GET /api/underwriting/status/:token
 * Public merchant status tracking endpoint (no authentication required).
 * Accessible via unique application token or application ID.
 */
router.get('/status/:token', async (req, res) => {
  try {
    const { token } = req.params;
    if (!token) {
      return res.status(400).json({ error: 'Application token is required.' });
    }

    const application = await Application.findByIdOrToken(token);
    if (!application) {
      return res.status(404).json({ error: 'Application not found with this tracking link.' });
    }

    const merchantData = application.merchant_data || {};
    const bankDetails = merchantData.bank_details || {};

    // Get company details if tenant-linked
    let companyName = 'Verdika Capital';
    if (application.company_id) {
      const company = await Company.findById(application.company_id);
      if (company) companyName = company.name;
    }

    // Public sanitized representation
    const statusPayload = {
      applicationId: application.id,
      businessName: merchantData.business_name || 'Business Applicant',
      businessCategory: merchantData.business_category || 'General',
      gstin: merchantData.gstin || 'N/A',
      companyName,
      status: application.status,
      decision: application.reviewer_decision || application.decision || 'UNDER_REVIEW',
      applicantMessage: application.applicant_message,
      createdAt: application.created_at,
      updatedAt: application.updated_at,
      dataSource: merchantData.data_source || 'Synthetic/Sample Data',
      bankDetails: {
        accountHolder: bankDetails.account_holder,
        maskedAccountNumber: bankDetails.masked_account_number || (bankDetails.account_number ? 'XXXXXX' + String(bankDetails.account_number).slice(-4) : 'N/A'),
        ifsc: bankDetails.ifsc,
        bankName: bankDetails.bank_name,
        verificationStatus: bankDetails.bankVerificationStatus || (bankDetails.bank_verification?.status) || 'Verified'
      }
    };

    return res.json(statusPayload);
  } catch (error) {
    logger.error(`[Underwriting Public Status ${req.params.token} Error]:`, error);
    return res.status(500).json({ error: 'Failed to retrieve application status.' });
  }
});

/**
 * GET /api/underwriting/applications/:id/notifications
 * Returns all audit-logged email notifications for an application (reviewer view).
 */
router.get('/applications/:id/notifications', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const notifications = await Notification.findByApplicationId(id);
    return res.json({ notifications, total: notifications.length });
  } catch (error) {
    logger.error(`[Underwriting Notifications ${req.params.id} Error]:`, error);
    return res.status(500).json({ error: 'Failed to retrieve notifications.' });
  }
});

export default router;
