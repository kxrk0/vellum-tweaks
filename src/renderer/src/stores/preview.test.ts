import { describe, it, expect, beforeEach } from 'vitest';
import { usePreview } from './preview';

describe('preview store — manual persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    usePreview.setState({ sources: [], activeId: null, unseen: false });
  });

  it('persists manual sources to localStorage', () => {
    usePreview.getState().addManual('http://localhost:9999');
    const raw = localStorage.getItem('vlm-preview-manual');
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!)).toEqual([{ url: 'http://localhost:9999', label: 'localhost:9999' }]);
  });

  it('does not persist dev servers', () => {
    usePreview.getState().setDevServers(['http://localhost:5173']);
    const raw = localStorage.getItem('vlm-preview-manual');
    expect(raw === null || JSON.parse(raw!).length === 0).toBe(true);
  });

  it('drops a removed manual source from storage', () => {
    usePreview.getState().addManual('http://a.test');
    usePreview.getState().addManual('http://b.test');
    usePreview.getState().remove('http://a.test');
    const saved = JSON.parse(localStorage.getItem('vlm-preview-manual')!) as Array<{ url: string }>;
    expect(saved.map((s) => s.url)).toEqual(['http://b.test']);
  });
});
