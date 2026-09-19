import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/globals.css';
import { useUpdater } from './stores/updater';
import { UpdateCard } from './components/updater/UpdateCard';
import { ModelPicker } from './components/ModelPicker';
import { AssistantMessage, UserMessage } from './components/MessageBubble';
import { demoUserTurn, demoAssistantTurn, demoToolCalls } from './preview-scenes';
import { useChat } from './stores/chat';
import type { UpdateState } from '@shared/types';

/**
 * A component bench, served by the dev server at `/preview.html`.
 *
 * The app cannot be opened in a plain browser — it reads `window.api` during
 * boot and the preload bridge only exists inside Electron — so the only way to
 * look at a piece of UI used to be launching the whole desktop app and putting
 * it into the right state by hand. For a surface like the update card, which
 * appears only when a real release is pending, that is not a thing you can do
 * at all.
 *
 * So this mounts ONE component against the real stylesheet and the real store,
 * with the state chosen by the query string. What you photograph here is the
 * component that ships, not a mock of it:
 *
 *   /preview.html?c=update&s=downloaded
 *   /preview.html?c=update&s=downloading&p=46
 *
 * It is dev-only by construction: `preview.html` is not the renderer's build
 * entry (`index.html` is), so nothing here reaches a packaged app.
 */

const params = new URLSearchParams(location.search);
const component = params.get('c') ?? 'update';
const stateName = params.get('s') ?? 'downloaded';
const percent = Number(params.get('p') ?? '46');

const info = { version: '0.4.3', releaseDate: new Date().toISOString() } as never;

const UPDATE_STATES: Record<string, UpdateState> = {
  available: { status: 'available', info },
  downloading: {
    status: 'downloading',
    progress: { percent, transferred: 0, total: 44_900_000, bytesPerSecond: 0 },
  },
  downloaded: { status: 'downloaded', info },
};

/** A catalogue the size of the one that actually hurts: OpenRouter's. */
function fakeCatalogue(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `vendor-${i % 40}/model-${i}`,
    displayName: `Vendor ${i % 40} Model ${i}`,
    contextWindow: 128_000,
    maxOutputTokens: 8_192,
  })) as never;
}

function Bench() {
  if (component === 'transcript') {
    // The real transcript components, with demo contents. Nothing here comes
    // from a conversation on this machine — those are the user's own client
    // projects, and a launch video is not the place for somebody's private
    // work. What is real is the rendering: these are the components that ship.
    useChat.setState({
      turns: [
        { kind: 'user', turn: demoUserTurn },
        { kind: 'assistant', turn: demoAssistantTurn },
      ],
      toolCalls: demoToolCalls,
      busy: false,
    } as never);
    return (
      /* The app's own reading measure: 720px is ~75 characters at the body
         size, and the transcript is built around it. */
      <div className="vlm-preview-transcript" style={{ width: 720, margin: '0 auto', padding: '28px 0' }}>
        <UserMessage turn={demoUserTurn} turnIndex={0} />
        <AssistantMessage turn={demoAssistantTurn} turnIndex={1} lastUserText={demoUserTurn.text} />
      </div>
    );
  }

  if (component === 'model') {
    // The picker's own cost, with no IPC and no network in the way: if the
    // stutter is in rendering, it is visible here; if it is not, it is in the
    // round trip and the fix belongs elsewhere.
    const count = Number(params.get('n') ?? '320');
    useChat.setState({
      provider: 'openrouter' as never,
      model: 'vendor-1/model-1',
      configuredProviders: ['openrouter', 'anthropic', 'openai'] as never,
      modelsByProvider: { openrouter: fakeCatalogue(count) } as never,
      workspaceRoot: null,
    });
    return (
      <div style={{ padding: 40, display: 'flex', alignItems: 'flex-end', minHeight: '70vh' }}>
        <ModelPicker />
      </div>
    );
  }

  if (component !== 'update') {
    return <p style={{ color: '#ABABA8', padding: 24 }}>Unknown component: {component}</p>;
  }

  return <UpdateBench />;
}

/**
 * Its own component, because it is the one bench with a hook.
 *
 * `Bench` returns early for every other component, so an effect written after
 * those returns is a conditional hook — harmless here only because `component`
 * is read once from the query string and never changes, which is an argument
 * about this file rather than about the rule. A bench per component costs
 * nothing and states the intent.
 *
 * Seed with `available` and then step to the asked-for state, because that is
 * the order the real updater produces. It matters: `downloading` carries no
 * version, so a component that only ever SAW `downloading` cannot show one —
 * and dropping the bench straight into that state would have hidden the very
 * bug this bench was built to catch.
 */
function UpdateBench() {
  useUpdater.setState({ state: UPDATE_STATES['available']!, subscribe: () => () => {} });
  useEffect(() => {
    if (stateName === 'available') return;
    useUpdater.setState({ state: UPDATE_STATES[stateName] ?? UPDATE_STATES['downloaded']! });
  }, []);

  return <UpdateCard />;
}

// A backdrop so a corner-anchored component reads as being in a corner.
document.body.style.cssText =
  'margin:0;min-height:100vh;background:var(--bg-base);font-family:var(--font-sans,system-ui)';

createRoot(document.getElementById('preview-root')!).render(<Bench />);
