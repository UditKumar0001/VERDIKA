import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  fetchStudentIdeaById,
  submitStudentIdeaReview,
  getPrivateStudentVideoUrl,
  getPrivateStudentDocUrl,
  getPrivateStudentFeedbackPdfUrl
} from '../api/studentIdeaApi';

export default function StudentIdeaDetail() {
  const { id } = useParams();
  const { user } = useAuth();

  const [idea, setIdea] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [reviewMsg, setReviewMsg] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    fetchStudentIdeaById(id)
      .then((data) => setIdea(data))
      .catch((err) => setError(err.message || 'Access denied or idea unavailable.'))
      .finally(() => setLoading(false));
  }, [id]);

  const isNbfcReviewer = Boolean(user && ['admin', 'underwriter', 'risk_officer'].includes(user.role));
  const canTakeAction = Boolean(isNbfcReviewer && idea && ['sent_to_nbfc', 'under_nbfc_review'].includes(idea.status));

  const handleReview = async (decision) => {
    setSubmitting(true);
    setReviewMsg('');
    setError('');
    try {
      const res = await submitStudentIdeaReview(idea.id, { decision, notes });
      setIdea(res.idea);
      setReviewMsg(`Decision recorded (${decision.toUpperCase()}). Student notification email & PDF dispatched.`);
    } catch (err) {
      setError(err.message || 'Failed to submit decision.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="dashboard-container">
        <div className="loading-spinner-container">
          <div className="spinner"></div>
          <p>Verifying private idea access permissions...</p>
        </div>
      </div>
    );
  }

  if (error && !idea) {
    return (
      <div className="dashboard-container" style={{ maxWidth: '720px' }}>
        <div className="dashboard-card" style={{ textAlign: 'center', padding: '2.5rem' }}>
          <div style={{ fontSize: '2.2rem', marginBottom: '0.75rem' }}>🔒</div>
          <h2>Confidential Access Restricted</h2>
          <p className="text-muted" style={{ marginBottom: '1.25rem' }}>{error}</p>
          <Link to="/dashboard" className="new-app-btn">← Return to Dashboard</Link>
        </div>
      </div>
    );
  }

  const live = idea.live_market_result || {};
  const uniq = idea.uniqueness_result || {};
  const rev = idea.revenue_result || {};
  const vid = idea.video_eval_result || {};
  const adv = idea.adversarial_result || {};

  return (
    <div className="dashboard-container">
      <div className="dashboard-header" style={{ marginBottom: '1.25rem' }}>
        <div>
          <Link to="/dashboard" className="btn-link" style={{ fontSize: '0.88rem', fontWeight: 700, textDecoration: 'none' }}>
            ← Back to Dashboard
          </Link>
          <h1 className="dashboard-title" style={{ marginTop: '0.4rem' }}>{idea.idea_title}</h1>
          <p className="dashboard-subtitle">
            ID: <code>{idea.id}</code> • Founder: <strong>{idea.student_name}</strong> ({idea.college_name || 'Student Innovator'}) • NBFC: <strong>{idea.company_name || idea.company_id}</strong>
          </p>
        </div>

        <div style={{ textAlign: 'right' }}>
          <span className={`badge ${idea.status === 'approved' ? 'badge-approved' : (idea.status === 'declined' || idea.status === 'ai_rejected') ? 'badge-rejected' : 'badge-review'}`}>
            {idea.status === 'approved' ? 'Approved by NBFC' : idea.status === 'declined' ? 'Declined by NBFC' : idea.status === 'ai_rejected' ? 'Rejected by AI Pre-Screen' : 'Verified & Sent to NBFC'}
          </span>
          <div style={{ fontSize: '1.35rem', fontWeight: 800, marginTop: '0.4rem' }}>
            AI Score: {idea.overall_ai_score}/100
          </div>
        </div>
      </div>

      {/* Zero-Leak Privacy Notice */}
      <div style={{ background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.3)', borderRadius: '10px', padding: '0.85rem 1.1rem', marginBottom: '1.25rem' }}>
        🔐 <strong>Zero-Leak Access Enforced:</strong> Strictly visible only to <strong>{idea.student_name}</strong> and <strong>{idea.company_name || 'Target NBFC'}</strong>. Hidden from all other students, lenders, and Super Admins.
      </div>

      {reviewMsg && <div className="alert alert-success" style={{ marginBottom: '1rem' }}>{reviewMsg}</div>}
      {error && <div className="alert alert-error" style={{ marginBottom: '1rem' }}>{error}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 290px), 1fr))', gap: '1.25rem', alignItems: 'start' }}>
        {/* Left Column: Pitch Details, Private Video & Docs */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div className="dashboard-card">
            <h2 className="card-title">💡 Venture Pitch &amp; Financials</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
              <div>
                <div className="stat-label">Funding Ask</div>
                <div style={{ fontWeight: 800, fontSize: '1.05rem' }}>₹{idea.requested_amount.toLocaleString('en-IN')}</div>
              </div>
              <div>
                <div className="stat-label">Market Stage</div>
                <div style={{ fontWeight: 700 }}>{idea.market_stage}</div>
              </div>
              <div>
                <div className="stat-label">Monthly Users</div>
                <div style={{ fontWeight: 700 }}>{idea.monthly_users.toLocaleString()}</div>
              </div>
              <div>
                <div className="stat-label">Monthly Revenue</div>
                <div style={{ fontWeight: 700 }}>₹{idea.monthly_revenue.toLocaleString('en-IN')}</div>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', fontSize: '0.92rem', lineHeight: 1.5 }}>
              <div><strong>Problem:</strong><p style={{ margin: '0.2rem 0 0' }}>{idea.problem_statement}</p></div>
              <div><strong>Solution:</strong><p style={{ margin: '0.2rem 0 0' }}>{idea.solution_description}</p></div>
              <div><strong>Uniqueness Moat:</strong><p style={{ margin: '0.2rem 0 0' }}>{idea.uniqueness_claim}</p></div>
              <div><strong>Revenue &amp; Repayment Model:</strong><p style={{ margin: '0.2rem 0 0' }}>{idea.revenue_model}</p></div>
              {idea.use_of_funds && <div><strong>Use of Funds:</strong><p style={{ margin: '0.2rem 0 0' }}>{idea.use_of_funds}</p></div>}
              {idea.live_url && (
                <div>
                  <strong>Live URL: </strong>
                  <a href={idea.live_url} target="_blank" rel="noopener noreferrer">{idea.live_url}</a>
                </div>
              )}
            </div>
          </div>

          <div className="dashboard-card">
            <h2 className="card-title">🎥 Private Pitching Video &amp; Documents</h2>
            {idea.has_video_file ? (
              <video
                controls
                preload="metadata"
                src={getPrivateStudentVideoUrl(idea.id)}
                style={{ width: '100%', maxHeight: '340px', borderRadius: '10px', background: '#000', marginBottom: '0.85rem' }}
              />
            ) : idea.pitch_video_url ? (
              <p>External Video Link: <a href={idea.pitch_video_url} target="_blank" rel="noopener noreferrer">{idea.pitch_video_url}</a></p>
            ) : (
              <p className="text-muted">No pitching video file was uploaded.</p>
            )}

            <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
              <a className="btn-secondary" href={getPrivateStudentFeedbackPdfUrl(idea.id)} target="_blank" rel="noopener noreferrer" style={{ padding: '0.45rem 0.9rem', borderRadius: '8px', textDecoration: 'none', fontSize: '0.84rem', fontWeight: 700 }}>
                📑 AI Diagnostic PDF Report
              </a>
              {idea.has_deck_file && (
                <a className="btn-secondary" href={getPrivateStudentDocUrl(idea.id, 'pitch_deck')} target="_blank" rel="noopener noreferrer" style={{ padding: '0.45rem 0.9rem', borderRadius: '8px', textDecoration: 'none', fontSize: '0.84rem' }}>
                  📄 View Pitch Deck
                </a>
              )}
              {idea.has_traction_file && (
                <a className="btn-secondary" href={getPrivateStudentDocUrl(idea.id, 'traction_proof')} target="_blank" rel="noopener noreferrer" style={{ padding: '0.45rem 0.9rem', borderRadius: '8px', textDecoration: 'none', fontSize: '0.84rem' }}>
                  📈 View Traction Proof
                </a>
              )}
              {idea.has_student_id_file && (
                <a className="btn-secondary" href={getPrivateStudentDocUrl(idea.id, 'student_id_card')} target="_blank" rel="noopener noreferrer" style={{ padding: '0.45rem 0.9rem', borderRadius: '8px', textDecoration: 'none', fontSize: '0.84rem' }}>
                  🪪 View Student ID
                </a>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: 5-Agent AI Verification + NBFC Decision */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div className="dashboard-card">
            <h2 className="card-title">🤖 5-Agent AI Idea Evaluation</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <div style={{ padding: '0.85rem', borderRadius: '8px', background: 'var(--bg-input)' }}>
                <strong>1. Working in Market Check — {live.liveScore ?? 0}/100</strong>
                <div className="text-muted" style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>{live.evidenceSummary}</div>
              </div>
              <div style={{ padding: '0.85rem', borderRadius: '8px', background: 'var(--bg-input)' }}>
                <strong>2. Uniqueness &amp; Competitor Check — {uniq.uniquenessScore ?? 0}/100</strong>
                <div className="text-muted" style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>{uniq.marketComparison || uniq.summary}</div>
              </div>
              <div style={{ padding: '0.85rem', borderRadius: '8px', background: 'var(--bg-input)' }}>
                <strong>3. Income &amp; Repayment Viability — {rev.revenueViabilityScore ?? 0}/100 ({rev.incomePotential || 'N/A'})</strong>
                <div className="text-muted" style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>
                  Est. EMI: ₹{Number(rev.estimatedMonthlyEmi || 0).toLocaleString('en-IN')}/mo • Coverage: {rev.revenueCoverageRatio ?? 0}x
                  {rev.annualRoiPct !== undefined ? ` • Est. Annual ROI: ${rev.annualRoiPct}%` : ''}
                </div>
                <div className="text-muted" style={{ fontSize: '0.83rem', marginTop: '0.2rem' }}>{rev.roiSummary || rev.rationale}</div>
              </div>
              <div style={{ padding: '0.85rem', borderRadius: '8px', background: 'var(--bg-input)' }}>
                <strong>4. Pitch Video Evaluation — {vid.videoViabilityScore ?? 0}/100</strong>
                <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginTop: '0.35rem' }}>
                  <span className="badge badge-approved" style={{ fontSize: '0.72rem' }}>
                    🗣️ {vid.detectedLanguage || 'English'}{vid.translatedToEnglish ? ' → Translated to English' : ''}
                  </span>
                  <span className="badge badge-review" style={{ fontSize: '0.72rem' }}>
                    Consistency: {vid.consistencyWithForm || 'Pending'}
                  </span>
                  {vid.demoObserved !== null && vid.demoObserved !== undefined && (
                    <span className="badge badge-review" style={{ fontSize: '0.72rem' }}>
                      Demo Observed: {vid.demoObserved ? 'Yes' : 'No'}
                    </span>
                  )}
                </div>
                <div className="text-muted" style={{ fontSize: '0.83rem', marginTop: '0.4rem' }}>
                  <strong>English Report Summary:</strong> {vid.englishTranslatedTranscript || vid.transcriptSummary}
                </div>
                {vid.originalTranscriptExcerpt && (
                  <div className="text-muted" style={{ fontSize: '0.78rem', marginTop: '0.3rem', fontStyle: 'italic' }}>
                    Original Spoken Excerpt ({vid.detectedLanguage}): {vid.originalTranscriptExcerpt}
                  </div>
                )}
                {Array.isArray(vid.missingKeyPoints) && vid.missingKeyPoints.length > 0 && (
                  <div style={{ fontSize: '0.8rem', marginTop: '0.35rem', color: '#f59e0b' }}>
                    <strong>Missing Video Points:</strong> {vid.missingKeyPoints.join(' • ')}
                  </div>
                )}
              </div>
              <div style={{ padding: '0.85rem', borderRadius: '8px', background: 'var(--bg-input)' }}>
                <strong>5. Adversarial Integrity Audit — Robustness {adv.robustnessScore ?? 100}/100</strong>
                <div className="text-muted" style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>{adv.summary}</div>
              </div>
            </div>
          </div>

          {canTakeAction && (
            <div className="dashboard-card action-panel-card">
              <h2 className="card-title">✍️ NBFC Funding Decision</h2>
              <p className="text-muted" style={{ fontSize: '0.88rem', marginBottom: '0.9rem' }}>
                Approve or decline this student venture. Your decision and explanation will update the Student Dashboard and send a signed PDF email.
              </p>
              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label htmlFor="nbfc-idea-notes">NBFC Rationale &amp; Funding Terms / Decline Reason</label>
                <textarea
                  id="nbfc-idea-notes"
                  rows={3}
                  className="notes-textarea"
                  placeholder="Enter approval terms or clear reason for declining..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
              <div className="decision-button-group">
                <button type="button" className="btn-approve" disabled={submitting} onClick={() => handleReview('approved')}>
                  {submitting ? 'Submitting...' : '✓ Approve Funding'}
                </button>
                <button type="button" className="btn-reject" disabled={submitting} onClick={() => handleReview('declined')}>
                  {submitting ? 'Submitting...' : '✕ Decline Pitch'}
                </button>
              </div>
            </div>
          )}

          {idea.nbfc_decision && (
            <div className="dashboard-card closed-summary-card">
              <span className="closed-tag">NBFC Verdict Finalized</span>
              <h3 className="closed-title" style={{ marginTop: '0.5rem' }}>
                Decision: {idea.nbfc_decision.toUpperCase()}
              </h3>
              <p className="closed-sub">Reviewed by {idea.nbfc_reviewer_name || 'NBFC Underwriter'}</p>
              {idea.nbfc_notes && (
                <div className="closed-notes-box" style={{ marginTop: '0.75rem' }}>
                  <span className="notes-label">Clarified Decision Reason:</span>
                  <p className="notes-text">{idea.nbfc_notes}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
