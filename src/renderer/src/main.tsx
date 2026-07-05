import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/globals.css';
import { App } from './App';
import { EditorWorkbench } from './EditorWorkbench';
import { bootstrapGitStore } from './stores/git';
import { UpgradeProvider } from './lib/upgrade-context';
import { ErrorBoundary } from './components/error/ErrorBoundary';
import { installRendererErrorHandlers } from './lib/install-error-handlers';
import { injectPluginThemes } from './lib/plugin-themes';
import { applyAllAppearance } from './lib/appearance';

// Wire up global window.onerror and unhandledrejection handlers before
// any component mounts so early-boot errors are captured.
installRendererErrorHandlers();

// Replay the persisted appearance (theme / font / size / density) before the
// first paint so the app boots in the user's chosen look, not the default.
applyAllAppearance();

// Inject plugin theme CSS files into <head>. Non-blocking — any failure is
// silently swallowed inside injectPluginThemes.
void injectPluginThemes();

// Start the git status subscription before any component mounts so
// the file tree has status data from the first render.
bootstrapGitStore();

// The standalone Editor Window loads the same bundle with #/editor — it
// mounts the chat-less workbench and skips every Hub bootstrap side effect
// below the shared ones above (appearance/themes/git already ran).
const isEditorWindow = window.location.hash.startsWith('#/editor');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      {isEditorWindow ? (
        <EditorWorkbench />
      ) : (
        <UpgradeProvider>
          <App />
        </UpgradeProvider>
      )}
    </ErrorBoundary>
  </StrictMode>
);
