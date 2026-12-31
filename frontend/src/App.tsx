import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { LanguageProvider } from './context/LanguageContext';
import { Layout } from './components/Layout';
import { ProtectedRoute } from './components/ProtectedRoute';

const HomePage = lazy(() => import('./pages/HomePage').then((m) => ({ default: m.HomePage })));
const AboutPage = lazy(() => import('./pages/AboutPage').then((m) => ({ default: m.AboutPage })));
const FleetPage = lazy(() => import('./pages/FleetPage').then((m) => ({ default: m.FleetPage })));
const ServicesPage = lazy(() => import('./pages/ServicesPage').then((m) => ({ default: m.ServicesPage })));
const SafetyPage = lazy(() => import('./pages/SafetyPage').then((m) => ({ default: m.SafetyPage })));
const ContactPage = lazy(() => import('./pages/ContactPage').then((m) => ({ default: m.ContactPage })));
const AuthPage = lazy(() => import('./pages/AuthPage').then((m) => ({ default: m.AuthPage })));
const ForgotPasswordPage = lazy(() =>
  import('./pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage }))
);
const ResetPasswordPage = lazy(() =>
  import('./pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage }))
);
const VerifyEmailPage = lazy(() =>
  import('./pages/VerifyEmailPage').then((m) => ({ default: m.VerifyEmailPage }))
);
const TwoFactorChallengePage = lazy(() =>
  import('./pages/TwoFactorChallengePage').then((m) => ({ default: m.TwoFactorChallengePage }))
);
const RecoveryCodePage = lazy(() =>
  import('./pages/RecoveryCodePage').then((m) => ({ default: m.RecoveryCodePage }))
);
const TwoFactorSetupPage = lazy(() =>
  import('./pages/TwoFactorSetupPage').then((m) => ({ default: m.TwoFactorSetupPage }))
);
const AccountSecurityPage = lazy(() =>
  import('./pages/AccountSecurityPage').then((m) => ({ default: m.AccountSecurityPage }))
);
const AdminInviteAcceptPage = lazy(() =>
  import('./pages/AdminInviteAcceptPage').then((m) => ({ default: m.AdminInviteAcceptPage }))
);
const BookRidePage = lazy(() => import('./pages/BookRidePage').then((m) => ({ default: m.BookRidePage })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const RidesPage = lazy(() => import('./pages/RidesPage').then((m) => ({ default: m.RidesPage })));
const HistoryPage = lazy(() => import('./pages/HistoryPage').then((m) => ({ default: m.HistoryPage })));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })));
const WalletPage = lazy(() => import('./pages/WalletPage').then((m) => ({ default: m.WalletPage })));
const DriverDashboardPage = lazy(() =>
  import('./pages/DriverDashboardPage').then((m) => ({ default: m.DriverDashboardPage }))
);
const AdminDashboardPage = lazy(() =>
  import('./pages/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage }))
);

const PageLoader: React.FC = () => (
  <div className="min-h-[55vh] flex items-center justify-center">
    <div className="text-center space-y-3">
      <div className="w-8 h-8 border-2 border-yellow-500 border-t-transparent rounded-full animate-spin mx-auto" />
      <p className="text-xs font-medium text-slate-500">Loading Rider X module...</p>
    </div>
  </div>
);

export const App: React.FC = () => {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <AuthProvider>
        <BrowserRouter>
          <Layout>
            <Suspense fallback={<PageLoader />}>
              <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/about" element={<AboutPage />} />
                <Route path="/fleet" element={<FleetPage />} />
                <Route path="/services" element={<ServicesPage />} />
                <Route path="/safety" element={<SafetyPage />} />
                <Route path="/contact" element={<ContactPage />} />
                <Route path="/auth" element={<AuthPage />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/reset-password" element={<ResetPasswordPage />} />
                <Route path="/verify-email" element={<VerifyEmailPage />} />
                <Route path="/auth/2fa" element={<TwoFactorChallengePage />} />
                <Route path="/auth/recovery" element={<RecoveryCodePage />} />
                <Route path="/security/2fa" element={<TwoFactorSetupPage />} />
                <Route
                  path="/security"
                  element={
                    <ProtectedRoute allowedRoles={['passenger', 'driver', 'admin']}>
                      <AccountSecurityPage />
                    </ProtectedRoute>
                  }
                />
                <Route path="/admin-invite" element={<AdminInviteAcceptPage />} />

                <Route
                  path="/book"
                  element={
                    <ProtectedRoute allowedRoles={['passenger', 'admin']}>
                      <BookRidePage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/dashboard"
                  element={
                    <ProtectedRoute allowedRoles={['passenger', 'driver', 'admin']}>
                      <DashboardPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/rides"
                  element={
                    <ProtectedRoute allowedRoles={['passenger', 'driver', 'admin']}>
                      <RidesPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/history"
                  element={
                    <ProtectedRoute allowedRoles={['passenger', 'driver', 'admin']}>
                      <HistoryPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/analytics"
                  element={
                    <ProtectedRoute allowedRoles={['passenger', 'admin']}>
                      <AnalyticsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/wallet"
                  element={
                    <ProtectedRoute allowedRoles={['passenger', 'driver', 'admin']}>
                      <WalletPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/driver"
                  element={
                    <ProtectedRoute allowedRoles={['driver', 'admin']}>
                      <DriverDashboardPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/admin"
                  element={
                    <ProtectedRoute allowedRoles={['admin']}>
                      <AdminDashboardPage />
                    </ProtectedRoute>
                  }
                />

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </Layout>
        </BrowserRouter>
      </AuthProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
};

export default App;
