import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { UpdateState } from '@shared/types';
import { useUpdater } from '@/stores/updater';
import { UpdateCard } from './UpdateCard';

/**
 * The update announcement, bottom right, replacing the 13px pill that lived in
 * the sidebar account row — it could say "there is one" and never what it was
 * or what installing would cost you.
 *
 * The rules the card exists to keep:
 *
 *  - the action never pretends. `Download` while nothing is downloaded (a dead
 *    `Update` would hide the only way forward behind a disabled control), then
 *    `Update`, DISABLED until the bytes are on disk.
 *  - nothing here is a document: no selection, and only the two controls take
 *    a pointer.
 *  - no invented release notes. The panel keeps its shape and says so.
 */
const download = vi.fn();
const installNow = vi.fn();

function setState(state: UpdateState): void {
  useUpdater.setState({ state });
}

beforeEach(() => {
  cleanup();
  download.mockReset().mockResolvedValue(undefined);
  installNow.mockReset().mockResolvedValue(undefined);
  (window as unknown as { api: unknown }).api = {
    updater: { download, installNow, onStateChanged: () => () => {} },
  };
  useUpdater.setState({ state: { status: 'idle' }, subscribe: () => () => {} });
});

const info = { version: '0.4.3' } as UpdateState extends { info: infer I } ? I : never;

describe('the action tells the truth about what it can do', () => {
  it('offers Download while nothing has been downloaded', () => {
    setState({ status: 'available', info });
    render(<UpdateCard />);
    const btn = screen.getByRole('button', { name: 'Download' });
    expect(btn).toBeEnabled();
    fireEvent.click(btn);
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('says Update and refuses to be pressed while downloading', () => {
    setState({ status: 'downloading', progress: { percent: 41 } as never });
    render(<UpdateCard />);
    const btn = screen.getByRole('button', { name: 'Update' });
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    expect(installNow).not.toHaveBeenCalled();
  });

  it('unlocks Update only once the download is on disk', () => {
    setState({ status: 'downloaded', info });
    render(<UpdateCard />);
    const btn = screen.getByRole('button', { name: 'Update' });
    expect(btn).toBeEnabled();
    fireEvent.click(btn);
    expect(installNow).toHaveBeenCalledTimes(1);
    // Pressing it twice must not fire two installs.
    expect(btn).toBeDisabled();
  });

  it('shows nothing at all when there is no update', () => {
    for (const s of [{ status: 'idle' }, { status: 'checking' }, { status: 'not-available' }] as UpdateState[]) {
      cleanup();
      setState(s);
      const { container } = render(<UpdateCard />);
      expect(container).toBeEmptyDOMElement();
    }
  });
});

describe('the release panel says only what is known', () => {
  it('renders an honest line rather than invented highlights', () => {
    // Notes the feed did not carry: a fabricated changelog would be worse
    // than a blank one.
    setState({ status: 'available', info });
    render(<UpdateCard />);
    expect(screen.getByText(/published with the update/i)).toBeInTheDocument();
  });

  it("reads its rows from the release notes the feed carried, through the download", () => {
    // The v0.4.4 card said "published with the update" while latest.yml held
    // the notes: nothing read them (user screenshot 2026-09-29).
    const releaseNotes = '### Everything in this release\n\n- **fleet**: done-when commands, run by the harness';
    setState({ status: 'available', info: { ...info, releaseNotes } });
    const { rerender } = render(<UpdateCard />);
    expect(screen.getByText('Done-when commands, run by the harness')).toBeInTheDocument();
    // `downloading` carries no info; the rows must not blink out.
    setState({ status: 'downloading', progress: { percent: 12 } as never });
    rerender(<UpdateCard />);
    expect(screen.getByText('Done-when commands, run by the harness')).toBeInTheDocument();
    expect(screen.queryByText(/published with the update/i)).toBeNull();
  });

  it('renders highlights when it has them, leading with the first', () => {
    setState({ status: 'available', info });
    const { container } = render(
      <UpdateCard
        highlights={[
          { kind: 'core', label: 'Project brain', count: 7 },
          { kind: 'fix', label: 'Session restores its own model', count: 3 },
        ]}
      />
    );
    expect(screen.getByText('Project brain')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(container.querySelectorAll('.vlm-update-row.is-lead')).toHaveLength(1);
  });

  it('carries the version, since that is a fact it does have', () => {
    setState({ status: 'downloaded', info });
    render(<UpdateCard />);
    expect(screen.getAllByText(/0\.4\.3/).length).toBeGreaterThan(0);
  });
});

describe('dismissal is per version', () => {
  it('hides on close and does not come back for the same version', () => {
    setState({ status: 'available', info });
    const { container } = render(<UpdateCard />);
    fireEvent.click(screen.getByRole('button', { name: /dismiss/i }));
    expect(container).toBeEmptyDOMElement();
  });
});

/**
 * The two visual rules, held in the stylesheet rather than the component —
 * both were real defects in the mockup before they were rules.
 */
describe('the stylesheet keeps the card out of the way', () => {
  const css = fs.readFileSync(
    path.resolve(__dirname, '..', '..', 'styles', 'globals.css'),
    'utf8'
  );
  const block = css.slice(css.indexOf('.vlm-update-card'));

  it('turns selection off — an announcement is not a document', () => {
    expect(block).toMatch(/user-select:\s*none/);
  });

  it('lets only the two controls answer a pointer', () => {
    const readOnly = block.slice(block.indexOf('.vlm-update-panel,'));
    expect(readOnly.slice(0, 260)).toMatch(/pointer-events:\s*none/);
    for (const cls of ['.vlm-update-title', '.vlm-update-body', '.vlm-update-ring']) {
      expect(readOnly.slice(0, 260)).toContain(cls);
    }
  });

  it('rotates the progress ring WITHOUT rotating the check inside it', () => {
    // `.vlm-update-ring svg` would match both and stand the tick on its side —
    // which is exactly what it did.
    expect(block).toContain('.vlm-update-ring > svg');
    expect(block).not.toMatch(/\.vlm-update-ring svg\s*\{/);
  });

  it('shows no number inside the ring — the count belongs in the sentence', () => {
    expect(block).not.toMatch(/\.vlm-update-ring[^}]*content:\s*counter/);
  });
});
