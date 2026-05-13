import { FolderOpen, FolderPlus } from 'lucide-react';
import { host } from '@/lib/host';

/**
 * Shown in the editor area when no workspace folder is open. Single
 * focused CTA — pick a folder. The chat sidebar still works without a
 * workspace, so the user can ask conceptual questions while they
 * decide what to open.
 */
export function WorkspaceEmptyState() {
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 py-12 text-center">
      <div
        aria-hidden
        className="mb-6 grid h-14 w-14 place-items-center rounded-full border border-border-default bg-bg-surface"
      >
        <FolderPlus className="h-6 w-6 text-text-tertiary" />
      </div>
      <h2 className="font-display text-[20px] font-semibold tracking-[-0.02em] text-text-primary">
        Bir klasör aç
      </h2>
      <p className="mt-3 max-w-[420px] text-[13.5px] leading-[1.6] text-text-secondary">
        Vellum Code çalışmak için bir proje klasörüne ihtiyaç duyar. Aç,
        sonra agent dosyaları okusun, düzenlesin ve komutları çalıştırsın.
      </p>
      <button
        type="button"
        onClick={() => host.send({ type: 'open-folder' })}
        className="mt-7 inline-flex h-9 items-center gap-2 rounded-md bg-text-primary px-4 text-[13px] font-medium text-bg-base transition-[background,box-shadow] hover:bg-[#e5e5e5] hover:shadow-[0_8px_24px_-8px_rgba(255,255,255,0.4)]"
      >
        <FolderOpen className="h-3.5 w-3.5" />
        Klasör aç
      </button>
      <div className="mt-12 text-[10.5px] uppercase tracking-[0.18em] text-text-muted [font-family:var(--font-mono)]">
        veya sadece chat'i kullan — sağdaki panelden soru sorabilirsin
      </div>
    </div>
  );
}
