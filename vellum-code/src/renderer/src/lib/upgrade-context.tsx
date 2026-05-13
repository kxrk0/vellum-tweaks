import { createContext, useContext, useState } from 'react';
import { UpgradeModal } from '@/components/license/UpgradeModal';

interface UpgradeContextValue {
  openUpgrade: () => void;
}

const Ctx = createContext<UpgradeContextValue | null>(null);

export function UpgradeProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <Ctx.Provider value={{ openUpgrade: () => setOpen(true) }}>
      {children}
      {open && <UpgradeModal onClose={() => setOpen(false)} />}
    </Ctx.Provider>
  );
}

export function useUpgrade(): UpgradeContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useUpgrade must be used within <UpgradeProvider>');
  return ctx;
}
