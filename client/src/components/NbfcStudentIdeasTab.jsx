import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchNbfcStudentIdeas } from '../api/studentIdeaApi';

export default function NbfcStudentIdeasTab() {
  const navigate = useNavigate();
  const [ideas, setIdeas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const loadNbfcIdeas = async () => {
    setLoading(true);
    setError('');
    try {
      const list = await fetchNbfcStudentIdeas(statusFilter);
      setIdeas(list);
    } catch (err) {
      setError(err.message || 'Failed to load student venture ideas.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadNbfcIdeas();
  }, [statusFilter]);

  return (
    <div className="dashboard-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h2 className="card-title" style={{ margin: 0 }}>🎓 Private Student Venture Ideas</h2>
          <p className="text-muted" style={{ margin: '0.25rem 0 0', fontSize: '0.86rem' }}>
            AI-verified student pitches addressed exclusively to your NBFC. Confidential &amp; hidden from all external users and Super Admins.
          </p>
        </div>
        <div className="filter-group">
          {['ALL', 'sent_to_nbfc', 'approved', 'declined'].map((st) => (
            <button
              key={st}
              type="button"
              className={`filter-btn ${statusFilter === st ? 'active' : ''}`}
              onClick={() => setStatusFilter(st)}
            >
              {st === 'ALL' ? 'All' : st === 'sent_to_nbfc' ? 'Needs Review' : st === 'approved' ? 'Approved' : 'Declined'}
            </button>
          ))}
          <button type="button" className="filter-btn" onClick={loadNbfcIdeas} disabled={loading}>
            {loading ? 'Refreshing...' : '↻ Refresh'}
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <div className="loading-spinner-container">
          <div className="spinner"></div>
          <p>Loading AI-verified student ideas...</p>
        </div>
      ) : ideas.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">🎓</div>
          <h3>No Student Ideas in Queue</h3>
          <p>Share your Student Innovation gateway <code>/student-funding/&lt;your-slug&gt;</code> with student builders.</p>
        </div>
      ) : (
        <div className="table-responsive">
          <table className="app-table">
            <thead>
              <tr>
                <th>Idea ID</th>
                <th>Startup Title &amp; Student</th>
                <th>Market Working</th>
                <th>Uniqueness</th>
                <th>Revenue Viability</th>
                <th>Pitch Video</th>
                <th>Overall AI</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {ideas.map((idea) => (
                <tr key={idea.id} onClick={() => navigate(`/student-ideas/${idea.id}`)} style={{ cursor: 'pointer' }}>
                  <td><span className="app-id">{idea.id}</span></td>
                  <td>
                    <div className="font-semibold">{idea.idea_title}</div>
                    <div className="text-muted" style={{ fontSize: '0.78rem' }}>
                      {idea.student_name} • {idea.college_name || 'Student'} • ₹{idea.requested_amount.toLocaleString('en-IN')}
                    </div>
                  </td>
                  <td>
                    <strong>{idea.live_market_result?.liveScore ?? 0}/100</strong>
                    <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                      {idea.live_market_result?.isWorkingInMarket ? '✓ Working' : 'Early'}
                    </div>
                  </td>
                  <td><strong>{idea.uniqueness_result?.uniquenessScore ?? 0}/100</strong></td>
                  <td><strong>{idea.revenue_result?.revenueViabilityScore ?? 0}/100</strong></td>
                  <td>
                    {idea.has_video_file || idea.pitch_video_url ? (
                      <div>
                        <span className="badge badge-approved">🎥 {idea.video_eval_result?.videoViabilityScore ?? 0}/100</span>
                        {idea.video_eval_result?.detectedLanguage && (
                          <div className="text-muted" style={{ fontSize: '0.72rem', marginTop: '0.2rem' }}>
                            🌐 {idea.video_eval_result.detectedLanguage}{idea.video_eval_result.translatedToEnglish ? ' → EN' : ''}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-muted">None</span>
                    )}
                  </td>
                  <td><strong>{idea.overall_ai_score}/100</strong></td>
                  <td>
                    <span className={`badge ${idea.status === 'approved' ? 'badge-approved' : idea.status === 'declined' ? 'badge-rejected' : 'badge-review'}`}>
                      {idea.status === 'approved' ? 'Approved' : idea.status === 'declined' ? 'Declined' : 'Review Needed'}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="inspect-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/student-ideas/${idea.id}`);
                      }}
                    >
                      Review Pitch →
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
