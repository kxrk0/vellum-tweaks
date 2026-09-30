// @vitest-environment node
// Registry and dictionary only; nothing here touches the DOM.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { registerBuiltInCommands } from './command-bootstrap';
import { commandRegistry } from './commands';
import { useLocaleStore } from '@/i18n';

/**
 * The built-in commands are registered once, at boot, and the palette showed
 * and searched them in English inside a Turkish app (bench shot 2026-09-30).
 * Their words are read at every read, so a language chosen later reaches
 * them too.
 */
describe('the palette commands speak the reader’s language', () => {
  let unregister: (() => void) | null = null;
  afterEach(() => {
    unregister?.();
    useLocaleStore.getState().setLocale('en');
  });

  it('a command registered in English reads in Turkish after the switch, and is found by its Turkish name', async () => {
    useLocaleStore.getState().setLocale('en');
    unregister = registerBuiltInCommands({ openSettings: () => undefined });
    expect(commandRegistry.get('file.newChat')?.label).toBe('New chat');

    useLocaleStore.getState().setLocale('tr');
    await vi.waitFor(() => expect(commandRegistry.get('file.newChat')?.label).toBe('Yeni sohbet'));
    expect(commandRegistry.search('yeni soh')[0]?.id).toBe('file.newChat');
  });
});
