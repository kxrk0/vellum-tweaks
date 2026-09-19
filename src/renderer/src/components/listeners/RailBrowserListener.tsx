import { useEffect } from 'react';
import type { RailBrowserRequestPayload, RailBrowserResponsePayload } from '@shared/types';
import { usePreview } from '@/stores/preview';
import { useAgentCursor, CURSOR_TRAVEL_MS } from '@/stores/agent-cursor';
import { useLayout } from '@/stores/layout';
import {
  getRailWebview,
  waitForRailWebview,
  waitForLoad,
  type RailWebview,
} from '@/lib/rail-webview';
import { pickExpression, CANDIDATES_EXPR, waitMissSuffix } from '@/lib/selector-miss';
import {
  wrapEvalExpression,
  readEvalOutcome,
  describeEvalSyntaxFailure,
} from '@/lib/browser-eval';

/**
 * The agent's browser commands, executed on the tab the user is looking at.
 *
 * Headless — mounted once in HubLayout. Everything here runs against the
 * rail's `<webview>`, which only exists in this process, which is why the
 * `browser` tool round-trips through IPC instead of driving a window in main.
 *
 * Selector-based actions run inside the guest through `executeJavaScript`.
 * The guest is sandboxed with no preload and lives in its own partition, so
 * this is the only channel into it; each snippet is a self-contained
 * expression whose result is structured-cloned back.
 */

/** JSON-encode a selector into a snippet — never interpolate raw. */
const q = (s: string): string => JSON.stringify(s);

/**
 * Selector resolution runs in the guest, and its failure message names what
 * the page DOES offer: `no element matches .submit-btn` left the model with
 * one move — guess again, a whole turn per guess, on the most-called tool in
 * this app's telemetry. Built in `lib/selector-miss.ts` so the page-side code
 * has one home and a test can evaluate it against a real DOM.
 */
const PICK = pickExpression;

/**
 * Show the agent's pointer travelling to what it is about to touch, then let
 * it land — the page is the user's, and a click that leaves no trace reads as
 * the page changing by itself (user call 2026-09-14).
 *
 * Measuring is the same selector resolution the action does a moment later, so
 * a selector that matches nothing costs one extra query and then fails in the
 * action with its own message. The dwell is the travel time and nothing more:
 * the pointer has to be seen moving, not waited on.
 */
async function pointAt(
  w: RailWebview,
  selector: string,
  phase: 'click' | 'type'
): Promise<void> {
  try {
    const at = (await w.executeJavaScript(
      `(() => { const el = document.querySelector(${q(selector)});
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2,
                 vw: window.innerWidth, vh: window.innerHeight }; })()`
    )) as { x: number; y: number; vw: number; vh: number } | null;
    if (!at) return;
    // Arrive first, act second: the move is what makes the landing legible.
    useAgentCursor.getState().show({ ...at, phase: 'move' });
    await new Promise((r) => setTimeout(r, CURSOR_TRAVEL_MS));
    useAgentCursor.getState().show({ ...at, phase });
  } catch {
    // The pointer is a courtesy. A guest that refuses to be measured (a
    // cross-origin frame, a page mid-navigation) still gets its click.
  }
}

async function runAction(
  w: RailWebview,
  req: RailBrowserRequestPayload
): Promise<Omit<RailBrowserResponsePayload, 'id' | 'ok'>> {
  switch (req.action) {
    case 'click': {
      await pointAt(w, req.selector ?? '', 'click');
      await w.executeJavaScript(
        `(() => { const el = ${PICK(req.selector ?? '')};
          el.scrollIntoView({ block: 'center' });
          el.click();
          return true; })()`
      );
      // A click that navigates needs settling before the caller reads the
      // page; one that does not returns immediately because isLoading() is
      // already false.
      await waitForLoad(w, 5_000);
      return { url: w.getURL(), title: w.getTitle() };
    }

    case 'type': {
      await pointAt(w, req.selector ?? '', 'type');
      await w.executeJavaScript(
        `(() => { const el = ${PICK(req.selector ?? '')};
          el.focus();
          const setter = Object.getOwnPropertyDescriptor(
            el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
            'value'
          );
          // React and friends listen to the native setter, not to el.value —
          // assigning directly leaves the framework's state on the old text.
          if (setter && setter.set) setter.set.call(el, ${q(req.text ?? '')});
          else el.value = ${q(req.text ?? '')};
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return true; })()`
      );
      return { url: w.getURL() };
    }

    case 'press': {
      const key = req.text ?? 'Enter';
      await w.executeJavaScript(
        `(() => { const el = document.activeElement || document.body;
          for (const type of ['keydown', 'keypress', 'keyup']) {
            el.dispatchEvent(new KeyboardEvent(type, { key: ${q(key)}, bubbles: true }));
          }
          if (${q(key)} === 'Enter' && el.form) el.form.requestSubmit?.();
          return true; })()`
      );
      await waitForLoad(w, 5_000);
      return { url: w.getURL(), title: w.getTitle() };
    }

    case 'scroll': {
      // The pointer belongs to a position on the page; scrolling moves the
      // page under it, so the old point is no longer where anything is.
      useAgentCursor.getState().hide();
      const y = req.y ?? 0;
      await w.executeJavaScript(
        `(() => { window.scrollTo({ top: ${Number.isFinite(y) ? y : 0}, behavior: 'instant' });
          return window.scrollY; })()`
      );
      return { url: w.getURL() };
    }

    case 'read': {
      const scope = req.selector ? PICK(req.selector) : 'document.body';
      const prop = req.html ? 'outerHTML' : 'innerText';
      const text = (await w.executeJavaScript(
        `(() => { const el = ${scope}; return String(el.${prop} ?? '').slice(0, 60000); })()`
      )) as string;
      return { text, url: w.getURL(), title: w.getTitle() };
    }

    case 'eval': {
      // The expression runs inside its own try, so a throw comes back as the
      // page's own error text. A SYNTAX error cannot be caught that way —
      // nothing in the script runs — so the outer rejection is answered
      // separately, with the shape that works. Both used to reach the model as
      // Electron's one sentence about a script that did not come back; six of
      // this archive's failures were that sentence (mine-transcripts, 466
      // calls).
      const expression = req.expression ?? 'null';
      let raw: unknown;
      try {
        raw = await w.executeJavaScript(wrapEvalExpression(expression));
      } catch (err) {
        throw new Error(
          describeEvalSyntaxFailure(expression, err instanceof Error ? err.message : String(err))
        );
      }
      const outcome = readEvalOutcome(raw);
      if (!outcome.ok) throw new Error(outcome.error ?? 'the expression threw');
      return { text: outcome.value ?? '', url: w.getURL() };
    }

    case 'wait_for': {
      const deadline = Date.now() + (req.timeoutMs ?? 10_000);
      for (;;) {
        const found = (await w.executeJavaScript(
          `!!document.querySelector(${q(req.selector ?? '')})`
        )) as boolean;
        if (found) return { url: w.getURL(), title: w.getTitle() };
        if (Date.now() > deadline) {
          // Same reasoning as PICK: "never appeared" is a fact the model
          // cannot act on without knowing what DID appear.
          const offers = (await w.executeJavaScript(`${CANDIDATES_EXPR}.join(' | ')`)) as string;
          throw new Error(`${req.selector} never appeared` + waitMissSuffix(offers));
        }
        await new Promise((r) => setTimeout(r, 150));
      }
    }

    case 'back':
    case 'forward': {
      const can = req.action === 'back' ? w.canGoBack() : w.canGoForward();
      if (!can) throw new Error(`nothing to go ${req.action} to`);
      if (req.action === 'back') w.goBack();
      else w.goForward();
      await waitForLoad(w, 10_000);
      return { url: w.getURL(), title: w.getTitle() };
    }

    case 'reload': {
      w.reload();
      await waitForLoad(w, req.timeoutMs);
      return { url: w.getURL(), title: w.getTitle() };
    }

    case 'screenshot': {
      // FULL resolution, unencoded. Main writes the PNG and makes the model's
      // downscaled copy from it — downscaling here threw the original away,
      // so the card could only ever show a 1200px re-encode of what was
      // actually on screen.
      const shot = await w.capturePage();
      const size = shot.getSize();
      const dataUrl = shot.toDataURL();
      return {
        base64: dataUrl.slice(dataUrl.indexOf(',') + 1),
        width: size.width,
        height: size.height,
        url: w.getURL(),
        title: w.getTitle(),
      };
    }

    case 'state':
    default:
      return {
        url: w.getURL(),
        title: w.getTitle(),
        canGoBack: w.canGoBack(),
        canGoForward: w.canGoForward(),
      };
  }
}

export function RailBrowserListener() {
  useEffect(() => {
    const off = window.api.railBrowser.onRequest(async (req: RailBrowserRequestPayload) => {
      const reply = (res: Omit<RailBrowserResponsePayload, 'id'>): void => {
        void window.api.railBrowser.respond({ ...res, id: req.id });
      };
      try {
        if (req.action === 'navigate') {
          const url = req.url ?? '';
          // A point on the old page means nothing on the new one.
          useAgentCursor.getState().hide();
          // Open the rail on the Browser tab first: the guest does not exist
          // until the panel is mounted, and a command that silently did
          // nothing because a tab was shut is the bug this whole bridge is
          // here to end.
          useLayout.getState().setRailOpen(true);
          useLayout.getState().setRailTab('preview');
          usePreview.getState().addManual(url);
          const w = await waitForRailWebview();
          if (!w) {
            reply({ ok: false, error: 'the browser tab did not open' });
            return;
          }
          // addManual sets the src; if the guest was already on another page
          // React's attribute change drives it, and loadURL covers the case
          // where the source was already in the list and only re-activated.
          try {
            await w.loadURL(url);
          } catch {
            /* the attribute change is already navigating there */
          }
          await waitForLoad(w, req.timeoutMs);
          reply({ ok: true, url: w.getURL(), title: w.getTitle() });
          return;
        }

        const w = getRailWebview();
        if (!w) {
          reply({
            ok: false,
            error: 'no page is open — call browser with action "navigate" first',
          });
          return;
        }
        reply({ ok: true, ...(await runAction(w, req)) });
      } catch (err) {
        reply({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    });
    return () => { off?.(); };
  }, []);

  return null;
}
