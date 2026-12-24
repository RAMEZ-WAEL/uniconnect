import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { humanize } from '../lib/format';
import { ErrorBoundary } from './ErrorBoundary';
import { Notice } from './ui';

const NAV: { to: string; label: string; permission: string; section: string }[] = [
  { to: '/', label: 'Dashboard', permission: 'dashboard:read', section: 'Overview' },
  {
    to: '/integrations',
    label: 'Integrations',
    permission: 'integrations:read',
    section: 'Integration',
  },
  { to: '/runs', label: 'Sync history', permission: 'syncs:read', section: 'Integration' },
  { to: '/failures', label: 'Failures', permission: 'failures:read', section: 'Integration' },
  { to: '/students', label: 'Students', permission: 'records:read', section: 'Records' },
  { to: '/staff', label: 'Staff directory', permission: 'records:read', section: 'Records' },
  { to: '/users', label: 'Users & roles', permission: 'users:manage', section: 'Administration' },
  { to: '/audit', label: 'Audit log', permission: 'audit:read', section: 'Administration' },
  { to: '/system', label: 'System status', permission: 'system:read', section: 'Administration' },
];

export function Layout() {
  const { user, can, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  // A link opens the next page at its top. Going back leaves the position to the browser.
  useEffect(() => {
    if (navigationType === 'PUSH') window.scrollTo(0, 0);
  }, [pathname, navigationType]);
  const items = NAV.filter((n) => can(n.permission));
  const sections = [...new Set(items.map((i) => i.section))];

  async function onLogout() {
    setLoggingOut(true);
    setLogoutError(null);
    try {
      await logout();
      navigate('/login', { replace: true });
    } catch (error) {
      setLogoutError(`You are still signed in. ${errorMessage(error)}`);
      setLoggingOut(false);
    }
  }

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <span>
            UniConnect
            <small>Systems Integration Hub</small>
          </span>
        </div>
        <button
          type="button"
          className="menu-toggle"
          aria-expanded={menuOpen}
          aria-controls="primary-nav"
          onClick={() => setMenuOpen((o) => !o)}
        >
          Menu
        </button>
        <nav id="primary-nav" aria-label="Primary">
          {sections.map((section) => (
            <div key={section} className="nav-section">
              <span className="nav-heading">{section}</span>
              {items
                .filter((i) => i.section === section)
                .map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setMenuOpen(false)}
                  >
                    {item.label}
                  </NavLink>
                ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-user">
          <span className="user-name">{user?.displayName}</span>
          <span className="user-meta">
            {user?.email} · <span className="role-tag">{humanize(user?.role ?? '')}</span>
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-block"
            onClick={onLogout}
            disabled={loggingOut}
          >
            {loggingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </aside>
      <main id="main" className="content" tabIndex={-1}>
        {logoutError ? (
          <Notice tone="bad" onClose={() => setLogoutError(null)}>
            {logoutError}
          </Notice>
        ) : null}
        <ErrorBoundary key={pathname}>
          <Outlet />
        </ErrorBoundary>
      </main>
    </div>
  );
}
