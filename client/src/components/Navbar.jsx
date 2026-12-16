import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';

/**
 * Premium Navbar Component
 * Navigation bar with glassmorphism backdrop, active state indicators, profile chip, theme toggle, and logout control.
 */
export default function Navbar() {
  const { user, isAuthenticated, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();

  const [isScrolled, setIsScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const handleScroll = () => {
      if (window.scrollY > 20) {
        setIsScrolled(true);
      } else {
        setIsScrolled(false);
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  // Route matching for active link indicators
  const isHomeActive = location.pathname === '/';
  const isApplyActive = location.pathname === '/apply';
  const isStudentFundingActive = location.pathname.startsWith('/student-funding') || location.pathname.startsWith('/student-ideas');
  const isSuperAdminActive = location.pathname.startsWith('/super-admin');
  const isAnalyticsActive = location.pathname === '/dashboard' && location.search.includes('tab=analytics');
  const isQueueActive = location.pathname === '/dashboard' && !location.search.includes('tab=analytics');

  // Compute initials for user profile chip
  const userInitials = (() => {
    if (!user?.name) return 'U';
    if (user.role === 'super_admin') return 'SA';
    const parts = user.name.trim().split(/\s+/);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return parts[0].slice(0, 2).toUpperCase();
  })();

  const formatRole = (role) => {
    if (role === 'super_admin') return 'Super Admin';
    if (role === 'admin') return 'Admin';
    if (role === 'underwriter') return 'Underwriter';
    if (role === 'student') return 'Student Innovator';
    if (role === 'merchant') return 'Merchant';
    return role || 'User';
  };

  return (
    <nav className={`navbar ${isScrolled ? 'navbar-scrolled' : ''}`}>
      <div className="navbar-container">
        {/* Brand Logo & Engine Tag */}
        <div className="navbar-brand">
          <Link to="/" className="brand-logo">
            <img src="/logo.png" alt="Verdika Logo" className="brand-logo-img" />
            <span className="brand-name">Verdika</span>
            <span className="brand-tag">Risk Engine</span>
          </Link>
        </div>

        {/* Central Navigation Links with Active Indicator */}
        <div className="navbar-links">
          <Link
            to="/"
            className={`nav-link ${isHomeActive ? 'active' : ''}`}
          >
            <span>Home</span>
            {isHomeActive && <span className="nav-active-dot"></span>}
          </Link>

          <Link
            to="/apply"
            className={`nav-link ${isApplyActive ? 'active' : ''}`}
          >
            <span>Find a Lender</span>
            {isApplyActive && <span className="nav-active-dot"></span>}
          </Link>

          {(!isAuthenticated || user?.role !== 'super_admin') && (
            <Link
              to="/student-funding"
              className={`nav-link ${isStudentFundingActive ? 'active' : ''}`}
            >
              <span>Student Ideas</span>
              {isStudentFundingActive && <span className="nav-active-dot"></span>}
            </Link>
          )}

          {isAuthenticated && user?.role === 'super_admin' && (
            <Link
              to="/super-admin/dashboard"
              className={`nav-link ${isSuperAdminActive ? 'active' : ''}`}
            >
              <span>Platform Console</span>
              {isSuperAdminActive && <span className="nav-active-dot"></span>}
            </Link>
          )}

          {isAuthenticated && user?.role !== 'super_admin' && (
            <>
              <Link
                to="/dashboard"
                className={`nav-link ${isQueueActive ? 'active' : ''}`}
              >
                <span>Queue</span>
                {isQueueActive && <span className="nav-active-dot"></span>}
              </Link>
              <Link
                to="/dashboard?tab=analytics"
                className={`nav-link ${isAnalyticsActive ? 'active' : ''}`}
              >
                <span>Analytics</span>
                {isAnalyticsActive && <span className="nav-active-dot"></span>}
              </Link>
            </>
          )}
        </div>

        {/* Right Authentication & Settings Cluster */}
        <div className="navbar-auth">
          {isAuthenticated ? (
            /* User Profile Chip */
            <div className="user-profile-chip">
              <div className="user-avatar-badge">
                {userInitials}
              </div>
              <div className="user-info">
                <span className="user-name">{user?.name || user?.email}</span>
                <span className="user-role" style={{ color: user?.role === 'super_admin' ? 'var(--accent-cyan)' : undefined, fontWeight: user?.role === 'super_admin' ? 700 : undefined }}>
                  {formatRole(user?.role)}
                </span>
              </div>
              <button
                onClick={handleLogout}
                className="logout-btn"
                title="Sign Out"
              >
                Sign Out
              </button>
            </div>
          ) : (
            <div className="auth-actions">
              <Link to="/login" className="login-link">Sign In</Link>
              <Link to="/signup" className="signup-btn">Get Started</Link>
            </div>
          )}

          {/* Mobile Hamburger Menu Button */}
          <button
            type="button"
            className="mobile-menu-toggle"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            {mobileMenuOpen ? '✕' : '☰'}
          </button>
        </div>
      </div>

      {/* Responsive Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="mobile-nav-drawer">
          <div className="mobile-nav-links">
            <Link to="/" className={`mobile-nav-link ${isHomeActive ? 'active' : ''}`}>
              Home
            </Link>
            <Link to="/apply" className={`mobile-nav-link ${isApplyActive ? 'active' : ''}`}>
              Find a Lender
            </Link>
            {(!isAuthenticated || user?.role !== 'super_admin') && (
              <Link to="/student-funding" className={`mobile-nav-link ${isStudentFundingActive ? 'active' : ''}`}>
                🎓 Student Ideas
              </Link>
            )}
            {isAuthenticated && user?.role === 'super_admin' && (
              <Link to="/super-admin/dashboard" className={`mobile-nav-link ${isSuperAdminActive ? 'active' : ''}`}>
                Platform Console
              </Link>
            )}
            {isAuthenticated && user?.role !== 'super_admin' && (
              <>
                <Link to="/dashboard" className={`mobile-nav-link ${isQueueActive ? 'active' : ''}`}>
                  Queue / Dashboard
                </Link>
                <Link to="/dashboard?tab=analytics" className={`mobile-nav-link ${isAnalyticsActive ? 'active' : ''}`}>
                  Analytics
                </Link>
              </>
            )}
          </div>

          <div className="mobile-nav-footer">
            {isAuthenticated ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', width: '100%' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{user?.name || user?.email}</div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--accent-cyan)' }}>{formatRole(user?.role)}</div>
                </div>
                <button type="button" onClick={handleLogout} className="logout-btn">
                  Sign Out
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: '0.65rem', width: '100%' }}>
                <Link to="/login" className="btn-secondary" style={{ flex: 1, textAlign: 'center', padding: '0.6rem', borderRadius: '10px', textDecoration: 'none' }}>
                  Sign In
                </Link>
                <Link to="/signup" className="new-app-btn" style={{ flex: 1, justifyContent: 'center', padding: '0.6rem', borderRadius: '10px' }}>
                  Get Started
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </nav>
  );
}
