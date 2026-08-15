import { describe, it, expect } from 'vitest';
import { rowPathForTest } from './ExploreGroup';

const call = (name: string, path?: string) =>
  ({ id: 't', name, status: 'success', finalInput: path === undefined ? {} : { path } }) as never;

describe('explore row linking', () => {
  it('links a file a read/write tool named', () => {
    expect(rowPathForTest(call('read_file', 'src/a.ts'))).toBe('src/a.ts');
    expect(rowPathForTest(call('write_to_file', 'index.html'))).toBe('index.html');
  });

  it('never links a directory listing — the reported "Couldn\'t open ." storm', () => {
    expect(rowPathForTest(call('list_files', '.'))).toBeNull();
    expect(rowPathForTest(call('list_files', 'src/components'))).toBeNull();
    expect(rowPathForTest(call('search_files', 'src/'))).toBeNull();
  });

  it('refuses an extensionless path even from a file tool', () => {
    expect(rowPathForTest(call('read_file', 'src/components'))).toBeNull();
    expect(rowPathForTest(call('read_file', '..'))).toBeNull();
  });

  it('handles a missing path argument', () => {
    expect(rowPathForTest(call('read_file'))).toBeNull();
  });
});
