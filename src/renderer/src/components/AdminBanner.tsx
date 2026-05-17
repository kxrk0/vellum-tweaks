import { useEffect, useState } from 'react';

export function AdminBanner() {
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    window.api.elevation.getStatus().then((s) => {
      if (active) setIsAdmin(s.isAdministrator);
    });
    return () => {
      active = false;
    };
  }, []);

  if (isAdmin === null || isAdmin === true) return null;

  const onRelaunch = () => window.api.elevation.relaunchAsAdmin();

  return (
    <div className="border-b border-border-subtle bg-[rgba(212,160,91,0.1)] px-6 py-3">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span
            className="inline-block h-1.5 w-1.5 rounded-full"
            style={{ background: 'var(--warning)' }}
          />
          <div>
            <div className="text-[13px] font-medium text-text-primary">
              Yönetici izni gerekli
            </div>
            <div className="text-xs text-text-secondary">
              Tweak'ler kayıt defteri ve servisleri değiştirir. Yönetici olarak yeniden başlatın.
            </div>
          </div>
        </div>
        <button
          onClick={onRelaunch}
          className="rounded bg-bg-elevated px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-[rgba(212,160,91,0.16)]"
          style={{ border: '1px solid var(--border-default)' }}
        >
          Yönetici olarak yeniden başlat
        </button>
      </div>
    </div>
  );
}
