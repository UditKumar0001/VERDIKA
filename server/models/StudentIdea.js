import crypto from 'crypto';
import { db } from '../config/db.js';

const parseJSON = (v, fallback = null) => {
  if (!v) return fallback;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return fallback;
  }
};

/**
 * Strict Zero-Leak Access Control for Student Idea Applications.
 * Only the student who created the idea and underwriters/admins of the chosen NBFC can access it.
 * Explicitly blocks super_admin, other NBFCs, and other students.
 */
export function canAccessStudentIdea(user, idea) {
  if (!user || !idea) return false;
  if (user.role === 'super_admin') return false;

  if (idea.student_user_id && user.id === idea.student_user_id) {
    return true;
  }

  if (['admin', 'underwriter', 'risk_officer'].includes(user.role)) {
    const userCompanyId = user.company_id || user.companyId;
    return Boolean(userCompanyId && idea.company_id && userCompanyId === idea.company_id);
  }

  return false;
}

export class StudentIdea {
  constructor(row) {
    Object.assign(this, {
      ...row,
      monthly_users: Number(row.monthly_users || 0),
      monthly_revenue: Number(row.monthly_revenue || 0),
      requested_amount: Number(row.requested_amount || 0),
      tenure_months: Number(row.tenure_months || 24),
      pitch_video_size: Number(row.pitch_video_size || 0),
      overall_ai_score: Number(row.overall_ai_score || 0),
      live_market_result: parseJSON(row.live_market_result, null),
      uniqueness_result: parseJSON(row.uniqueness_result, null),
      revenue_result: parseJSON(row.revenue_result, null),
      video_eval_result: parseJSON(row.video_eval_result, null),
      adversarial_result: parseJSON(row.adversarial_result, null),
      agent_trace: parseJSON(row.agent_trace, [])
    });
  }

  static fromRow(row) {
    if (!row) return null;
    return new StudentIdea(row);
  }

  /**
   * Sanitizes record for API output (strips internal server file system paths).
   */
  toClientJSON(companyName = null) {
    const copy = { ...this };
    const hasVideoFile = Boolean(copy.pitch_video_path);
    const hasDeckFile = Boolean(copy.pitch_deck_path);
    const hasStudentIdFile = Boolean(copy.student_id_doc_path);
    const hasTractionFile = Boolean(copy.traction_proof_path);

    delete copy.pitch_video_path;
    delete copy.pitch_deck_path;
    delete copy.student_id_doc_path;
    delete copy.traction_proof_path;

    return {
      ...copy,
      company_name: companyName || copy.company_name || null,
      has_video_file: hasVideoFile,
      has_deck_file: hasDeckFile,
      has_student_id_file: hasStudentIdFile,
      has_traction_file: hasTractionFile
    };
  }

  static async create(data) {
    const now = new Date().toISOString();
    const id = data.id || 'IDEA-' + crypto.randomUUID().slice(0, 8).toUpperCase();

    await db.run(
      `INSERT INTO student_idea_applications (
        id, company_id, student_user_id, student_name, student_email, college_name, student_id_number,
        idea_title, idea_category, problem_statement, solution_description, uniqueness_claim,
        revenue_model, market_stage, live_url, monthly_users, monthly_revenue,
        requested_amount, tenure_months, use_of_funds,
        pitch_video_path, pitch_video_name, pitch_video_mime, pitch_video_size, pitch_video_url,
        pitch_deck_path, pitch_deck_name, pitch_deck_text, student_id_doc_path, traction_proof_path,
        status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        data.company_id,
        data.student_user_id,
        data.student_name || null,
        data.student_email || null,
        data.college_name || null,
        data.student_id_number || null,
        data.idea_title,
        data.idea_category || 'edtech',
        data.problem_statement || '',
        data.solution_description || '',
        data.uniqueness_claim || '',
        data.revenue_model || '',
        data.market_stage || 'mvp_live',
        data.live_url || null,
        Number(data.monthly_users || 0),
        Number(data.monthly_revenue || 0),
        Number(data.requested_amount || 0),
        Number(data.tenure_months || 24),
        data.use_of_funds || '',
        data.pitch_video_path || null,
        data.pitch_video_name || null,
        data.pitch_video_mime || null,
        Number(data.pitch_video_size || 0),
        data.pitch_video_url || null,
        data.pitch_deck_path || null,
        data.pitch_deck_name || null,
        data.pitch_deck_text || null,
        data.student_id_doc_path || null,
        data.traction_proof_path || null,
        data.status || 'ai_review',
        now,
        now
      ]
    );
    return StudentIdea.findById(id);
  }

  static async findById(id) {
    if (!id) return null;
    const row = await db.get('SELECT * FROM student_idea_applications WHERE id = ?', [id]);
    return StudentIdea.fromRow(row);
  }

  static async findByStudentUser(studentUserId, statusFilter = null) {
    if (!studentUserId) return [];
    let sql = 'SELECT * FROM student_idea_applications WHERE student_user_id = ?';
    const params = [studentUserId];
    if (statusFilter && statusFilter !== 'ALL') {
      sql += ' AND LOWER(status) = LOWER(?)';
      params.push(statusFilter);
    }
    sql += ' ORDER BY created_at DESC';
    const rows = await db.all(sql, params);
    return rows.map((r) => StudentIdea.fromRow(r));
  }

  static async findByCompany(companyId, statusFilter = null) {
    if (!companyId) return [];
    // Only surface AI-verified / routed ideas and reviewed ideas to NBFC (hide ai_rejected noise unless requested)
    let sql = `SELECT * FROM student_idea_applications WHERE company_id = ? AND status != 'ai_rejected'`;
    const params = [companyId];
    if (statusFilter && statusFilter !== 'ALL') {
      sql += ' AND LOWER(status) = LOWER(?)';
      params.push(statusFilter);
    }
    sql += ' ORDER BY created_at DESC';
    const rows = await db.all(sql, params);
    return rows.map((r) => StudentIdea.fromRow(r));
  }

  static async updateEvaluation(id, evaluation) {
    const now = new Date().toISOString();
    await db.run(
      `UPDATE student_idea_applications SET
        live_market_result = ?,
        uniqueness_result = ?,
        revenue_result = ?,
        video_eval_result = ?,
        adversarial_result = ?,
        agent_trace = ?,
        overall_ai_score = ?,
        ai_decision = ?,
        ai_summary = ?,
        status = ?,
        updated_at = ?
       WHERE id = ?`,
      [
        JSON.stringify(evaluation.live_market_result || {}),
        JSON.stringify(evaluation.uniqueness_result || {}),
        JSON.stringify(evaluation.revenue_result || {}),
        JSON.stringify(evaluation.video_eval_result || {}),
        JSON.stringify(evaluation.adversarial_result || {}),
        JSON.stringify(evaluation.agent_trace || []),
        Number(evaluation.overall_ai_score || 0),
        evaluation.ai_decision || 'needs_more_proof',
        evaluation.ai_summary || '',
        evaluation.status || 'sent_to_nbfc',
        now,
        id
      ]
    );
    return StudentIdea.findById(id);
  }

  static async updateNbfcReview(id, { reviewerId, reviewerName, decision, notes = '' }) {
    const now = new Date().toISOString();
    const norm = String(decision || '').toLowerCase();
    const isApproved = norm.includes('approve');
    const cleanDecision = isApproved ? 'approved' : 'declined';
    const newStatus = isApproved ? 'approved' : 'declined';

    await db.run(
      `UPDATE student_idea_applications SET
        nbfc_reviewer_id = ?,
        nbfc_reviewer_name = ?,
        nbfc_decision = ?,
        nbfc_notes = ?,
        status = ?,
        updated_at = ?
       WHERE id = ?`,
      [reviewerId, reviewerName || 'NBFC Underwriter', cleanDecision, notes || '', newStatus, now, id]
    );
    return StudentIdea.findById(id);
  }
}
