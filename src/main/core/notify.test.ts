import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';

/** A task's notification, clicked, brings the window up AND opens the task. */

const shown: Array<EventEmitter & { opts: unknown }> = [];
vi.mock('electron', () => ({
  Notification: class extends EventEmitter {
    opts: unknown;
    constructor(opts: unknown) {
      super();
      this.opts = opts;
      shown.push(this as unknown as EventEmitter & { opts: unknown });
    }
    static isSupported(): boolean {
      return true;
    }
    show(): void {}
  },
}));
vi.mock('../settings/app-settings', () => ({ loadAppSettingsSync: () => ({}) }));

const { notifyUser } = await import('./notify');
const { IPC } = await import('@shared/ipc-channels');

function windowStub(focused: boolean) {
  const sent: unknown[][] = [];
  return {
    sent,
    win: {
      isDestroyed: () => false,
      isFocused: () => focused,
      isMinimized: () => false,
      restore: vi.fn(),
      show: vi.fn(),
      focus: vi.fn(),
      webContents: { send: (...args: unknown[]) => sent.push(args) },
    },
  };
}

beforeEach(() => {
  shown.length = 0;
});

describe('notifyUser', () => {
  it('opens the task it was about when clicked', () => {
    const { win, sent } = windowStub(false);
    notifyUser(win as never, 'Background task finished', 'Add a CSV export', { kind: 'task', taskId: 't1', failed: false });
    expect(shown).toHaveLength(1);
    shown[0]!.emit('click');
    expect(win.focus).toHaveBeenCalled();
    expect(sent).toEqual([[IPC.Background.OpenFromNotification, { kind: 'task', taskId: 't1', failed: false }]]);
  });

  it('only brings the window up when it names nothing to open', () => {
    const { win, sent } = windowStub(false);
    notifyUser(win as never, 'Turn done', 'x');
    shown[0]!.emit('click');
    expect(win.focus).toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it('says nothing to a user who is looking at the app', () => {
    const { win } = windowStub(true);
    notifyUser(win as never, 'Background task finished', 'x', { kind: 'task', taskId: 't1', failed: false });
    expect(shown).toHaveLength(0);
  });
});
