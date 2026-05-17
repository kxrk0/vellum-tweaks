import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardContent } from './ui/Card';
import { Button } from './ui/Button';
import type { AppPackage } from '@shared/types';

export function BloatChecklist() {
  const [apps, setApps] = useState<AppPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [showSystem, setShowSystem] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const list = await window.api.apps.list();
      setApps(list);
      // Pre-select all known bloat
      setSelected(new Set(list.filter((a) => a.isBloat).map((a) => a.name)));
    } catch (e) {
      toast.error(`Liste alınamadı: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const visible = useMemo(
    () => (showSystem ? apps : apps.filter((a) => a.isBloat)),
    [apps, showSystem]
  );

  const toggle = (name: string) => {
    const next = new Set(selected);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setSelected(next);
  };

  const removeSelected = async () => {
    if (selected.size === 0) return;
    setBusy(true);
    let ok = 0;
    let failed: string[] = [];
    for (const name of selected) {
      try {
        const r = await window.api.apps.remove(name);
        if (r.ok) ok += 1;
        else failed.push(name);
      } catch {
        failed.push(name);
      }
    }
    setBusy(false);
    if (ok > 0) toast.success(`${ok} paket kaldırıldı`);
    if (failed.length > 0) {
      toast.error(`${failed.length} paket kaldırılamadı`, {
        description: failed.slice(0, 3).join(', ') + (failed.length > 3 ? '…' : '')
      });
    }
    await load();
  };

  return (
    <section className="mb-6">
      <header className="mb-2 flex items-end justify-between gap-2 px-1">
        <div>
          <h2 className="text-[14px] font-semibold tracking-tight text-text-primary">
            Önyüklü uygulamalar
          </h2>
          <p className="mt-0.5 text-xs text-text-secondary">
            İhtiyaç duymadıklarınızı işaretleyip kaldırın. Geri yüklemek için Microsoft Store gerekir.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={() => setShowSystem((v) => !v)}>
            {showSystem ? 'Sadece bloat' : 'Tümünü göster'}
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={removeSelected}
            disabled={busy || selected.size === 0}
          >
            {busy ? 'Kaldırılıyor…' : `Seçilenleri kaldır (${selected.size})`}
          </Button>
        </div>
      </header>

      {loading && <div className="text-xs text-text-tertiary">Yükleniyor…</div>}

      {!loading && visible.length === 0 && (
        <div className="text-xs text-text-tertiary">
          {showSystem ? 'Liste alınamadı.' : 'Tanımlı bloat uygulaması bulunamadı.'}
        </div>
      )}

      {!loading && visible.length > 0 && (
        <Card>
          <CardContent className="p-0">
            {visible.map((app, idx) => (
              <label
                key={app.name}
                className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-bg-elevated"
                style={{ borderTop: idx === 0 ? 'none' : '1px solid var(--border-subtle)' }}
              >
                <input
                  type="checkbox"
                  checked={selected.has(app.name)}
                  onChange={() => toggle(app.name)}
                  disabled={busy}
                  className="h-3.5 w-3.5 accent-[var(--accent)]"
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] text-text-primary">{app.displayName}</span>
                    {app.isBloat && (
                      <span
                        className="inline-flex h-4 items-center rounded px-1.5 text-[10px] font-medium"
                        style={{
                          background: 'rgba(212,160,91,0.12)',
                          color: 'var(--warning)',
                          border: '1px solid rgba(212,160,91,0.32)'
                        }}
                      >
                        BLOAT
                      </span>
                    )}
                  </div>
                  <div className="truncate font-mono text-[11px] text-text-tertiary">{app.name}</div>
                </div>
              </label>
            ))}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
