import React, { useState, useEffect, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { getPublicCompanies } from '../api/companyApi';
import {
  submitStudentIdeaApplication,
  requestVideoPresign,
  uploadVideoDirectToObjectStorage,
  getPrivateStudentFeedbackPdfUrl
} from '../api/studentIdeaApi';

const SAMPLE_STUDENT_IDEA = {
  college_name: 'JECRC University, Jaipur',
  student_id_number: 'STU-2026-CS-104',
  idea_title: 'KisanPulse AI — Vernacular Soil & Mandi Price Telemetry',
  idea_category: 'agritech',
  problem_statement:
    'Smallholder farmers lose 18-24% of harvest value because lab soil testing takes 14 days and local mandi price manipulation goes undetected in vernacular workflows.',
  solution_description:
    'We built an offline-first WhatsApp + low-cost IoT NPK probe workflow that delivers real-time soil nutrient guidance and live district mandi net-margin alerts in Hindi and Rajasthani.',
  uniqueness_claim:
    'Combines sub-₹900 reusable probe hardware with hyperlocal mandi logistics telemetry and voice-first Hindi diagnostics; no competitor integrates probe readings directly with local mandi transport pooling.',
  revenue_model:
    'B2B SaaS subscription of ₹499/month per FPO plus ₹45 per soil scan fee and 1.5% commission on direct buyer-to-FPO bulk trades.',
  market_stage: 'live_revenue',
  live_url: 'https://example.org',
  monthly_users: '420',
  monthly_revenue: '48000',
  requested_amount: '400000',
  tenure_months: '24',
  use_of_funds:
    '₹2.2L for assembling 250 IoT probe units for Rajasthan FPO orders; ₹1.1L for Hindi voice agent server scaling; ₹0.7L for pilot onboarding across 6 districts.'
};

const formatFileSize = (bytes) => {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export default function StudentIdeaApply() {
  const { companySlug } = useParams();
  const { user, isAuthenticated } = useAuth();

  const videoInputRef = useRef(null);
  const deckInputRef = useRef(null);
  const tractionInputRef = useRef(null);
  const studentIdInputRef = useRef(null);

  const [companies, setCompanies] = useState([]);
  const [selectedSlug, setSelectedSlug] = useState(companySlug || '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submittedResult, setSubmittedResult] = useState(null);

  const [form, setForm] = useState({
    student_name: user?.name || '',
    student_email: user?.email || '',
    college_name: '',
    student_id_number: '',
    idea_title: '',
    idea_category: 'edtech',
    problem_statement: '',
    solution_description: '',
    uniqueness_claim: '',
    revenue_model: '',
    market_stage: 'live_users',
    live_url: '',
    monthly_users: '0',
    monthly_revenue: '0',
    requested_amount: '300000',
    tenure_months: '24',
    use_of_funds: '',
    pitch_video_url: ''
  });

  const [files, setFiles] = useState({
    pitch_video: null,
    pitch_deck: null,
    student_id_card: null,
    traction_proof: null
  });
  const [videoPreviewUrl, setVideoPreviewUrl] = useState(null);
  const [videoDurationSec, setVideoDurationSec] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);

  useEffect(() => {
    if (user) {
      setForm((prev) => ({
        ...prev,
        student_name: prev.student_name || user.name || '',
        student_email: prev.student_email || user.email || ''
      }));
    }
  }, [user]);

  useEffect(() => {
    getPublicCompanies()
      .then((res) => {
        const list = res.companies || [];
        setCompanies(list);
        if (companySlug) {
          setSelectedSlug(companySlug);
        } else if (list.length > 0 && !selectedSlug) {
          setSelectedSlug(list[0].slug);
        }
      })
      .catch(() => {});
  }, [companySlug]);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [videoPreviewUrl]);

  const handleFieldChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    setError('');
  };

  const handleFileSelect = (fieldName, file) => {
    if (!file) return;
    if (fieldName === 'pitch_video') {
      const maxBytes = 45 * 1024 * 1024;
      if (file.size > maxBytes) {
        setError(`Pitching video is ${(file.size / (1024 * 1024)).toFixed(1)} MB, which exceeds the 45 MB cap. Please trim or compress to 720p.`);
        return;
      }
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
      setVideoDurationSec(null);
      setVideoPreviewUrl(URL.createObjectURL(file));
    }
    setFiles((prev) => ({ ...prev, [fieldName]: file }));
    setError('');
  };

  const removeFile = (fieldName) => {
    setFiles((prev) => ({ ...prev, [fieldName]: null }));
    if (fieldName === 'pitch_video' && videoPreviewUrl) {
      URL.revokeObjectURL(videoPreviewUrl);
      setVideoPreviewUrl(null);
      setVideoDurationSec(null);
      if (videoInputRef.current) videoInputRef.current.value = '';
    }
  };

  const fillDemoSample = () => {
    setForm((prev) => ({ ...prev, ...SAMPLE_STUDENT_IDEA }));
    setError('');
  };

  const selectedCompany = companies.find((c) => c.slug === selectedSlug);
  const canSubmitRole = isAuthenticated && user && ['student', 'merchant'].includes(user.role);

  const estimatedEmi = (() => {
    const P = Number(form.requested_amount) || 0;
    const n = Math.max(1, Number(form.tenure_months) || 24);
    const r = (Number(selectedCompany?.default_interest_rate || 14) / 12) / 100;
    if (P <= 0) return 0;
    return Math.round((P * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1));
  })();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!canSubmitRole) {
      setError('Please sign in with a Student Innovator (or Merchant) account above before submitting.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (!selectedSlug) {
      setError('Please select a target NBFC partner.');
      return;
    }

    setSubmitting(true);
    setUploadProgress(null);
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => fd.append(k, v ?? ''));

      if (files.pitch_video) {
        const presign = await requestVideoPresign({
          fileName: files.pitch_video.name,
          contentType: files.pitch_video.type || 'video/mp4',
          sizeBytes: files.pitch_video.size
        });

        if (presign.mode === 's3' && presign.uploadUrl && presign.storageKey) {
          setUploadProgress(1);
          await uploadVideoDirectToObjectStorage(
            presign.uploadUrl,
            files.pitch_video,
            presign.contentType,
            (pct) => setUploadProgress(pct)
          );
          fd.append('pitch_video_key', presign.storageKey);
          fd.append('pitch_video_name', files.pitch_video.name);
          fd.append('pitch_video_mime', presign.contentType || files.pitch_video.type || 'video/mp4');
          fd.append('pitch_video_size', String(files.pitch_video.size));
        } else {
          fd.append('pitch_video', files.pitch_video);
        }
      }

      if (files.pitch_deck) fd.append('pitch_deck', files.pitch_deck);
      if (files.student_id_card) fd.append('student_id_card', files.student_id_card);
      if (files.traction_proof) fd.append('traction_proof', files.traction_proof);

      const res = await submitStudentIdeaApplication(selectedSlug, fd);
      setSubmittedResult(res);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err.message || 'Failed to run AI Idea Evaluation.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSubmitting(false);
      setUploadProgress(null);
    }
  };

  if (submittedResult?.idea) {
    const idea = submittedResult.idea;
    const sentToNbfc = idea.status === 'sent_to_nbfc';
    return (
      <div className="dashboard-container" style={{ maxWidth: '960px', paddingTop: '6.5rem' }}>
        <div className="dashboard-card" style={{ padding: '2rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem' }}>
            <div>
              <span className={`badge ${sentToNbfc ? 'badge-approved' : 'badge-rejected'}`}>
                {sentToNbfc ? '🔒 Verified & Sent Privately to NBFC' : 'AI Verification Feedback'}
              </span>
              <h1 style={{ margin: '0.6rem 0 0.25rem', fontSize: '1.65rem' }}>{idea.idea_title}</h1>
              <p className="text-muted" style={{ margin: 0 }}>
                Application ID: <code>{idea.id}</code> • NBFC: <strong>{idea.company_name || selectedCompany?.name}</strong>
              </p>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                AI Innovation Score
              </div>
              <div style={{ fontSize: '2.1rem', fontWeight: 800, color: sentToNbfc ? '#10b981' : '#f59e0b' }}>
                {idea.overall_ai_score}/100
              </div>
            </div>
          </div>

          <div style={{ background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.3)', borderRadius: '10px', padding: '1rem', marginBottom: '1.5rem' }}>
            <div><strong>Zero-Leak Privacy Confirmed:</strong> {idea.ai_summary} This submission is strictly visible only to your account and <strong>{idea.company_name}</strong>.</div>
            <div style={{ marginTop: '0.5rem', fontSize: '0.88rem' }}>
              ✉️ <strong>AI Diagnostic PDF Sent:</strong> Report detailing pitch video missing key points, uniqueness gaps, market capture, and ROI has been dispatched to{' '}
              <code>{submittedResult.feedbackNotification?.recipientEmail || idea.student_email}</code>
              {submittedResult.feedbackNotification?.sentVia ? ` (${submittedResult.feedbackNotification.sentVia})` : ''}.
            </div>
            {sentToNbfc && (
              <div style={{ marginTop: '0.35rem', fontSize: '0.88rem' }}>
                🌐 <strong>Translated English NBFC Memo Dispatched:</strong> Video language detected as{' '}
                <strong>{idea.video_eval_result?.detectedLanguage || 'Auto-Detected'}</strong> — translated English report sent privately to <strong>{idea.company_name || selectedCompany?.name}</strong>.
              </div>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
            <div className="stat-card" style={{ margin: 0 }}>
              <div className="stat-label">Market Working Check</div>
              <div className="stat-value" style={{ fontSize: '1.35rem' }}>{idea.live_market_result?.liveScore ?? 0}/100</div>
              <div className="text-muted" style={{ fontSize: '0.8rem', marginTop: '0.35rem' }}>
                {idea.live_market_result?.isWorkingInMarket ? '✓ Working in Market' : 'Pre-launch / Limited proof'}
              </div>
            </div>
            <div className="stat-card" style={{ margin: 0 }}>
              <div className="stat-label">Uniqueness Score</div>
              <div className="stat-value" style={{ fontSize: '1.35rem' }}>{idea.uniqueness_result?.uniquenessScore ?? 0}/100</div>
              <div className="text-muted" style={{ fontSize: '0.8rem', marginTop: '0.35rem' }}>
                {idea.uniqueness_result?.isUnique ? '✓ Differentiated Idea' : 'High Market Overlap'}
              </div>
            </div>
            <div className="stat-card" style={{ margin: 0 }}>
              <div className="stat-label">Income Viability</div>
              <div className="stat-value" style={{ fontSize: '1.35rem' }}>{idea.revenue_result?.revenueViabilityScore ?? 0}/100</div>
              <div className="text-muted" style={{ fontSize: '0.8rem', marginTop: '0.35rem' }}>
                Potential: {idea.revenue_result?.incomePotential || 'Moderate'}
              </div>
            </div>
            <div className="stat-card" style={{ margin: 0 }}>
              <div className="stat-label">Pitch Video Audit</div>
              <div className="stat-value" style={{ fontSize: '1.35rem' }}>{idea.video_eval_result?.videoViabilityScore ?? 0}/100</div>
              <div className="text-muted" style={{ fontSize: '0.8rem', marginTop: '0.35rem' }}>
                {idea.video_eval_result?.consistencyWithForm || 'Assessed'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
            <Link to={`/student-ideas/${idea.id}`} className="new-app-btn">
              Inspect Full AI Report &amp; Private Pitch →
            </Link>
            <a
              href={getPrivateStudentFeedbackPdfUrl(idea.id)}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-secondary"
              style={{ textDecoration: 'none', padding: '0.7rem 1.25rem', borderRadius: '8px', fontWeight: 700 }}
            >
              📄 Download AI Diagnostic PDF
            </a>
            <Link to="/dashboard" className="btn-secondary" style={{ textDecoration: 'none', padding: '0.7rem 1.25rem', borderRadius: '8px' }}>
              Go to My Dashboard
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-container" style={{ maxWidth: '960px', paddingTop: '6.5rem' }}>
      <div className="dashboard-header" style={{ marginBottom: '1.5rem' }}>
        <div>
          <div className="merchant-welcome-tag">🎓 Confidential Student Innovation Funding</div>
          <h1 className="dashboard-title">Pitch Your Idea &amp; Video to Verified NBFCs</h1>
          <p className="dashboard-subtitle">
            AI agents verify your market traction, uniqueness, revenue potential, and pitching video — then route verified applications privately to your chosen NBFC.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={fillDemoSample}
          style={{ padding: '0.65rem 1.1rem', borderRadius: '10px', fontWeight: 700, cursor: 'pointer' }}
        >
          ✨ Fill Working Startup Sample
        </button>
      </div>

      {/* Confidentiality Lock Notice */}
      <div className="dashboard-card" style={{ marginBottom: '1.25rem', background: 'rgba(79, 70, 229, 0.06)', borderColor: 'rgba(79, 70, 229, 0.28)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '1.5rem' }}>🔐</span>
          <div style={{ flex: 1 }}>
            <strong style={{ display: 'block', marginBottom: '0.2rem' }}>Zero-Leak Confidentiality Guarantee</strong>
            <span className="text-muted" style={{ fontSize: '0.88rem' }}>
              Your idea description, traction data, deck, and <strong>pitching video</strong> are encrypted/isolated so <strong>ONLY you and your chosen NBFC</strong> can see them. Super Admins, other NBFCs, and other students are strictly blocked.
            </span>
          </div>
        </div>
      </div>

      {/* Account Notice if not signed in as Student / Merchant */}
      {!canSubmitRole && (
        <div className="dashboard-card" style={{ marginBottom: '1.25rem', border: '1px solid #f59e0b', background: 'rgba(245, 158, 11, 0.08)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
            <div>
              <strong style={{ display: 'block', marginBottom: '0.25rem' }}>
                {isAuthenticated
                  ? `Signed in as "${user?.role}" — Student/Merchant account required to submit`
                  : 'Sign in or create a Student account to submit confidentially'}
              </strong>
              <span className="text-muted" style={{ fontSize: '0.86rem' }}>
                You can inspect the full form &amp; Pitching Video upload section below, and sign in before clicking Submit.
              </span>
            </div>
            <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
              <Link to="/signup" className="new-app-btn" style={{ padding: '0.55rem 1rem', fontSize: '0.85rem' }}>
                Create Student Account →
              </Link>
              <Link to="/login" className="btn-secondary" style={{ textDecoration: 'none', padding: '0.55rem 1rem', borderRadius: '8px', fontSize: '0.85rem', fontWeight: 700 }}>
                Sign In
              </Link>
            </div>
          </div>
        </div>
      )}

      {error && <div className="alert alert-error" style={{ marginBottom: '1.25rem' }}>{error}</div>}

      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.35rem' }}>
        {/* SECTION 1: STUDENT PROFILE & TARGET NBFC */}
        <div className="dashboard-card" style={{ padding: '1.6rem' }}>
          <h2 className="card-title" style={{ marginBottom: '1rem' }}>1️⃣ Student Innovator &amp; Target NBFC</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1rem' }}>
            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="target-nbfc">Select Target NBFC / Finance Company *</label>
              <select
                id="target-nbfc"
                className="auth-select"
                value={selectedSlug}
                onChange={(e) => setSelectedSlug(e.target.value)}
                required
              >
                {companies.length === 0 && <option value="verdika-capital">Verdika Capital</option>}
                {companies.map((c) => (
                  <option key={c.id || c.slug} value={c.slug}>
                    {c.name} ({c.badge || 'NBFC Partner'})
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="student_name">Student Founder Name *</label>
              <input id="student_name" name="student_name" value={form.student_name} onChange={handleFieldChange} required />
            </div>

            <div className="form-group">
              <label htmlFor="student_email">Student Email *</label>
              <input id="student_email" name="student_email" type="email" value={form.student_email} onChange={handleFieldChange} required />
            </div>

            <div className="form-group">
              <label htmlFor="college_name">College / University Name *</label>
              <input id="college_name" name="college_name" placeholder="e.g. IIT Delhi / JECRC University" value={form.college_name} onChange={handleFieldChange} required />
            </div>

            <div className="form-group">
              <label htmlFor="student_id_number">College Roll / Student ID Number</label>
              <input id="student_id_number" name="student_id_number" placeholder="e.g. 2026CS104" value={form.student_id_number} onChange={handleFieldChange} />
            </div>
          </div>
        </div>

        {/* SECTION 2: IDEA PITCH, UNIQUENESS & REVENUE */}
        <div className="dashboard-card" style={{ padding: '1.6rem' }}>
          <h2 className="card-title" style={{ marginBottom: '1rem' }}>2️⃣ Startup Idea, Uniqueness &amp; Income Model</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1rem' }}>
            <div className="form-group">
              <label htmlFor="idea_title">Startup / Idea Title *</label>
              <input id="idea_title" name="idea_title" placeholder="e.g. KisanPulse AI" value={form.idea_title} onChange={handleFieldChange} required />
            </div>

            <div className="form-group">
              <label htmlFor="idea_category">Domain / Category *</label>
              <select id="idea_category" name="idea_category" className="auth-select" value={form.idea_category} onChange={handleFieldChange}>
                <option value="edtech">EdTech &amp; Campus</option>
                <option value="fintech">FinTech &amp; Payments</option>
                <option value="agritech">AgriTech &amp; Rural Supply</option>
                <option value="healthtech">HealthTech &amp; Diagnostics</option>
                <option value="saas">B2B SaaS / AI Automation</option>
                <option value="cleantech">CleanTech / EV / Hardware</option>
                <option value="commerce">D2C / Local Commerce</option>
                <option value="other">Other Creative Venture</option>
              </select>
            </div>

            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="problem_statement">Problem Being Solved *</label>
              <textarea id="problem_statement" name="problem_statement" rows={2} className="notes-textarea" placeholder="What real-world problem exists today?" value={form.problem_statement} onChange={handleFieldChange} required />
            </div>

            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="solution_description">How Your Solution Works *</label>
              <textarea id="solution_description" name="solution_description" rows={2} className="notes-textarea" placeholder="Describe how customers use your product..." value={form.solution_description} onChange={handleFieldChange} required />
            </div>

            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="uniqueness_claim">Why Is It Unique vs Existing Competitors? *</label>
              <textarea id="uniqueness_claim" name="uniqueness_claim" rows={2} className="notes-textarea" placeholder="Explain your differentiation, IP, cost advantage, or distribution moat..." value={form.uniqueness_claim} onChange={handleFieldChange} required />
            </div>

            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="revenue_model">How Will It Generate Income &amp; Repay NBFC Funding? *</label>
              <textarea id="revenue_model" name="revenue_model" rows={2} className="notes-textarea" placeholder="Pricing, margins, subscription/commission model..." value={form.revenue_model} onChange={handleFieldChange} required />
            </div>
          </div>
        </div>

        {/* SECTION 3: MARKET WORKING PROOF & FUNDING ASK */}
        <div className="dashboard-card" style={{ padding: '1.6rem' }}>
          <h2 className="card-title" style={{ marginBottom: '1rem' }}>3️⃣ Working Market Traction &amp; Funding Request</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1rem' }}>
            <div className="form-group">
              <label htmlFor="market_stage">Current Market Working Status *</label>
              <select id="market_stage" name="market_stage" className="auth-select" value={form.market_stage} onChange={handleFieldChange}>
                <option value="live_revenue">Already Working in Market with Revenue</option>
                <option value="live_users">Live Product with Active Users</option>
                <option value="mvp_live">Working MVP / Campus Pilot</option>
                <option value="prototype">Early Prototype (Pre-Launch)</option>
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="live_url">Live Website / App / Play Store / GitHub URL</label>
              <input id="live_url" name="live_url" type="url" placeholder="https://yourproduct.com" value={form.live_url} onChange={handleFieldChange} />
            </div>

            <div className="form-group">
              <label htmlFor="monthly_users">Monthly Active Users / Customers</label>
              <input id="monthly_users" name="monthly_users" type="number" min="0" value={form.monthly_users} onChange={handleFieldChange} />
            </div>

            <div className="form-group">
              <label htmlFor="monthly_revenue">Current Monthly Revenue (₹)</label>
              <input id="monthly_revenue" name="monthly_revenue" type="number" min="0" value={form.monthly_revenue} onChange={handleFieldChange} />
            </div>

            <div className="form-group">
              <label htmlFor="requested_amount">Funding Requested from NBFC (₹) *</label>
              <input id="requested_amount" name="requested_amount" type="number" min="10000" max="50000000" value={form.requested_amount} onChange={handleFieldChange} required />
            </div>

            <div className="form-group">
              <label htmlFor="tenure_months">Repayment Tenure (Months)</label>
              <select id="tenure_months" name="tenure_months" className="auth-select" value={form.tenure_months} onChange={handleFieldChange}>
                <option value="12">12 Months</option>
                <option value="18">18 Months</option>
                <option value="24">24 Months</option>
                <option value="36">36 Months</option>
              </select>
              <span className="field-hint">Est. EMI @ {selectedCompany?.default_interest_rate || 14}% p.a.: ₹{estimatedEmi.toLocaleString('en-IN')}/mo</span>
            </div>

            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="use_of_funds">Use of Funds Breakdown</label>
              <textarea id="use_of_funds" name="use_of_funds" rows={2} className="notes-textarea" placeholder="Exactly how will the NBFC funds be deployed?" value={form.use_of_funds} onChange={handleFieldChange} />
            </div>
          </div>
        </div>

        {/* SECTION 4: PROMINENT PITCHING VIDEO UPLOAD & SUPPORTING DOCS */}
        <div className="dashboard-card" id="pitch-video-upload-section" style={{ padding: '1.6rem', border: '2px solid rgba(99, 102, 241, 0.35)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem' }}>
            <div>
              <h2 className="card-title" style={{ margin: 0 }}>4️⃣ Upload Confidential Pitching Video &amp; Proof</h2>
              <p className="text-muted" style={{ margin: '0.25rem 0 0', fontSize: '0.86rem' }}>
                Our AI PitchVideoEvaluationAgent analyzes both speech and visuals for working product demos &amp; claim consistency, then streams privately only to your chosen NBFC.
              </p>
            </div>
            <span className="badge badge-approved">🎥 AI Video + Demo Audit</span>
          </div>

          {/* Dedicated Pitching Video Upload Dropzone Card */}
          <div className="doc-upload-card" style={{ marginBottom: '1.25rem' }}>
            <div className="doc-card-header">
              <div className="doc-type-icon">🎥</div>
              <div>
                <h3 className="doc-title" style={{ margin: 0 }}>Student Pitching Video (.mp4, .webm, .mov)</h3>
                <p className="doc-specs" style={{ margin: '0.15rem 0 0' }}>
                  Recommended: 1–3 minutes showing yourself + a quick working product demo (Max 45 MB)
                </p>
              </div>
            </div>

            <input
              id="pitch_video"
              ref={videoInputRef}
              type="file"
              style={{ display: 'none' }}
              accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
              onChange={(e) => handleFileSelect('pitch_video', e.target.files?.[0])}
            />

            {files.pitch_video ? (
              <div className="file-preview-box">
                <div className="file-preview-info">
                  <div className="file-icon-badge">🎬</div>
                  <div className="file-info-text">
                    <span className="file-name">{files.pitch_video.name}</span>
                    <span className="file-size">
                      {formatFileSize(files.pitch_video.size)}
                      {videoDurationSec !== null ? ` • ${Math.floor(videoDurationSec / 60)}m ${Math.round(videoDurationSec % 60)}s` : ''}
                      {' • Ready for private AI & NBFC evaluation'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => videoInputRef.current?.click()}
                    style={{ padding: '0.35rem 0.75rem', fontSize: '0.78rem', borderRadius: '6px', cursor: 'pointer' }}
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => removeFile('pitch_video')}
                    style={{ padding: '0.35rem 0.75rem', fontSize: '0.78rem', borderRadius: '6px', cursor: 'pointer', color: '#ef4444' }}
                  >
                    Remove
                  </button>
                </div>
                {videoPreviewUrl && (
                  <video
                    src={videoPreviewUrl}
                    controls
                    onLoadedMetadata={(e) => {
                      const dur = e.currentTarget?.duration;
                      if (Number.isFinite(dur)) setVideoDurationSec(dur);
                    }}
                    style={{ width: '100%', maxHeight: '300px', borderRadius: '8px', background: '#000' }}
                  />
                )}
                {videoDurationSec !== null && videoDurationSec > 180 && (
                  <div className="alert" style={{ background: 'rgba(245, 158, 11, 0.12)', border: '1px solid #f59e0b', fontSize: '0.82rem', padding: '0.5rem 0.75rem' }}>
                    Note: Video is {Math.round(videoDurationSec)}s long. Keeping pitches under 3 minutes improves AI &amp; NBFC review speed.
                  </div>
                )}
              </div>
            ) : (
              <div
                role="button"
                tabIndex={0}
                className="upload-dropzone"
                style={{
                  background: 'rgba(99, 102, 241, 0.06)',
                  borderColor: '#6366f1',
                  padding: '1.75rem 1rem'
                }}
                onClick={() => videoInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') videoInputRef.current?.click();
                }}
              >
                <div className="dropzone-icon">📤</div>
                <div className="dropzone-text">Click to Upload Pitching Video (.mp4 / .webm / .mov)</div>
                <div className="dropzone-hint">Private encrypted access — streamed strictly to you and {selectedCompany?.name || 'selected NBFC'}</div>
              </div>
            )}

            <div className="form-group" style={{ marginTop: '0.25rem' }}>
              <label htmlFor="pitch_video_url">Or Paste Unlisted Pitch / Product Demo Link (YouTube Unlisted / Loom / Drive)</label>
              <input
                id="pitch_video_url"
                name="pitch_video_url"
                type="url"
                placeholder="https://youtu.be/... or https://www.loom.com/share/..."
                value={form.pitch_video_url}
                onChange={handleFieldChange}
              />
            </div>

            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', background: 'var(--bg-card)', padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              <div>🌐 <strong>Multilingual Pitch Support:</strong> Speak naturally in <strong>English, Hindi, Marathi, Tamil, Telugu, Bengali, Gujarati, Kannada, Malayalam, Punjabi, or Hinglish</strong> — our AI automatically detects your language and sends a clean <strong>English-translated report</strong> to the NBFC.</div>
              <div>☁️ <strong>500+ Student Scale Architecture:</strong> Direct-to-cloud S3 / Cloudflare R2 presigned uploads, bounded AI concurrency queues, and automatic 30-day binary cleanup.</div>
            </div>
          </div>

          {/* Supporting Private Documents Row */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1rem' }}>
            <div className="doc-upload-card">
              <div className="doc-card-header">
                <div className="doc-type-icon">📄</div>
                <div>
                  <h4 className="doc-title" style={{ margin: 0 }}>Pitch Deck PDF</h4>
                  <p className="doc-specs" style={{ margin: 0 }}>Optional • PDF/Image</p>
                </div>
              </div>
              <input ref={deckInputRef} type="file" style={{ display: 'none' }} accept=".pdf,image/*" onChange={(e) => handleFileSelect('pitch_deck', e.target.files?.[0])} />
              <button type="button" className="btn-secondary" onClick={() => deckInputRef.current?.click()} style={{ width: '100%', padding: '0.55rem', borderRadius: '8px', cursor: 'pointer', fontWeight: 600 }}>
                {files.pitch_deck ? `✓ ${files.pitch_deck.name}` : '+ Choose Pitch Deck'}
              </button>
            </div>

            <div className="doc-upload-card">
              <div className="doc-card-header">
                <div className="doc-type-icon">📈</div>
                <div>
                  <h4 className="doc-title" style={{ margin: 0 }}>Traction / Revenue Proof</h4>
                  <p className="doc-specs" style={{ margin: 0 }}>Optional • Screenshots/Statements</p>
                </div>
              </div>
              <input ref={tractionInputRef} type="file" style={{ display: 'none' }} accept=".pdf,image/*" onChange={(e) => handleFileSelect('traction_proof', e.target.files?.[0])} />
              <button type="button" className="btn-secondary" onClick={() => tractionInputRef.current?.click()} style={{ width: '100%', padding: '0.55rem', borderRadius: '8px', cursor: 'pointer', fontWeight: 600 }}>
                {files.traction_proof ? `✓ ${files.traction_proof.name}` : '+ Choose Traction Proof'}
              </button>
            </div>

            <div className="doc-upload-card">
              <div className="doc-card-header">
                <div className="doc-type-icon">🪪</div>
                <div>
                  <h4 className="doc-title" style={{ margin: 0 }}>Student / College ID</h4>
                  <p className="doc-specs" style={{ margin: 0 }}>Optional • PDF/Image</p>
                </div>
              </div>
              <input ref={studentIdInputRef} type="file" style={{ display: 'none' }} accept=".pdf,image/*" onChange={(e) => handleFileSelect('student_id_card', e.target.files?.[0])} />
              <button type="button" className="btn-secondary" onClick={() => studentIdInputRef.current?.click()} style={{ width: '100%', padding: '0.55rem', borderRadius: '8px', cursor: 'pointer', fontWeight: 600 }}>
                {files.student_id_card ? `✓ ${files.student_id_card.name}` : '+ Choose Student ID'}
              </button>
            </div>
          </div>
        </div>

        {/* SUBMIT BAR */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '1rem', paddingBottom: '2rem' }}>
          {uploadProgress !== null && (
            <span className="text-muted" style={{ fontSize: '0.88rem', fontWeight: 600 }}>
              Uploading video to private cloud bucket: {uploadProgress}%
            </span>
          )}
          <button type="submit" className="new-app-btn" disabled={submitting} style={{ padding: '0.9rem 1.8rem', fontSize: '1rem' }}>
            {submitting ? (uploadProgress !== null ? `Uploading Pitch Video (${uploadProgress}%)...` : 'Running 5 AI Evaluation Agents & Pitch Audit...') : 'Submit & Verify Idea + Video Privately →'}
          </button>
        </div>
      </form>
    </div>
  );
}
