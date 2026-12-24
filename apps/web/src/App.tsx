import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { useAuth } from './auth/AuthContext';
import { Layout } from './components/Layout';
import { ErrorState, Loading, PageHeader } from './components/ui';
import { AuditPage } from './pages/AuditPage';
import { DashboardPage } from './pages/DashboardPage';
import { FailuresPage } from './pages/FailuresPage';
import { IntegrationDetailPage } from './pages/IntegrationDetailPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { LoginPage } from './pages/LoginPage';
import { RunDetailPage } from './pages/RunDetailPage';
import { RunsPage } from './pages/RunsPage';
import { StaffPage } from './pages/StaffPage';
import { StudentsPage } from './pages/StudentsPage';
import { SystemPage } from './pages/SystemPage';
import { UsersPage } from './pages/UsersPage';

function RequireAuth() {
  const { user, loading, error, retry } = useAuth();
  const location = useLocation();
  if (loading) return <Loading label="Checking your session…" />;
  // Not being able to ask is different from being signed out: stay on the page and offer a retry.
  if (error) return <ErrorState error={error} onRetry={retry} />;
  if (!user)
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

/** Client-side guard for navigation only; the API enforces the same permission on every request. */
function RequirePermission({ permission }: { permission: string }) {
  const { can } = useAuth();
  if (!can(permission)) {
    return (
      <PageHeader
        title="You do not have access to this page"
        description={`Your role does not include the “${permission}” permission. Ask an administrator if you need it.`}
      />
    );
  }
  return <Outlet />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route element={<Layout />}>
          <Route element={<RequirePermission permission="dashboard:read" />}>
            <Route index element={<DashboardPage />} />
          </Route>
          <Route element={<RequirePermission permission="integrations:read" />}>
            <Route path="integrations" element={<IntegrationsPage />} />
            <Route path="integrations/:key" element={<IntegrationDetailPage />} />
          </Route>
          <Route element={<RequirePermission permission="syncs:read" />}>
            <Route path="runs" element={<RunsPage />} />
            <Route path="runs/:id" element={<RunDetailPage />} />
          </Route>
          <Route element={<RequirePermission permission="failures:read" />}>
            <Route path="failures" element={<FailuresPage />} />
          </Route>
          <Route element={<RequirePermission permission="records:read" />}>
            <Route path="students" element={<StudentsPage />} />
            <Route path="staff" element={<StaffPage />} />
          </Route>
          <Route element={<RequirePermission permission="users:manage" />}>
            <Route path="users" element={<UsersPage />} />
          </Route>
          <Route element={<RequirePermission permission="audit:read" />}>
            <Route path="audit" element={<AuditPage />} />
          </Route>
          <Route element={<RequirePermission permission="system:read" />}>
            <Route path="system" element={<SystemPage />} />
          </Route>
          <Route
            path="*"
            element={
              <PageHeader
                title="Page not found"
                description="Check the address or use the navigation."
              />
            }
          />
        </Route>
      </Route>
    </Routes>
  );
}
