import { Search, SlidersHorizontal, ArrowUpDown } from 'lucide-react';
import type { RiskLevel } from '@shared/types';

export type RiskFilter = 'all' | RiskLevel | 'applied' | 'not-applied';
export type SortKey = 'name-asc' | 'risk-asc' | 'applied-first';

const filterLabels: Record<RiskFilter, string> = {
  all: 'Tümü',
  safe: 'Güvenli',
  moderate: 'Orta',
  advanced: 'İleri',
  applied: 'Uygulanmış',
  'not-applied': 'Uygulanmamış'
};

const sortLabels: Record<SortKey, string> = {
  'name-asc': 'İsim (A-Z)',
  'risk-asc': 'Risk (düşük→yüksek)',
  'applied-first': 'Önce uygulanmış'
};

interface Props {
  query: string;
  onQuery: (v: string) => void;
  filter: RiskFilter;
  onFilter: (v: RiskFilter) => void;
  sort: SortKey;
  onSort: (v: SortKey) => void;
  resultCount: number;
}

export function TweakToolbar({
  query,
  onQuery,
  filter,
  onFilter,
  sort,
  onSort,
  resultCount
}: Props) {
  return (
    <div className="mb-6 flex flex-wrap items-center gap-2.5">
      <div className="relative min-w-[240px] flex-1">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
        <input
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder="Tweak ara…"
          className="h-10 w-full rounded-xl border border-border-subtle bg-bg-surface pl-10 pr-3 text-[13px] text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none"
        />
      </div>

      <Pill
        icon={<SlidersHorizontal className="h-3.5 w-3.5" />}
        label={filterLabels[filter]}
      >
        <select
          value={filter}
          onChange={(e) => onFilter(e.target.value as RiskFilter)}
          className="absolute inset-0 cursor-pointer opacity-0"
          aria-label="Filtre"
        >
          {Object.entries(filterLabels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </Pill>

      <Pill icon={<ArrowUpDown className="h-3.5 w-3.5" />} label={sortLabels[sort]}>
        <select
          value={sort}
          onChange={(e) => onSort(e.target.value as SortKey)}
          className="absolute inset-0 cursor-pointer opacity-0"
          aria-label="Sırala"
        >
          {Object.entries(sortLabels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </Pill>

      <span className="ml-auto text-[12px] text-text-tertiary">
        {resultCount} sonuç
      </span>
    </div>
  );
}

function Pill({
  icon,
  label,
  children
}: {
  icon: React.ReactNode;
  label: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="relative">
      <div className="flex h-10 items-center gap-2 rounded-xl border border-border-subtle bg-bg-surface px-3.5 text-[13px] text-text-secondary hover:border-border-default hover:text-text-primary">
        {icon}
        <span className="font-medium">{label}</span>
      </div>
      {children}
    </div>
  );
}
