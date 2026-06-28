/**
 * VariablesPanel.tsx — collapsible variables view with lazy expansion.
 *
 * Scopes at top level; each scope has a list of DebugVariable.
 * Variables with variablesReference > 0 are expandable (lazy fetch).
 */

import { useState, type ReactElement } from 'react';
import { ChevronRight, Variable } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useDebug } from '@/stores/debug';
import type { DebugScope, DebugVariable } from '@shared/types';

export function VariablesPanel(): ReactElement {
  const [collapsed, setCollapsed] = useState(false);
  const scopes = useDebug((s) => s.scopes);
  const variables = useDebug((s) => s.variables);
  const setVariables = useDebug((s) => s.setVariables);
  const session = useDebug((s) => s.session);

  const empty = scopes.length === 0 || session.status !== 'paused';

  async function loadChildren(reference: number): Promise<void> {
    if (variables.has(reference)) return; // already loaded
    try {
      const vars = await window.api.debug.getVariables(reference);
      setVariables(reference, vars);
    } catch {
      setVariables(reference, []);
    }
  }

  return (
    <div className="vlm-debug-section">
      <button
        type="button"
        className="vlm-debug-section-header"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
      >
        <ChevronRight
          size={12}
          className={cn('vlm-debug-chevron', !collapsed && 'is-open')}
        />
        <Variable size={12} className="opacity-60" />
        <span>Variables</span>
      </button>

      {!collapsed && (
        <div className="vlm-debug-section-body">
          {empty ? (
            <div className="vlm-debug-empty">No variables</div>
          ) : (
            scopes.map((scope) => (
              <ScopeTree
                key={scope.variablesReference}
                scope={scope}
                variables={variables}
                onExpand={loadChildren}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}

interface ScopeTreeProps {
  scope: DebugScope;
  variables: Map<number, DebugVariable[]>;
  onExpand: (reference: number) => void;
}

function ScopeTree({ scope, variables, onExpand }: ScopeTreeProps): ReactElement {
  const [open, setOpen] = useState(!scope.expensive);

  function toggle(): void {
    if (!open) onExpand(scope.variablesReference);
    setOpen((o) => !o);
  }

  const children = variables.get(scope.variablesReference);

  return (
    <div className="vlm-debug-scope">
      <button type="button" className="vlm-debug-scope-header" onClick={toggle}>
        <ChevronRight size={11} className={cn('vlm-debug-chevron', open && 'is-open')} />
        <span className="vlm-debug-scope-name">{scope.name}</span>
      </button>
      {open && (
        <div className="vlm-debug-scope-vars">
          {!children ? (
            <div className="vlm-debug-empty">Loading...</div>
          ) : children.length === 0 ? (
            <div className="vlm-debug-empty">Empty</div>
          ) : (
            children.map((v) => (
              <VariableRow
                key={v.name}
                variable={v}
                depth={0}
                variables={variables}
                onExpand={onExpand}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}

interface VariableRowProps {
  variable: DebugVariable;
  depth: number;
  variables: Map<number, DebugVariable[]>;
  onExpand: (reference: number) => void;
}

function VariableRow({ variable, depth, variables, onExpand }: VariableRowProps): ReactElement {
  const [open, setOpen] = useState(false);
  const expandable = variable.variablesReference > 0;
  const children = expandable ? variables.get(variable.variablesReference) : undefined;

  function toggle(): void {
    if (!open && expandable) onExpand(variable.variablesReference);
    setOpen((o) => !o);
  }

  return (
    <div style={{ paddingLeft: depth * 12 }}>
      <div
        className={cn('vlm-debug-var-row', expandable && 'is-expandable')}
        onClick={expandable ? toggle : undefined}
        role={expandable ? 'button' : undefined}
        tabIndex={expandable ? 0 : undefined}
        onKeyDown={expandable ? (e) => e.key === 'Enter' && toggle() : undefined}
      >
        {expandable && (
          <ChevronRight size={10} className={cn('vlm-debug-chevron shrink-0', open && 'is-open')} />
        )}
        {!expandable && <span className="w-[10px] shrink-0" />}
        <span className="vlm-debug-var-name truncate">{variable.name}</span>
        <span className="vlm-debug-var-sep">:</span>
        <span className="vlm-debug-var-value truncate" title={variable.value}>{variable.value}</span>
        {variable.type && (
          <span className="vlm-debug-var-type shrink-0">{variable.type}</span>
        )}
      </div>
      {open && expandable && (
        children ? (
          children.map((child) => (
            <VariableRow
              key={child.name}
              variable={child}
              depth={depth + 1}
              variables={variables}
              onExpand={onExpand}
            />
          ))
        ) : (
          <div className="vlm-debug-empty" style={{ paddingLeft: (depth + 1) * 12 }}>Loading...</div>
        )
      )}
    </div>
  );
}
