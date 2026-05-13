import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/globals.css';
import { App } from './App';
import { bootstrapGitStore } from './stores/git';
import { UpgradeProvider } from './lib/upgrade-context';
import { ErrorBoundary } from './components/error/ErrorBoundary';
import { installRendererErrorHandlers } from './lib/install-error-handlers';
import { injectPluginThemes } from './lib/plugin-themes';

// Wire up global window.onerror and unhandledrejection handlers before
// any component mounts so early-boot errors are captured.
installRendererErrorHandlers();

// Inject plugin theme CSS files into <head>. Non-blocking — any failure is
// silently swallowed inside injectPluginThemes.
void injectPluginThemes();

// Start the git status subscription before any component mounts so
// the file tree has status data from the first render.
bootstrapGitStore();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <UpgradeProvider>
        <App />
      </UpgradeProvider>
    </ErrorBoundary>
  </StrictMode>
);
