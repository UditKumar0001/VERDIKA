import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { fetchMyStudentIdeas, getPrivateStudentFeedbackPdfUrl } from '../api/studentIdeaApi';

export default function StudentDashboard({ user }) {
  const [ideas, setIdeas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('ALL');

  const loadIdeas = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchMyStudentIdeas(filter);
      setIdeas(data);
    } catch (err) {
      setError(err.message || 'Failed to load your student idea applications.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadIdeas();
  }, [filter]);

  const total = ideas.length;
  const sentToNbfc = ideas.filter((i) => i.status === 'sent_to_nbfc' || i.status === 'under_nbfc_review').length;
  const approved = ideas.filter((i) => i.status === 'approved' || i.nbfc_decision === 'approved').length;
  const declined = ideas.filter((i) => i.status === 'declined' || i.status === 'ai_rejected' || i.nbfc_decision === 'declined').length;

  const renderBadge = (idea) => {
    if (idea.status === 'approved' || idea.nbfc_decision === 'approved') {
      return <span className="badge badge-approved">Approved</span>;
    }
    if (idea.status === 'declined' || idea.nbfc_decision === 'declined') {
      return <span className="badge badge-rejected">Declined by NBFC</span>;
    }
    if (idea.status === 'ai_rejected') {
      return <span className="badge badge-rejected">AI Needs Proof</span>;
    }
    return <span className="badge badge-review">Sent to NBFC</span>;
  };

  return (
    <div className="dashboard-container">
      <div className="dashboard-header">
        <div>
          <div className="merchant-welcome-tag">🎓 Student Innovation Portal</div>
          <h1 className="dashboard-title">Welcome, {user?.name || 'Student Innovator'}</h1>
          <p className="dashboard-subtitle">
            Track your confidential startup funding pitches, AI market/video verification scores, and NBFC responses.
          </p>
        </div>
        <Link to="/student-funding" className="new-app-btn">
          + Pitch New Idea
        </Link>
      </div>

      <div className="stats-row">
        <div className="stat-card">
          <div className="stat-label">Total Ideas Pitched</div>
          <div className="stat-value">{total}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">In NBFC Review</div>
          <div className="stat-value text-amber">{sentToNbfc}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Approved</div>
          <div className="stat-value text-emerald">{approved}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Declined / Feedback</div>
          <div className="stat-value text-rose">{declined}</div>
        </div>
      </div>

      <div className="dashboard-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
          <h2 className="card-title" style={{ margin: 0 }}>🔐 My Private Idea Submissions</h2>
          <div className="filter-group">
            {['ALL', 'sent_to_nbfc', 'approved', 'declined'].map((st) => (
              <button
                key={st}
                type="button"
                className={`filter-btn ${filter === st ? 'active' : ''}`}
                onClick={() => setFilter(st)}
              >
                {st === 'ALL' ? 'All' : st === 'sent_to_nbfc' ? 'In NBFC Review' : st === 'approved' ? 'Approved' : 'Declined'}
              </button>
            ))}
            <button type="button" className="filter-btn" onClick={loadIdeas} disabled={loading}>
              {loading ? 'Refreshing...' : '↻ Refresh'}
            </button>
          </div>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        {loading ? (
          <div className="loading-spinner-container">
            <div className="spinner"></div>
            <p>Loading private idea history...</p>
          </div>
        ) : ideas.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">💡</div>
            <h3>No Idea Pitches Yet</h3>
            <p>Pitch your working startup or creative concept privately to an NBFC for funding.</p>
            <Link to="/student-funding" className="new-app-btn" style={{ display: 'inline-flex', marginTop: '1rem' }}>
              Pitch First Idea
            </Link>
          </div>
        ) : (
          <div className="table-responsive">
            <table className="app-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Idea Title</th>
                  <th>Target NBFC</th>
                  <th>Ask (₹)</th>
                  <th>AI Score</th>
                  <th>Market Check</th>
                  <th>Status</th>
                  <th>Clarified Reason</th>
                  <th>Report</th>
                </tr>
              </thead>
              <tbody>
                {ideas.map((idea) => (
                  <tr key={idea.id}>
                    <td><span className="app-id">{idea.id}</span></td>
                    <td className="font-semibold">{idea.idea_title}</td>
                    <td>{idea.company_name || idea.company_id}</td>
                    <td>₹{idea.requested_amount.toLocaleString('en-IN')}</td>
                    <td><strong>{idea.overall_ai_score}/100</strong></td>
                    <td>
                      {idea.live_market_result?.isWorkingInMarket ? (
                        <span className="clean-indicator">✓ Working</span>
                      ) : (
                        <span className="text-muted">Pre-launch</span>
                      )}
                    </td>
                    <td>{renderBadge(idea)}</td>
                    <td style={{ whiteSpace: 'normal', maxWidth: '280px', lineHeight: 1.4 }}>
                      {idea.nbfc_notes || idea.ai_summary || 'Evaluation completed.'}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <Link to={`/student-ideas/${idea.id}`} className="inspect-btn" style={{ textDecoration: 'none', display: 'inline-block' }}>
                          View →
                        </Link>
                        <a
                          href={getPrivateStudentFeedbackPdfUrl(idea.id)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inspect-btn"
                          style={{ textDecoration: 'none', display: 'inline-block' }}
                          title="Download AI Feedback PDF"
                        >
                          📄 PDF
                        </a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
