import { create } from 'zustand';
import type { SecurityAgentDefinition } from '@shared/types';

interface SecurityRunRecord {
  agentId: string;
  runAt: number;
  /** 'clean' = completed with no findings, 'findings' = completed with issues, 'running' = in progress */
  state: 'running' | 'clean' | 'findings';
}

interface SecurityState {
  agents: SecurityAgentDefinition[];
  /** Set of agent ids that are currently dispatched. */
  running: Set<string>;
  /** Keyed by agentId — most recent run. */
  runs: Record<string, SecurityRunRecord>;
  /** Load agent definitions from main. */
  loadAgents(): Promise<void>;
  /** Dispatch a security agent run. */
  runAgent(agentId: string): Promise<void>;
  /** Run all agents in parallel. */
  runAll(): Promise<void>;
}

const LS_RUNS_KEY = 'vellum.security.runs';

function persistRuns(runs: Record<string, SecurityRunRecord>): void {
  try {
    // Strip the Set-incompatible 'running' state before persisting.
    const toSave: Record<string, Omit<SecurityRunRecord, 'state'> & { state: string }> = {};
    for (const [k, v] of Object.entries(runs)) {
      if (v.state !== 'running') toSave[k] = v;
    }
    localStorage.setItem(LS_RUNS_KEY, JSON.stringify(toSave));
  } catch { /* ignore */ }
}

function loadPersistedRuns(): Record<string, SecurityRunRecord> {
  try {
    const raw = localStorage.getItem(LS_RUNS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, SecurityRunRecord>;
  } catch { return {}; }
}

export const useSecurity = create<SecurityState>((set, get) => ({
  agents: [],
  running: new Set(),
  runs: loadPersistedRuns(),

  async loadAgents() {
    const api = window.api;
    if (!api?.securityAgents) return;
    const agents = await api.securityAgents.list();
    set({ agents });
  },

  async runAgent(agentId: string) {
    const api = window.api;
    if (!api?.securityAgents) return;

    const nowMs = Date.now();
    set((s) => {
      const running = new Set(s.running);
      running.add(agentId);
      const runs = {
        ...s.runs,
        [agentId]: { agentId, runAt: nowMs, state: 'running' as const },
      };
      return { running, runs };
    });

    try {
      await api.securityAgents.run({ agentId });
      set((s) => {
        const running = new Set(s.running);
        running.delete(agentId);
        const runs = {
          ...s.runs,
          [agentId]: { agentId, runAt: nowMs, state: 'findings' as const },
        };
        persistRuns(runs);
        return { running, runs };
      });
    } catch {
      set((s) => {
        const running = new Set(s.running);
        running.delete(agentId);
        return { running };
      });
    }
  },

  async runAll() {
    const { agents, runAgent } = get();
    await Promise.all(agents.map((a) => runAgent(a.id)));
  },
}));
