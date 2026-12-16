import { Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { requireAuth } from '../middleware/authMiddleware.js';
import { ideaUploadLimiter } from '../middleware/rateLimiter.js';
import { studentIdeaUpload } from '../middleware/studentUploadMiddleware.js';
import { StudentIdea, canAccessStudentIdea } from '../models/StudentIdea.js';
import { Company } from '../models/Company.js';
import { User } from '../models/User.js';
import { studentIdeaPipeline } from '../services/studentIdeaPipeline.js';
import { processUploadedDocument } from '../services/documentProcessorService.js';
import { sendDecisionNotification } from '../services/notificationService.js';
import {
  generateStudentIdeaFeedbackPdfBuffer,
  sendStudentIdeaDiagnosticEmail,
  sendNbfcTranslatedIdeaEmail
} from '../services/studentFeedbackReportService.js';
import {
  isObjectStorageConfigured,
  isS3StorageRef,
  extractS3KeyFromRef,
  generatePresignedObjectUrl,
  persistUploadedVideo,
  verifyDirectUploadedObject,
  deleteStoredVideo,
  cleanupExpiredLocalVideos,
  getVideoStorageStatus
} from '../services/videoStorageService.js';
import { validateStudentIdeaInput } from '../utils/validators.js';
import { logger } from '../utils/logger.js';

const router = Router();

/**
 * Auth middleware allowing Bearer header, auth cookie, or ?token= for HTML5 video/document requests.
 */
function requireMediaAuth(req, res, next) {
  let token = null;
  const authHeader = req.headers.authorization || req.headers.Authorization;
  if (authHeader && typeof authHeader === 'string') {
    const parts = authHeader.split(' ');
    token = parts.length === 2 && /^Bearer$/i.test(parts[0]) ? parts[1].trim() : authHeader.trim();
  }
  if (!token && req.cookies?.token) token = req.cookies.token;
  if (!token && typeof req.query?.token === 'string') token = req.query.token.trim();

  if (!token) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required.' });
  }
  try {
    req.user = jwt.verify(token, config.jwtSecret);
    return next();
  } catch {
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired token.' });
  }
}

async function resolveCompanyNamesMap(ideas) {
  const map = new Map();
  const companyIds = [...new Set(ideas.map((i) => i.company_id).filter(Boolean))];
  await Promise.all(
    companyIds.map(async (cid) => {
      const comp = await Company.findById(cid).catch(() => null);
      if (comp) map.set(cid, comp.name);
    })
  );
  return map;
}

/**
 * GET /api/student-ideas/storage-status
 * Reports video storage driver (S3/R2 object storage vs local fallback), concurrency queue, and retention limits.
 */
router.get('/storage-status', requireAuth, (req, res) => {
  return res.json({
    storage: getVideoStorageStatus(),
    pipelineQueue: studentIdeaPipeline.getConcurrencyStats()
  });
});

/**
 * POST /api/student-ideas/presign-video
 * Issues a short-lived private S3/R2 Presigned PUT URL for zero-server-bandwidth direct browser video uploads.
 * Returns { mode: 'multipart' } when running on local disk fallback without S3/R2 credentials.
 */
router.post('/presign-video', requireAuth, ideaUploadLimiter, (req, res) => {
  try {
    if (!['student', 'merchant'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Only Student or Merchant accounts can request pitch video upload slots.' });
    }

    const { fileName = 'pitch.mp4', contentType = 'video/mp4', sizeBytes = 0 } = req.body || {};
    const maxBytes = (config.videoMaxMb || 45) * 1024 * 1024;
    if (Number(sizeBytes) > maxBytes) {
      return res.status(400).json({ error: `Video file exceeds maximum limit of ${config.videoMaxMb || 45} MB.` });
    }

    if (!isObjectStorageConfigured()) {
      return res.json({
        mode: 'multipart',
        maxVideoMb: config.videoMaxMb || 45
      });
    }

    const ext = path.extname(String(fileName)).toLowerCase() || '.mp4';
    const safeExt = ['.mp4', '.webm', '.mov', '.m4v'].includes(ext) ? ext : '.mp4';
    const objectKey = `private-ideas/${req.user.id}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}${safeExt}`;
    const safeContentType = String(contentType).startsWith('video/') ? contentType : 'video/mp4';

    const uploadUrl = generatePresignedObjectUrl({
      method: 'PUT',
      objectKey,
      expiresSeconds: 300,
      contentType: safeContentType
    });

    return res.json({
      mode: 's3',
      uploadUrl,
      storageKey: objectKey,
      contentType: safeContentType,
      expiresInSeconds: 300
    });
  } catch (error) {
    logger.error('[StudentIdeas Presign Video Error]:', error);
    return res.status(500).json({ error: 'Failed to prepare direct video upload.' });
  }
});

/**
 * POST /api/student-ideas/apply/:companySlug
 * Confidential Student Idea Funding submission routed through AI Idea + Video Pipeline.
 * Supports BOTH direct S3/R2 upload keys (zero Render disk/RAM load) and Multer multipart upload.
 */
router.post('/apply/:companySlug', requireAuth, ideaUploadLimiter, (req, res, next) => {
  studentIdeaUpload(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'File upload validation failed.' });
    }
    return next();
  });
}, async (req, res) => {
  try {
    if (!['student', 'merchant'].includes(req.user.role)) {
      return res.status(403).json({
        error: 'Only registered Student Innovator or Merchant accounts can submit confidential student funding ideas.'
      });
    }

    // Opportunistic expired-video retention sweep
    cleanupExpiredLocalVideos();

    const { companySlug } = req.params;
    const company = await Company.findBySlug(companySlug);
    if (!company) {
      return res.status(404).json({ error: 'Selected NBFC / Finance Company not found.' });
    }
    if (company.status === 'removed') {
      return res.status(403).json({ error: 'This NBFC is currently not accepting new applications.' });
    }

    const body = req.body || {};
    const validation = validateStudentIdeaInput(body);
    if (!validation.isValid) {
      return res.status(400).json({ error: validation.errors[0], details: validation.errors });
    }

    const userRecord = await User.findById(req.user.id).catch(() => null);
    const pitchVideoFile = req.files?.pitch_video?.[0] || null;
    const pitchDeckFile = req.files?.pitch_deck?.[0] || null;
    const studentIdFile = req.files?.student_id_card?.[0] || null;
    const tractionProofFile = req.files?.traction_proof?.[0] || null;

    let videoStorageRef = null;
    let videoName = null;
    let videoMime = null;
    let videoSize = 0;

    // 1. Direct S3/R2 key path (enforce strict ownership prefix private-ideas/<user.id>/)
    const directKey = body.pitch_video_key ? String(body.pitch_video_key).trim() : '';
    if (directKey) {
      const expectedPrefix = `private-ideas/${req.user.id}/`;
      if (!directKey.startsWith(expectedPrefix) || directKey.includes('..')) {
        return res.status(403).json({ error: 'Invalid video storage key ownership.' });
      }
      const head = await verifyDirectUploadedObject(directKey);
      if (!head.exists) {
        return res.status(400).json({ error: 'Uploaded video object could not be verified in cloud storage.' });
      }
      videoStorageRef = `s3://${directKey}`;
      videoName = body.pitch_video_name || path.basename(directKey);
      videoMime = body.pitch_video_mime || head.mimeType || 'video/mp4';
      videoSize = Number(body.pitch_video_size || head.size || 0);
    } else if (pitchVideoFile) {
      const stored = await persistUploadedVideo({
        localFilePath: pitchVideoFile.path,
        studentUserId: req.user.id,
        originalName: pitchVideoFile.originalname,
        mimeType: pitchVideoFile.mimetype,
        size: pitchVideoFile.size
      });
      videoStorageRef = stored?.storageRef || pitchVideoFile.path;
      videoName = pitchVideoFile.originalname;
      videoMime = pitchVideoFile.mimetype;
      videoSize = stored?.size || pitchVideoFile.size;
    }

    let pitchDeckText = '';
    if (pitchDeckFile) {
      const parsedDeck = await processUploadedDocument(pitchDeckFile, 'pitch_deck').catch(() => null);
      pitchDeckText = parsedDeck?.text || '';
    }
    let tractionProofText = '';
    if (tractionProofFile) {
      const parsedTraction = await processUploadedDocument(tractionProofFile, 'traction_proof').catch(() => null);
      tractionProofText = parsedTraction?.text || '';
    }

    const createdIdea = await StudentIdea.create({
      company_id: company.id,
      student_user_id: req.user.id,
      student_name: body.student_name || userRecord?.name || req.user.name || 'Student Founder',
      student_email: body.student_email || userRecord?.email || req.user.email || '',
      college_name: body.college_name || '',
      student_id_number: body.student_id_number || '',
      idea_title: String(body.idea_title).trim(),
      idea_category: body.idea_category || 'edtech',
      problem_statement: String(body.problem_statement).trim(),
      solution_description: String(body.solution_description).trim(),
      uniqueness_claim: String(body.uniqueness_claim).trim(),
      revenue_model: String(body.revenue_model).trim(),
      market_stage: body.market_stage || 'mvp_live',
      live_url: body.live_url ? String(body.live_url).trim() : null,
      monthly_users: Number(body.monthly_users || 0),
      monthly_revenue: Number(body.monthly_revenue || 0),
      requested_amount: Number(body.requested_amount || 0),
      tenure_months: Number(body.tenure_months || 24),
      use_of_funds: body.use_of_funds ? String(body.use_of_funds).trim() : '',
      pitch_video_path: videoStorageRef,
      pitch_video_name: videoName,
      pitch_video_mime: videoMime,
      pitch_video_size: videoSize,
      pitch_video_url: body.pitch_video_url ? String(body.pitch_video_url).trim() : null,
      pitch_deck_path: pitchDeckFile?.path || null,
      pitch_deck_name: pitchDeckFile?.originalname || null,
      pitch_deck_text: pitchDeckText.slice(0, 8000),
      student_id_doc_path: studentIdFile?.path || null,
      traction_proof_path: tractionProofFile?.path || null,
      status: 'ai_review'
    });

    const evalResult = await studentIdeaPipeline.execute({
      ...createdIdea,
      pitch_video_path: videoStorageRef,
      pitch_deck_path: pitchDeckFile?.path || null,
      traction_proof_path: tractionProofFile?.path || null,
      traction_proof_text: tractionProofText
    });

    const evaluated = await StudentIdea.updateEvaluation(createdIdea.id, evalResult);

    // Reclaim binary storage automatically if AI rejected pitch (transcript & score remain in DB)
    if (evalResult.status === 'ai_rejected' && videoStorageRef) {
      await deleteStoredVideo(videoStorageRef);
    }

    // Automatically email Student the AI Diagnostic PDF (missing video points, uniqueness, market capture & ROI)
    let feedbackNotification = null;
    try {
      feedbackNotification = await sendStudentIdeaDiagnosticEmail({
        idea: evaluated,
        companyName: company.name
      });
    } catch (fbErr) {
      logger.warn(`[StudentIdeas Feedback Email Warning] ${evaluated.id}:`, fbErr.message);
    }

    // Automatically email target NBFC the confidential Translated English Report PDF when verified for review
    let nbfcNotification = null;
    if (evalResult.status === 'sent_to_nbfc' && company.email) {
      try {
        nbfcNotification = await sendNbfcTranslatedIdeaEmail({
          idea: evaluated,
          company
        });
      } catch (nbfcErr) {
        logger.warn(`[StudentIdeas NBFC Email Warning] ${evaluated.id}:`, nbfcErr.message);
      }
    }

    return res.status(201).json({
      idea: evaluated.toClientJSON(company.name),
      company: { id: company.id, name: company.name, slug: company.slug },
      feedbackNotification,
      nbfcNotification
    });
  } catch (error) {
    logger.error('[StudentIdeas Submit Error]:', error);
    return res.status(500).json({ error: 'Failed to process student idea funding request.' });
  }
});

/**
 * GET /api/student-ideas/my-ideas
 * Strictly returns ONLY ideas submitted by the authenticated student.
 */
router.get('/my-ideas', requireAuth, async (req, res) => {
  try {
    if (req.user.role === 'super_admin') {
      return res.status(403).json({ error: 'Confidentiality Policy: Super Admins cannot view student ideas.' });
    }
    const { status } = req.query;
    const ideas = await StudentIdea.findByStudentUser(req.user.id, status);
    const compNames = await resolveCompanyNamesMap(ideas);
    return res.json({
      ideas: ideas.map((idea) => idea.toClientJSON(compNames.get(idea.company_id))),
      total: ideas.length
    });
  } catch (error) {
    logger.error('[StudentIdeas my-ideas Error]:', error);
    return res.status(500).json({ error: 'Failed to retrieve your submitted ideas.' });
  }
});

/**
 * GET /api/student-ideas/nbfc-queue
 * Strictly returns AI-verified student ideas addressed to the caller's NBFC (company_id).
 */
router.get('/nbfc-queue', requireAuth, async (req, res) => {
  try {
    if (req.user.role === 'super_admin') {
      return res.status(403).json({ error: 'Confidentiality Policy: Super Admins cannot access private student ideas.' });
    }
    if (!['admin', 'underwriter', 'risk_officer'].includes(req.user.role)) {
      return res.status(403).json({ error: 'NBFC Underwriter or Admin role required.' });
    }
    const companyId = req.user.company_id || req.user.companyId;
    if (!companyId) {
      return res.status(403).json({ error: 'NBFC company association required.' });
    }

    const { status } = req.query;
    const ideas = await StudentIdea.findByCompany(companyId, status);
    const comp = await Company.findById(companyId).catch(() => null);

    return res.json({
      ideas: ideas.map((idea) => idea.toClientJSON(comp?.name)),
      total: ideas.length
    });
  } catch (error) {
    logger.error('[StudentIdeas nbfc-queue Error]:', error);
    return res.status(500).json({ error: 'Failed to load NBFC student idea queue.' });
  }
});

/**
 * GET /api/student-ideas/:id
 * Strictly accessible ONLY to the student owner OR an underwriter/admin at the chosen NBFC.
 */
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const idea = await StudentIdea.findById(req.params.id);
    if (!idea) {
      return res.status(404).json({ error: 'Student idea application not found.' });
    }
    if (!canAccessStudentIdea(req.user, idea)) {
      return res.status(403).json({
        error: 'Confidentiality Violation Blocked: Only the student applicant and chosen NBFC can view this idea.'
      });
    }
    const comp = await Company.findById(idea.company_id).catch(() => null);
    return res.json({ idea: idea.toClientJSON(comp?.name) });
  } catch (error) {
    logger.error('[StudentIdeas Detail Error]:', error);
    return res.status(500).json({ error: 'Failed to load idea details.' });
  }
});

/**
 * GET /api/student-ideas/:id/video
 * Redirects to a 60-second signed S3/R2 URL (zero Render bandwidth) OR streams local disk with HTTP Range.
 */
router.get('/:id/video', requireMediaAuth, async (req, res) => {
  try {
    const idea = await StudentIdea.findById(req.params.id);
    if (!idea) return res.status(404).json({ error: 'Idea not found.' });

    if (!canAccessStudentIdea(req.user, idea)) {
      return res.status(403).json({ error: 'Forbidden: Only student owner and chosen NBFC can watch this pitch video.' });
    }

    if (!idea.pitch_video_path) {
      return res.status(404).json({ error: 'No uploaded video file found for this idea.' });
    }

    res.setHeader('Cache-Control', 'private, no-store');

    if (isS3StorageRef(idea.pitch_video_path) && isObjectStorageConfigured()) {
      const objectKey = extractS3KeyFromRef(idea.pitch_video_path);
      const signedUrl = generatePresignedObjectUrl({ method: 'GET', objectKey, expiresSeconds: 60 });
      return res.redirect(302, signedUrl);
    }

    if (!fs.existsSync(idea.pitch_video_path)) {
      return res.status(404).json({ error: 'Video file no longer exists on local ephemeral storage.' });
    }

    const stat = fs.statSync(idea.pitch_video_path);
    const fileSize = stat.size;
    const contentType = idea.pitch_video_mime || 'video/mp4';
    const range = req.headers.range;

    if (range) {
      const [startStr, endStr] = range.replace(/bytes=/, '').split('-');
      const start = parseInt(startStr, 10);
      const end = endStr ? parseInt(endStr, 10) : fileSize - 1;
      const chunkSize = end - start + 1;

      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType
      });
      return fs.createReadStream(idea.pitch_video_path, { start, end }).pipe(res);
    }

    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes'
    });
    return fs.createReadStream(idea.pitch_video_path).pipe(res);
  } catch (error) {
    logger.error('[StudentIdeas Video Stream Error]:', error);
    return res.status(500).json({ error: 'Failed to stream private pitch video.' });
  }
});

/**
 * GET /api/student-ideas/:id/document/:docType
 * Private document download (pitch_deck | student_id_card | traction_proof).
 */
router.get('/:id/document/:docType', requireMediaAuth, async (req, res) => {
  try {
    const idea = await StudentIdea.findById(req.params.id);
    if (!idea) return res.status(404).json({ error: 'Idea not found.' });

    if (!canAccessStudentIdea(req.user, idea)) {
      return res.status(403).json({ error: 'Forbidden: Private student document.' });
    }

    const pathMap = {
      pitch_deck: idea.pitch_deck_path,
      student_id_card: idea.student_id_doc_path,
      traction_proof: idea.traction_proof_path
    };
    const filePath = pathMap[req.params.docType];
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Requested document not attached.' });
    }

    res.setHeader('Cache-Control', 'private, no-store');
    return res.sendFile(path.resolve(filePath));
  } catch (error) {
    logger.error('[StudentIdeas Document Error]:', error);
    return res.status(500).json({ error: 'Failed to serve document.' });
  }
});

/**
 * GET /api/student-ideas/:id/feedback-pdf
 * Downloads the AI Diagnostic PDF Report (missing video key points, uniqueness, market capture, ROI).
 * Strictly isolated to the student owner and the chosen NBFC.
 */
router.get('/:id/feedback-pdf', requireMediaAuth, async (req, res) => {
  try {
    const idea = await StudentIdea.findById(req.params.id);
    if (!idea) return res.status(404).json({ error: 'Idea not found.' });

    if (!canAccessStudentIdea(req.user, idea)) {
      return res.status(403).json({ error: 'Forbidden: Only student owner and chosen NBFC can access this PDF report.' });
    }

    const comp = await Company.findById(idea.company_id).catch(() => null);
    const isNbfcUser = ['admin', 'underwriter', 'risk_officer'].includes(req.user.role);
    const audience = req.query.view === 'nbfc' || isNbfcUser ? 'nbfc' : 'student';
    const pdfBuffer = await generateStudentIdeaFeedbackPdfBuffer(idea, comp?.name || 'Target NBFC', { audience });
    const filename = audience === 'nbfc'
      ? `Verdika-NBFC-English-Report-${idea.id}.pdf`
      : `Verdika-Idea-Feedback-${idea.id}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(pdfBuffer);
  } catch (error) {
    logger.error('[StudentIdeas Feedback PDF Error]:', error);
    return res.status(500).json({ error: 'Failed to generate AI diagnostic PDF.' });
  }
});

/**
 * POST /api/student-ideas/:id/review
 * NBFC Underwriter/Admin approves or declines the student idea and notifies student via email + PDF.
 */
router.post('/:id/review', requireAuth, async (req, res) => {
  try {
    if (req.user.role === 'super_admin' || !['admin', 'underwriter', 'risk_officer'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden: NBFC Underwriter or Admin access required.' });
    }

    const idea = await StudentIdea.findById(req.params.id);
    if (!idea) {
      return res.status(404).json({ error: 'Student idea not found.' });
    }

    const userCompanyId = req.user.company_id || req.user.companyId;
    if (!userCompanyId || userCompanyId !== idea.company_id) {
      return res.status(403).json({ error: 'Forbidden: Idea belongs to another NBFC.' });
    }

    const { decision, notes } = req.body || {};
    const norm = String(decision || '').toLowerCase();
    if (!['approved', 'approve', 'rejected', 'reject', 'declined', 'decline'].includes(norm)) {
      return res.status(400).json({ error: 'Decision must be approved or declined.' });
    }

    const mappedDecision = norm.includes('approve') ? 'approved' : 'declined';
    const reviewerName = req.user.name || req.user.email || 'NBFC Underwriter';

    const updated = await StudentIdea.updateNbfcReview(idea.id, {
      reviewerId: req.user.id,
      reviewerName,
      decision: mappedDecision,
      notes: notes || ''
    });

    // Notify student via email + Decision Report PDF
    let notification = null;
    try {
      const notifAppShape = {
        id: updated.id,
        user_id: updated.student_user_id,
        applicant_email: updated.student_email,
        status: updated.status,
        reviewer_decision: mappedDecision === 'approved' ? 'approved' : 'rejected',
        routing_reason: notes || updated.ai_summary,
        merchant_data: {
          business_name: `${updated.idea_title} (Student Venture)`,
          applicant_email: updated.student_email,
          email: updated.student_email
        }
      };
      const notifRes = await sendDecisionNotification({
        application: notifAppShape,
        decision: mappedDecision === 'approved' ? 'approved' : 'rejected',
        customNotes: notes || ''
      });
      notification = notifRes?.notification || null;
    } catch (notifErr) {
      logger.warn(`[StudentIdeas Notification Warning] ${updated.id}:`, notifErr.message);
    }

    const comp = await Company.findById(updated.company_id).catch(() => null);
    return res.json({
      message: `Student idea marked as ${mappedDecision}.`,
      idea: updated.toClientJSON(comp?.name),
      notification
    });
  } catch (error) {
    logger.error('[StudentIdeas Review Error]:', error);
    return res.status(500).json({ error: 'Failed to submit NBFC decision.' });
  }
});

export default router;
