/**
 * MarketplaceBrowser — Phase 29B (Worker B).
 *
 * Fetches the remote registry on mount + when the user clicks Refresh,
 * then renders an installable listing per row with a search filter
 * across name / description / tags.
 *
 * Install path: window.api.marketplace.install(listing) — the main
 * process downloads the tarball, verifies sha256, and hands off to the
 * plugin installer.
 */

import { useEffect, useMemo, useState } from 'react';
import { Download, ExternalLink, RefreshCw, Search, Star } from 'lucide-react';
import { cn } from '@/lib/cn';
import { toast } from '@/lib/toast';
import { host } from '@/lib/host';
import type { MarketplaceListing, MarketplaceRegistry } from '@shared/types';
import { t } from '@/i18n';
import { useOrgLock } from '@/hooks/useOrgLock';

function ListingCard({
  listing,
  installing,
  lockReason,
  onInstall,
}: {
  listing: MarketplaceListing;
  installing: boolean;
  /** An org policy forbids installing; the button says why. */
  lockReason?: string | undefined;
  onInstall: (l: MarketplaceListing) => void;
}) {
  return (
    <article className="vlm-surface-card flex flex-col gap-2 p-3.5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-text-primary">
              {listing.name}
            </h3>
            <span className="font-mono text-[10px] text-text-muted">v{listing.version}</span>
            {listing.featured && (
              <span className="vlm-mono-caps text-[9px] !tracking-[0.08em] !text-text-secondary">{t('market.featured')}</span>
            )}
          </div>
          {listing.description && (
            <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-relaxed text-text-tertiary">
              {listing.description}
            </p>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-text-muted">
            {listing.author && <span>{t('market.by', { author: listing.author })}</span>}
            {listing.installs !== undefined && <span>{t('market.installs', { count: listing.installs.toLocaleString() })}</span>}
            {listing.rating !== undefined && (
              <span className="inline-flex items-center gap-0.5">
                <Star className="h-2.5 w-2.5" /> {listing.rating.toFixed(1)}
              </span>
            )}
          </div>
          {listing.tags && listing.tags.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {listing.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded bg-bg-overlay px-1.5 py-0.5 font-mono text-[9.5px] text-text-tertiary"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="flex shrink-0 flex-col gap-1.5">
          {listing.homepage && (
            <button
              type="button"
              onClick={() => host.send({ type: 'open-external', url: listing.homepage! })}
              title={t('market.openHomepage')}
              aria-label={t('market.openHomepage')}
              className="vlm-focus-ring vlm-press inline-flex h-7 items-center gap-1 rounded-md border border-border-faint px-2 font-mono text-[10.5px] text-text-tertiary hover:border-border hover:text-text-primary"
            >
              <ExternalLink className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onInstall(listing)}
            disabled={installing || !!lockReason}
            title={lockReason}
            className="vlm-focus-ring vlm-press inline-flex h-7 items-center gap-1.5 rounded-md border border-border-faint px-2.5 font-mono text-[10.5px] uppercase tracking-[0.08em] text-text-tertiary transition-colors hover:border-border hover:text-text-primary disabled:opacity-40"
          >
            <Download className="h-3 w-3" />
            {installing ? t('exttab.installing') : t('exttab.install')}
          </button>
        </div>
      </div>
    </article>
  );
}

export function MarketplaceBrowser() {
  const [registry, setRegistry] = useState<MarketplaceRegistry | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [installing, setInstalling] = useState<string | null>(null);
  // Main refuses `marketplace:install` under this policy either way; the
  // disabled button is what stops it failing as a toast instead.
  const installLock = useOrgLock('pluginInstall');

  async function load(force = false): Promise<void> {
    setLoading(true);
    setError(null);
    try {
      const reg = force
        ? await window.api.marketplace.refresh()
        : await window.api.marketplace.fetch();
      setRegistry(reg);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  const filtered = useMemo(() => {
    if (!registry) return [];
    const q = query.trim().toLowerCase();
    const list = [...registry.listings];
    // Featured first, then by install count desc, then name.
    list.sort((a, b) => {
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      const ai = a.installs ?? 0;
      const bi = b.installs ?? 0;
      if (ai !== bi) return bi - ai;
      return a.name.localeCompare(b.name);
    });
    if (!q) return list;
    return list.filter((l) => {
      if (l.name.toLowerCase().includes(q)) return true;
      if (l.description?.toLowerCase().includes(q)) return true;
      if (l.author?.toLowerCase().includes(q)) return true;
      if (l.tags?.some((t) => t.toLowerCase().includes(q))) return true;
      return false;
    });
  }, [registry, query]);

  const handleInstall = async (l: MarketplaceListing): Promise<void> => {
    setInstalling(l.id);
    try {
      await window.api.marketplace.install(l);
      toast.success(t('market.installed', { name: l.name }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('market.installFailed'));
    } finally {
      setInstalling(null);
    }
  };

  // No scroll container, no measure and no padding of its own: this renders
  // INSIDE the settings pane, which already scrolls and already sets the
  // inset. Its own box indented it 20px past the Plugins header above it and
  // capped it 720px short of the pane (user screenshot 2026-09-13).
  return (
    <div className="w-full">
      <div className="w-full">
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <div>
            <h2 className="text-[17px] font-medium tracking-[-0.015em] text-text-primary">{t('market.title')}</h2>
            <p className="mt-1 text-[12.5px] leading-relaxed text-text-muted">
              {t('market.desc')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={loading}
            className="vlm-focus-ring vlm-press inline-flex h-7 items-center gap-1.5 rounded-md border border-border-faint px-2.5 font-mono text-[10.5px] text-text-tertiary hover:border-border hover:text-text-primary disabled:opacity-40"
            title={t('market.refreshTitle')}
          >
            <RefreshCw className={cn('h-3 w-3', loading && 'animate-spin')} />
            {t('market.refresh')}
          </button>
        </div>

        {/* Search */}
        <div className="mb-4 relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('market.filterPlaceholder')}
            className="vlm-focus-ring h-8 w-full rounded-md border border-border-faint bg-bg-elevated pl-8 pr-3 text-[12.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-default"
          />
        </div>

        {/* Error */}
        {error && (
          <div className="mb-4 rounded-md border border-danger/20 bg-danger/5 px-3 py-2 text-[12px] text-danger/80">
            {t('market.fetchFailed', { error })}
          </div>
        )}

        {/* Listings */}
        {loading && !registry ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="vlm-surface-card p-3.5">
                <div className="h-3 w-2/3 animate-pulse rounded bg-[var(--vlm-soft-bg-hover)]" style={{ animationDelay: `${i * 90}ms` }} />
                <div className="mt-2 h-2.5 w-full animate-pulse rounded bg-[var(--vlm-soft-bg)]" style={{ animationDelay: `${i * 90}ms` }} />
                <div className="mt-1.5 h-2.5 w-3/4 animate-pulse rounded bg-[var(--vlm-soft-bg)]" style={{ animationDelay: `${i * 90}ms` }} />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-md border border-border-faint bg-bg-elevated p-5 text-center text-[12px] text-text-muted">
            {registry?.listings.length === 0
              ? t('market.noneListed')
              : t('market.noMatch', { query })}
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((l) => (
              <ListingCard
                key={l.id}
                listing={l}
                installing={installing === l.id}
                lockReason={installLock?.reason}
                onInstall={(li) => void handleInstall(li)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
