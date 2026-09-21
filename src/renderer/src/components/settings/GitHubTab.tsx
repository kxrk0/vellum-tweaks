import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, GitBranch, Github, Loader2, RefreshCw } from 'lucide-react';
import type { McpCatalogEntry } from '@shared/types';
import { useT } from '@/i18n';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { useGitConnection, bootstrapGitConnectionStore } from '@/stores/git-connection';

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <h2 className="vlm-mono-caps !text-text-tertiary">{children}</h2>
      <div className="h-px flex-1 bg-border-faint" />
    </div>
  );
}

/** One fact and its action, on a hairline. The card is a list of these so the
 *  four independent failures read as four rows and not as one paragraph. */
function Row({
  label,
  value,
  tone = 'normal',
  action
}: {
  label: string;
  value: React.ReactNode;
  tone?: 'normal' | 'missing';
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 border-b border-border-faint py-2.5 last:border-b-0">
      <span className="w-[128px] shrink-0 text-[12px] text-text-tertiary">{label}</span>
      <span
        className={`min-w-0 flex-1 truncate text-[12.5px] ${
          tone === 'missing' ? 'text-warning' : 'text-text-primary'
        }`}
      >
        {value}
      </span>
      {action}
    </div>
  );
}

function SmallButton({
  onClick,
  children,
  busy,
  primary,
  disabled
}: {
  onClick: () => void;
  children: React.ReactNode;
  busy?: boolean;
  primary?: boolean;
  /** Not ready yet — a required field is empty. Separate from `busy`, which
   *  means the request is in flight; the disabled styling is already here. */
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy || disabled}
      className={
        primary
          ? 'vlm-cta h-7 shrink-0 px-3 text-[11.5px] disabled:opacity-40'
          : 'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border-faint px-2.5 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary disabled:opacity-40'
      }
    >
      {busy && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

/**
 * GitHubTab — everything about the wiring rather than the working tree: is
 * there a git binary, who will commits be authored as, where does this
 * repository push to, and which GitHub account are we.
 *
 * The four are separate rows because they are separate failures with separate
 * fixes; collapsing them into one "not connected" state is what made a failed
 * push unexplainable.
 */
export function GitHubTab() {
  const tt = useT();
  const connection = useGitConnection((s) => s.connection);
  const refresh = useGitConnection((s) => s.refresh);

  const [editingIdentity, setEditingIdentity] = useState(false);
  // The other half of “this repository has no remote”. `connectionGap()`
  // names that as a blocking fact in the system prompt every turn, and the
  // only way out on screen was Publish, which creates a GITHUB repo — so a
  // GitLab, Gitea or self-hosted remote had nowhere to be typed, while
  // `git.addRemote` sat handled, bridged and mirrored with no caller.
  const [addingRemote, setAddingRemote] = useState(false);
  const [remoteName, setRemoteName] = useState('origin');
  const [remoteUrl, setRemoteUrl] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [hasToken, setHasToken] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<McpCatalogEntry[]>([]);
  const [installed, setInstalled] = useState<string[]>([]);

  useEffect(() => {
    bootstrapGitConnectionStore();
    void refresh(true);
    void window.api.github.hasToken().then(setHasToken).catch(() => undefined);
    void window.api.mcpCatalog.list().then(setCatalog).catch(() => undefined);
    void window.api.mcp
      .listServers()
      .then((servers) => setInstalled(servers.map((s) => s.name)))
      .catch(() => undefined);
  }, [refresh]);

  const gh = connection?.github;

  const run = async (id: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(id);
    try {
      await fn();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(null);
    }
  };

  const saveIdentity = (): Promise<void> =>
    run('identity', async () => {
      await window.api.gitConnection.setIdentity({ name, email });
      setEditingIdentity(false);
      await refresh(true);
      toast.success(tt('git.identitySaved'));
    });

  const addRemote = (): Promise<void> =>
    run('remote', async () => {
      // The name and the transport are checked in MAIN, which throws a
      // sentence naming what is wrong, and `run` toasts it. Repeating the
      // rule here would be a second copy of it that agrees today.
      await window.api.git.addRemote({ name: remoteName.trim(), url: remoteUrl.trim() });
      setAddingRemote(false);
      setRemoteUrl('');
      await refresh(true);
      toast.success(tt('git.remoteAdded', { name: remoteName.trim() }));
    });

  const signIn = (): Promise<void> =>
    run('signin', async () => {
      const { sessionId } = await window.api.github.login();
      // The device code is printed in that shell — the dock adopts the session
      // so the user reads it where it is being written, and settings gets out
      // of the way, since it was covering the terminal it just opened.
      window.dispatchEvent(new CustomEvent('vlm:terminal-adopt', { detail: { sessionId } }));
      window.dispatchEvent(new CustomEvent('vlm:close-settings'));
    });

  const signOut = (): Promise<void> =>
    run('signout', async () => {
      await window.api.github.logout();
      setHasToken(false);
      await refresh(true);
    });

  const saveToken = (): Promise<void> =>
    run('token', async () => {
      await window.api.github.setToken(token);
      setToken('');
      setHasToken(true);
      await refresh(true);
      toast.success(tt('git.tokenSaved'));
    });

  const install = (entry: McpCatalogEntry): Promise<void> =>
    run(`mcp:${entry.id}`, async () => {
      await window.api.mcpCatalog.install(entry.id);
      setInstalled((prev) => (prev.includes(entry.id) ? prev : [...prev, entry.id]));
      toast.success(tt('git.toolsInstalled'));
    });

  return (
    <div className="w-full">
      <div className="mb-6">
        <h2 className="text-[17px] font-medium tracking-[-0.015em] text-text-primary">
          {tt('git.title')}
        </h2>
        <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">{tt('git.desc')}</p>
      </div>

      <SectionHeading>{tt('git.section.connection')}</SectionHeading>
      <div className="vlm-surface-card px-3.5 py-1">
        <Row
          label="git"
          value={connection?.gitAvailable ? connection.gitVersion : tt('git.notInstalled')}
          tone={connection?.gitAvailable ? 'normal' : 'missing'}
          action={
            connection?.gitAvailable ? (
              <SmallButton onClick={() => void refresh(true)} busy={busy !== null}>
                <RefreshCw className="h-3 w-3" aria-hidden />
                {tt('git.recheck')}
              </SmallButton>
            ) : (
              <SmallButton onClick={() => window.open('https://git-scm.com/downloads', '_blank')}>
                {tt('git.installGit')}
                <ArrowUpRight className="h-3 w-3" aria-hidden />
              </SmallButton>
            )
          }
        />

        {editingIdentity ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-border-faint py-2.5 last:border-b-0">
            <span className="w-[128px] shrink-0 text-[12px] text-text-tertiary">
              {tt('git.identity')}
            </span>
            <input
              className="h-7 min-w-0 flex-1 rounded-md border border-border-faint bg-bg-elevated px-2.5 text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
              placeholder={tt('git.name')}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              className="h-7 min-w-0 flex-1 rounded-md border border-border-faint bg-bg-elevated px-2.5 text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
              placeholder={tt('git.email')}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <SmallButton onClick={() => void saveIdentity()} busy={busy === 'identity'} primary>
              {tt('git.save')}
            </SmallButton>
            <SmallButton onClick={() => setEditingIdentity(false)}>{tt('git.cancel')}</SmallButton>
          </div>
        ) : (
          <Row
            label={tt('git.identity')}
            value={
              connection?.identity.name && connection.identity.email
                ? `${connection.identity.name} <${connection.identity.email}>`
                : tt('git.identityMissing')
            }
            tone={connection?.identity.email ? 'normal' : 'missing'}
            action={
              <SmallButton
                onClick={() => {
                  setName(connection?.identity.name ?? '');
                  setEmail(connection?.identity.email ?? '');
                  setEditingIdentity(true);
                }}
              >
                {tt('git.edit')}
              </SmallButton>
            }
          />
        )}

        <Row
          label={tt('git.repository')}
          value={
            !connection?.isRepo ? (
              tt('git.noRepo')
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <GitBranch className="h-3 w-3 text-text-tertiary" aria-hidden />
                {connection.branch ?? 'HEAD'}
                {connection.upstream && (
                  <span className="text-text-tertiary">→ {connection.upstream}</span>
                )}
              </span>
            )
          }
          tone={connection?.isRepo ? 'normal' : 'missing'}
        />

        {addingRemote ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-border-faint py-2.5 last:border-b-0">
            <span className="w-[128px] shrink-0 text-[12px] text-text-tertiary">
              {tt('git.remote')}
            </span>
            <input
              className="h-7 w-[96px] shrink-0 rounded-md border border-border-faint bg-bg-elevated px-2.5 text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
              placeholder={tt('git.remoteName')}
              value={remoteName}
              onChange={(e) => setRemoteName(e.target.value)}
            />
            <input
              className="h-7 min-w-0 flex-1 rounded-md border border-border-faint bg-bg-elevated px-2.5 text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
              placeholder={tt('git.remoteUrl')}
              value={remoteUrl}
              onChange={(e) => setRemoteUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && remoteUrl.trim()) void addRemote(); }}
            />
            <SmallButton
              onClick={() => void addRemote()}
              busy={busy === 'remote'}
              disabled={!remoteUrl.trim() || !remoteName.trim()}
              primary
            >
              {tt('git.save')}
            </SmallButton>
            <SmallButton onClick={() => setAddingRemote(false)}>{tt('git.cancel')}</SmallButton>
          </div>
        ) : (
          <Row
            label={tt('git.remote')}
            value={
              connection?.remotes.length
                ? connection.remotes.map((r) => `${r.name} · ${r.url}`).join('   ')
                : tt('git.noRemote')
            }
            tone={connection?.remotes.length ? 'normal' : 'missing'}
            action={
              connection?.isRepo && connection.remotes.length === 0 ? (
                <span className="inline-flex items-center gap-1.5">
                  {/* Two ways out, because there are two. Publish creates a
                      GitHub repository; a remote that already exists anywhere
                      else is typed. */}
                  <SmallButton onClick={() => setAddingRemote(true)}>
                    {tt('git.addRemote')}
                  </SmallButton>
                  <SmallButton
                    onClick={() =>
                      window.dispatchEvent(new CustomEvent('vlm:publish-repo'))
                    }
                  >
                    {tt('git.publish')}
                  </SmallButton>
                </span>
              ) : undefined
            }
          />
        )}
      </div>

      <div className="mt-8">
        <SectionHeading>{tt('git.section.account')}</SectionHeading>
        <div className="vlm-surface-card px-3.5 py-1">
          <Row
            label="GitHub"
            value={
              gh?.login ? (
                <span className="inline-flex items-center gap-2">
                  <Github className="h-3.5 w-3.5 text-text-tertiary" aria-hidden />
                  {tt('git.signedInAs', { login: gh.login })}
                  <span className="vlm-mono-caps !text-[9px] !text-text-muted">
                    {gh.tokenSource === 'pat' ? 'token' : 'cli'}
                  </span>
                </span>
              ) : gh?.cliInstalled === false && !hasToken ? (
                tt('git.cliMissing')
              ) : (
                tt('git.notSignedIn')
              )
            }
            tone={gh?.login ? 'normal' : 'missing'}
            action={
              gh?.login ? (
                <SmallButton onClick={() => void signOut()} busy={busy === 'signout'}>
                  {tt('git.signOut')}
                </SmallButton>
              ) : (
                <SmallButton onClick={() => void signIn()} busy={busy === 'signin'} primary>
                  {tt('git.signIn')}
                </SmallButton>
              )
            }
          />
          {gh?.scopes && gh.scopes.length > 0 && (
            <Row label={tt('git.scopes')} value={gh.scopes.join(', ')} />
          )}
          <div className="border-b border-border-faint py-2.5 last:border-b-0">
            <div className="flex items-center gap-3">
              <span className="w-[128px] shrink-0 text-[12px] text-text-tertiary">
                {tt('git.tokenLabel')}
              </span>
              <input
                type="password"
                className="h-7 min-w-0 flex-1 rounded-md border border-border-faint bg-bg-elevated px-2.5 text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
                placeholder={hasToken ? '••••••••••••••••' : 'ghp_…'}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              {token.trim().length > 0 ? (
                <SmallButton onClick={() => void saveToken()} busy={busy === 'token'} primary>
                  {tt('git.save')}
                </SmallButton>
              ) : hasToken ? (
                <SmallButton onClick={() => void signOut()} busy={busy === 'signout'}>
                  {tt('git.removeToken')}
                </SmallButton>
              ) : null}
            </div>
            <p className="ml-[140px] mt-1 text-[11.5px] leading-relaxed text-text-tertiary">
              {tt('git.tokenHint')}
            </p>
          </div>
        </div>
        <p className="mt-2 text-[11.5px] leading-relaxed text-text-tertiary">
          {tt('git.signInHint')}
        </p>
      </div>

      {catalog.length > 0 && (
        <div className="mt-8">
          <SectionHeading>{tt('git.section.tools')}</SectionHeading>
          <div className="flex flex-col gap-2">
            {catalog.map((entry) => {
              const done = installed.includes(entry.id);
              return (
                <article
                  key={entry.id}
                  className="vlm-surface-card flex items-start gap-3 px-3.5 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-text-primary">{entry.name}</span>
                      <span className="vlm-mono-caps !text-[9px] !text-text-muted">
                        {entry.publisher}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11.5px] leading-relaxed text-text-tertiary">
                      {entry.description}
                    </p>
                  </div>
                  {done ? (
                    <span className="inline-flex h-7 shrink-0 items-center gap-1.5 text-[11.5px] text-text-tertiary">
                      <Check className="h-3.5 w-3.5 text-success" aria-hidden />
                      {tt('git.installed')}
                    </span>
                  ) : (
                    <SmallButton
                      onClick={() => void install(entry)}
                      busy={busy === `mcp:${entry.id}`}
                      primary
                    >
                      {tt('git.install')}
                    </SmallButton>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
