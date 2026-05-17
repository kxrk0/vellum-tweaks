import { lazy, Suspense } from 'react';
import { HashRouter, Routes, Route } from 'react-router-dom';
import { TooltipProvider } from './components/ui/Tooltip';
import { Toaster } from './components/ui/Toaster';
import { TitleBar } from './components/TitleBar';
import { AdminBanner } from './components/AdminBanner';
import { Sidebar } from './components/Sidebar';
import { ErrorBoundary } from './components/ErrorBoundary';
import { UpdateListener } from './components/UpdateListener';
import { UpdateAvailableModal } from './components/UpdateAvailableModal';
import { WhatsNew } from './components/WhatsNew';
import { AccountListener } from './components/account/AccountListener';
import { LoginFlowModal } from './components/account/LoginFlowModal';
import { AuthGate } from './components/onboarding/AuthGate';
import { BoostListener } from './components/games/BoostListener';
import { Dashboard } from './pages/Dashboard';

// Other pages are split off the main bundle since the dashboard is the
// landing screen. Each chunk is a few KB and loads on first navigation.
const NetworkPage = lazy(() => import('./pages/Network').then((m) => ({ default: m.NetworkPage })));
const GamingPage = lazy(() => import('./pages/Gaming').then((m) => ({ default: m.GamingPage })));
const SystemPage = lazy(() => import('./pages/System').then((m) => ({ default: m.SystemPage })));
const PrivacyPage = lazy(() => import('./pages/Privacy').then((m) => ({ default: m.PrivacyPage })));
const HardwarePage = lazy(() => import('./pages/Hardware').then((m) => ({ default: m.HardwarePage })));
const CleanupPage = lazy(() => import('./pages/Cleanup').then((m) => ({ default: m.CleanupPage })));
const ServicesPage = lazy(() => import('./pages/Services').then((m) => ({ default: m.ServicesPage })));
const StartupPage = lazy(() => import('./pages/Startup').then((m) => ({ default: m.StartupPage })));
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.SettingsPage })));
const ProfilesPage = lazy(() => import('./pages/Profiles').then((m) => ({ default: m.ProfilesPage })));
const HistoryPage = lazy(() => import('./pages/History').then((m) => ({ default: m.HistoryPage })));
const LatencyPage = lazy(() => import('./pages/Latency').then((m) => ({ default: m.LatencyPage })));

function PageFallback() {
  return (
    <div className="flex h-full items-center justify-center">
      <div className="vlm-pulse text-[12px] tracking-wide text-text-tertiary">
        Yükleniyor…
      </div>
    </div>
  );
}

export default function App() {
  return (
    <TooltipProvider delayDuration={150}>
      <HashRouter>
        <div className="flex h-full flex-col bg-bg-base">
          <TitleBar />
          <AuthGate>
            <AdminBanner />
            <div className="flex flex-1 overflow-hidden">
              <Sidebar />
              <main className="vlm-scroll-mask flex-1 overflow-auto">
                <ErrorBoundary label="page-route">
                  <Suspense fallback={<PageFallback />}>
                    <Routes>
                      <Route path="/" element={<Dashboard />} />
                      <Route path="/network" element={<NetworkPage />} />
                      <Route path="/gaming" element={<GamingPage />} />
                      <Route path="/hardware" element={<HardwarePage />} />
                      <Route path="/system" element={<SystemPage />} />
                      <Route path="/privacy" element={<PrivacyPage />} />
                      <Route path="/cleanup" element={<CleanupPage />} />
                      <Route path="/services" element={<ServicesPage />} />
                      <Route path="/startup" element={<StartupPage />} />
                      <Route path="/profiles" element={<ProfilesPage />} />
                      <Route path="/history" element={<HistoryPage />} />
                      <Route path="/latency" element={<LatencyPage />} />
                      <Route path="/settings" element={<SettingsPage />} />
                    </Routes>
                  </Suspense>
                </ErrorBoundary>
              </main>
            </div>
          </AuthGate>
        </div>
        <Toaster />
        <UpdateListener />
        <UpdateAvailableModal />
        <WhatsNew />
        <AccountListener />
        <LoginFlowModal />
        <BoostListener />
      </HashRouter>
    </TooltipProvider>
  );
}
