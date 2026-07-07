import { lazy, Suspense } from 'react';
import { Navigate, Route, BrowserRouter as Router, Routes } from 'react-router-dom';
import { useAuth } from './context/useAuth.js';
import AppLayout from './layouts/AppLayout.jsx';
import AuthPage from './pages/AuthPage.jsx';
import LoadingScreen from './components/LoadingScreen.jsx';
import SkeletonPage from './components/SkeletonPage.jsx';
import { hasAccess } from './utils/accessPolicy.js';

const LandingPage          = lazy(() => import('./pages/LandingPage.jsx'));
const DashboardPage        = lazy(() => import('./pages/DashboardPage.jsx'));
const PublicDashboardPage  = lazy(() => import('./pages/PublicDashboardPage.jsx'));
const IISMonitoringPage    = lazy(() => import('./pages/TableManagerPage.jsx'));
const IISAccountsPage      = lazy(() => import('./pages/IISAccountsPage.jsx'));
const IISTransactionsPage  = lazy(() => import('./pages/IISTransactionsPage.jsx'));
const IISGlitchesPage      = lazy(() => import('./pages/IISGlitchesPage.jsx'));
const SettingsPage         = lazy(() => import('./pages/SettingsPage.jsx'));
const DeveloperManagerPage = lazy(() => import('./pages/DeveloperManagerPage.jsx'));

const ProtectedRoute = ({ children }) => {
  const { isAuthenticated, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  return isAuthenticated ? children : <Navigate to="/login" replace />;
};

const GuestRoute = ({ children }) => {
  const { isAuthenticated, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  return isAuthenticated ? <Navigate to="/dashboard" replace /> : children;
};

const AdminRoute = ({ children }) => {
  const { user } = useAuth();
  return user?.role === 'admin' ? children : <Navigate to="/dashboard" replace />;
};

const AccessRoute = ({ feature, children }) => {
  const { user } = useAuth();
  return hasAccess(user, feature) ? children : <Navigate to="/dashboard" replace />;
};

const routerBasename = import.meta.env.BASE_URL.replace(/\/$/, '') || '/';

export default function App() {
  return (
    <Router basename={routerBasename}>
      <Routes>
        {/* Public corporate landing page. The whole app is served under the
            /iis-transaction-monitoring-system base path (router basename), so
            every route below — landing and all admin pages — resolves beneath
            it automatically. Paths here are relative to that basename. */}
        <Route
          path="/"
          element={<Suspense fallback={<LoadingScreen />}><LandingPage /></Suspense>}
        />
        {/* Landing CTA — Admin Login (reuses the existing auth flow) */}
        <Route
          path="/admin"
          element={<GuestRoute><AuthPage mode="login" /></GuestRoute>}
        />
        {/* Landing CTA — Public read-only dashboard */}
        <Route
          path="/public-dashboard"
          element={<Suspense fallback={<SkeletonPage />}><PublicDashboardPage /></Suspense>}
        />

        {/* Guest routes */}
        <Route path="/login" element={<GuestRoute><AuthPage mode="login" /></GuestRoute>} />
        <Route path="/signup" element={<GuestRoute><AuthPage mode="signup" /></GuestRoute>} />
        <Route path="/forgot-password" element={<GuestRoute><AuthPage mode="forgot" /></GuestRoute>} />
        <Route path="/reset-password" element={<GuestRoute><AuthPage mode="reset" /></GuestRoute>} />

        {/* Public read-only dashboard */}
        <Route path="/dashboard-public" element={<Suspense fallback={<SkeletonPage />}><PublicDashboardPage /></Suspense>} />

        {/* Protected layout — all app pages share the sidebar/header.
            Pathless route: children keep resolving to /dashboard, /iis-monitoring,
            etc., while the exact "/" path is handled by the public landing
            redirect above. */}
        <Route
          element={
            <ProtectedRoute>
              <AppLayout />
            </ProtectedRoute>
          }
        >
          <Route path="dashboard" element={<AccessRoute feature="page_dashboard"><Suspense fallback={<SkeletonPage />}><DashboardPage /></Suspense></AccessRoute>} />
          <Route path="iis-monitoring" element={<AccessRoute feature="page_table_manager"><Suspense fallback={<SkeletonPage />}><IISMonitoringPage /></Suspense></AccessRoute>} />
          <Route path="table-manager" element={<Navigate to="/iis-monitoring" replace />} />
          <Route path="iis-accounts" element={<AccessRoute feature="page_iis_accounts"><Suspense fallback={<SkeletonPage />}><IISAccountsPage /></Suspense></AccessRoute>} />
          <Route path="iis-transactions" element={<AccessRoute feature="page_iis_transactions"><Suspense fallback={<SkeletonPage />}><IISTransactionsPage /></Suspense></AccessRoute>} />
          <Route path="iis-glitches" element={<AccessRoute feature="page_iis_transactions"><Suspense fallback={<SkeletonPage />}><IISGlitchesPage /></Suspense></AccessRoute>} />
          <Route path="settings" element={<AccessRoute feature="page_settings"><Suspense fallback={<SkeletonPage />}><SettingsPage /></Suspense></AccessRoute>} />
          <Route
            path="developer"
            element={
              <AccessRoute feature="page_developer"><Suspense fallback={<SkeletonPage />}><DeveloperManagerPage /></Suspense></AccessRoute>
            }
          />
        </Route>

        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </Router>
  );
}

