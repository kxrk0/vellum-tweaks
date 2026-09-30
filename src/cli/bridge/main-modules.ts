/**
 * The main-process modules the CLI loads, as STATIC imports.
 *
 * The CLI reached `src/main` through `await import(<computed path>)`, which
 * esbuild cannot follow — so the published bundle kept them as runtime
 * resolutions against a `src/main` that `files` does not ship. Measured by
 * installing the tarball into a scratch project: `vellum task` died with
 * `ERR_MODULE_NOT_FOUND ... /src/main/providers/registry.ts` before it
 * reached a provider, so the npm CLI could not run a turn at all.
 *
 * Each entry is an arrow around a LITERAL specifier, which esbuild follows
 * and inlines. `build-cli.mjs` already assumes this: its own comment says
 * only the electron family stays external "because `src/main` imports
 * `electron` at module scope" — a sentence about main being bundled.
 *
 * The keys are the paths the call sites already used, so a site changes by
 * one token and the map stays greppable against them.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const MAIN_MODULES = {
  'agent/agent.ts': () => import('../../main/agent/agent'),
  'agent/agent-defs.ts': () => import('../../main/agent/agent-defs'),
  'agent/claudemd-loader.ts': () => import('../../main/agent/claudemd-loader'),
  'agent/compactor.ts': () => import('../../main/agent/compactor'),
  'agent/file-state-tracker.ts': () => import('../../main/agent/file-state-tracker'),
  'agent/modes.ts': () => import('../../main/agent/modes'),
  'agent/subagent-manager.ts': () => import('../../main/agent/subagent-manager'),
  'api-server/server.ts': () => import('../../main/api-server/server'),
  'architecture/loader.ts': () => import('../../main/architecture/loader'),
  'architecture/validator.ts': () => import('../../main/architecture/validator'),
  'api-server/tool-runner.ts': () => import('../../main/api-server/tool-runner'),
  'background/manager.ts': () => import('../../main/background/manager'),
  'background/served-fleet.ts': () => import('../../main/background/served-fleet'),
  'brain/brain-store.ts': () => import('../../main/brain/brain-store'),
  'core/workspace-trust.ts': () => import('../../main/core/workspace-trust'),
  'brain/model-call.ts': () => import('../../main/brain/model-call'),
  'brain/workspace-facts.ts': () => import('../../main/brain/workspace-facts'),
  'dependency-graph/parser.ts': () => import('../../main/dependency-graph/parser'),
  'dependency-graph/store.ts': () => import('../../main/dependency-graph/store'),
  'dna/scanner.ts': () => import('../../main/dna/scanner'),
  'env-manifest/loader.ts': () => import('../../main/env-manifest/loader'),
  'git/connection.ts': () => import('../../main/git/connection'),
  'git/service.ts': () => import('../../main/git/service'),
  'hooks/manager.ts': () => import('../../main/hooks/manager'),
  'lsp/lsp-host.ts': () => import('../../main/lsp/lsp-host'),
  'mcp/manager.ts': () => import('../../main/mcp/manager'),
  'memory/store.ts': () => import('../../main/memory/store'),
  'org/model-gate.ts': () => import('../../main/org/model-gate'),
  'org/policy-loader.ts': () => import('../../main/org/policy-loader'),
  'permissions/permission-engine.ts': () => import('../../main/permissions/permission-engine'),
  'plugins/plugin-host.ts': () => import('../../main/plugins/plugin-host'),
  'privacy/egress-gate.ts': () => import('../../main/privacy/egress-gate'),
  'privacy/llm-audit-log.ts': () => import('../../main/privacy/llm-audit-log'),
  'privacy/privacy-manager.ts': () => import('../../main/privacy/privacy-manager'),
  'providers/model-profile.ts': () => import('../../main/providers/model-profile'),
  'providers/registry.ts': () => import('../../main/providers/registry'),
  'recipes/store.ts': () => import('../../main/recipes/store'),
  'rules/loader.ts': () => import('../../main/rules/loader'),
  'sentinel/served.ts': () => import('../../main/sentinel/served'),
  'skills/loader.ts': () => import('../../main/skills/loader'),
  'snapshots/store.ts': () => import('../../main/snapshots/store'),
  'spend/spend-manager.ts': () => import('../../main/spend/spend-manager'),
  'telemetry/tool-metrics.ts': () => import('../../main/telemetry/tool-metrics'),
  'tools/output-store.ts': () => import('../../main/tools/output-store'),
  'tools/registry.ts': () => import('../../main/tools/registry'),
  'verify/runner.ts': () => import('../../main/verify/runner'),
  'verify/targeted.ts': () => import('../../main/verify/targeted'),
  'workspace/service.ts': () => import('../../main/workspace/service'),
} as const;

export type MainModule = keyof typeof MAIN_MODULES;

/**
 * Load one main-process module.
 *
 * `any` deliberately: every call site already narrows the namespace with a
 * hand-written `*Like` shape that `bridge-shapes.test.ts` holds against the
 * real class, and a computed `await import` was `any` too. The contract is
 * unchanged; what changes is that the module is in the bundle.
 */
export function loadMain(rel: MainModule): Promise<any> {
  return MAIN_MODULES[rel]();
}
