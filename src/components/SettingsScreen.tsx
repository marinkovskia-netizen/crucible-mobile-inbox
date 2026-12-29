import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  Eye,
  EyeOff,
  HardDrive,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { DEFAULT_GAMES, GitHubConfig } from '../types';
import { StoragePersistenceStatus } from '../lib/db';
import { formatBytes } from '../lib/encoding';
import { RepoTestResult, testRepositoryConnection } from '../lib/github';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsScreenProps {
  githubConfig: GitHubConfig;
  games: string[];
  gamesSource?: 'default' | 'remote' | 'custom';
  storageStatus: StoragePersistenceStatus;
  onSaveGitHubConfig: (cfg: Omit<GitHubConfig, 'id'>) => Promise<void>;
  onSaveGames: (nextGames: string[]) => Promise<void>;
  onHydrateRemoteConfig: (cfg: Pick<GitHubConfig, 'owner' | 'repo' | 'branch' | 'token'>) => Promise<boolean>;
  onRequestPersistence: () => Promise<void>;
  onConnectionVerified: () => Promise<void>;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  githubConfig,
  games,
  gamesSource,
  storageStatus,
  onSaveGitHubConfig,
  onSaveGames,
  onHydrateRemoteConfig,
  onRequestPersistence,
  onConnectionVerified,
}) => {
  const [owner, setOwner] = useState(githubConfig.owner);
  const [repo, setRepo] = useState(githubConfig.repo || 'crucible-inbox');
  const [branch, setBranch] = useState(githubConfig.branch || 'main');
  const [token, setToken] = useState(githubConfig.token);
  const [expiresAt, setExpiresAt] = useState(githubConfig.expiresAt || '');
  const [showToken, setShowToken] = useState(false);

  const [pairingJson, setPairingJson] = useState('');
  const [pairingFeedback, setPairingFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [savingCreds, setSavingCreds] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<RepoTestResult | null>(null);
  const [remoteConfigMsg, setRemoteConfigMsg] = useState<string | null>(null);

  const [newGame, setNewGame] = useState('');
  const [requestingPersist, setRequestingPersist] = useState(false);

  useEffect(() => {
    setOwner(githubConfig.owner);
    setRepo(githubConfig.repo || 'crucible-inbox');
    setBranch(githubConfig.branch || 'main');
    setToken(githubConfig.token);
    setExpiresAt(githubConfig.expiresAt || '');
  }, [githubConfig]);

  const expiryDaysRemaining = (() => {
    if (!expiresAt) return null;
    const ms = Date.parse(`${expiresAt}T23:59:59Z`) - Date.now();
    if (Number.isNaN(ms)) return null;
    return Math.ceil(ms / (1000 * 60 * 60 * 24));
  })();

  const handleImportPairingJson = async (rawOverride?: string) => {
    const raw = (rawOverride ?? pairingJson).trim();
    if (!raw) {
      setPairingFeedback({
        type: 'err',
        text: 'Paste the Pairing JSON copied from Crucible Desktop first.',
      });
      return;
    }

    try {
      const parsed = JSON.parse(raw) as Partial<{
        owner: string;
        repo: string;
        branch: string;
        token: string;
        expiresAt?: string;
      }>;

      if (!parsed.owner || !parsed.token) {
        setPairingFeedback({
          type: 'err',
          text: 'Pairing JSON must include at least "owner" and "token".',
        });
        return;
      }

      const nextCfg = {
        owner: String(parsed.owner).trim(),
        repo: String(parsed.repo || 'crucible-inbox').trim(),
        branch: String(parsed.branch || 'main').trim(),
        token: String(parsed.token).trim(),
        expiresAt: parsed.expiresAt ? String(parsed.expiresAt).slice(0, 10) : '',
      };

      setOwner(nextCfg.owner);
      setRepo(nextCfg.repo);
      setBranch(nextCfg.branch);
      setToken(nextCfg.token);
      setExpiresAt(nextCfg.expiresAt);

      await onSaveGitHubConfig(nextCfg);
      setPairingJson('');
      setTestResult(null);
      setRemoteConfigMsg(null);

      if (nextCfg.token.includes('<PASTE_') || nextCfg.token.includes('YOUR_')) {
        setPairingFeedback({
          type: 'ok',
          text: `Imported ${nextCfg.owner}/${nextCfg.repo} (${nextCfg.branch}). Paste your scoped Fine-Grained PAT below and tap Test Connection.`,
        });
        return;
      }

      setPairingFeedback({
        type: 'ok',
        text: `Imported ${nextCfg.owner}/${nextCfg.repo} (${nextCfg.branch}) — verifying connection...`,
      });
      setTesting(true);
      try {
        const res = await testRepositoryConnection(nextCfg);
        setTestResult(res);
        if (res.ok) {
          await onConnectionVerified();
          const hydrated = await onHydrateRemoteConfig(nextCfg);
          if (hydrated) {
            setRemoteConfigMsg('Hydrated project list from config/studio-config.json.');
          }
          setPairingFeedback({
            type: 'ok',
            text: `Paired & verified ${nextCfg.owner}/${nextCfg.repo} (${nextCfg.branch})!`,
          });
        }
      } finally {
        setTesting(false);
      }
    } catch {
      setPairingFeedback({
        type: 'err',
        text: 'Invalid JSON format. Expected { owner, repo, branch, token, expiresAt? }.',
      });
    }
  };

  const handlePasteFromClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        setPairingJson(clip);
        await handleImportPairingJson(clip);
      }
    } catch {
      setPairingFeedback({
        type: 'err',
        text: 'Clipboard access blocked — paste directly into the box below.',
      });
    }
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCreds(true);
    setSavedNotice(null);
    try {
      await onSaveGitHubConfig({
        owner,
        repo: repo || 'crucible-inbox',
        branch: branch || 'main',
        token,
        expiresAt,
      });
      setSavedNotice('Saved credentials strictly to IndexedDB.');
    } finally {
      setSavingCreds(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    setRemoteConfigMsg(null);
    try {
      const cfg = {
        owner: owner.trim(),
        repo: (repo || 'crucible-inbox').trim(),
        branch: (branch || 'main').trim(),
        token: token.trim(),
        expiresAt: expiresAt.trim(),
      };
      await onSaveGitHubConfig(cfg);
      const res = await testRepositoryConnection(cfg);
      setTestResult(res);

      if (res.ok) {
        await onConnectionVerified();
        const hydrated = await onHydrateRemoteConfig(cfg);
        if (hydrated) {
          setRemoteConfigMsg('Hydrated project list from config/studio-config.json.');
        }
      }
    } finally {
      setTesting(false);
    }
  };

  const handleAddGame = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newGame.trim().toLowerCase().replace(/\s+/g, '-');
    if (!cleaned || games.includes(cleaned)) {
      setNewGame('');
      return;
    }
    await onSaveGames([...games, cleaned]);
    setNewGame('');
  };

  const handleRemoveGame = async (target: string) => {
    if (games.length <= 1) return;
    await onSaveGames(games.filter((g) => g !== target));
  };

  return (
    <div className="mx-auto w-full max-w-6xl flex-1 overflow-y-auto px-4 py-4 pb-10 lg:px-6 lg:py-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Pairing JSON + GitHub PAT Form */}
        <div className="space-y-5 lg:col-span-7">
          {/* 1-Click Pairing JSON Import */}
          <section className="rounded-2xl border border-[#223242] bg-[#131D26] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#E6EDF3]">
                  Paste Pairing JSON
                </h2>
                <p className="mt-0.5 text-xs text-[#8B9BB0]">
                  1-click import copied from Crucible Desktop.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handlePasteFromClipboard()}
                className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#223242] bg-[#0B1117] px-3 text-xs font-semibold text-[#9BF2FF] hover:border-[#9BF2FF]/50 whitespace-nowrap shrink-0"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                <span>Paste</span>
              </button>
            </div>

            <textarea
              value={pairingJson}
              onChange={(e) => setPairingJson(e.target.value)}
              rows={3}
              placeholder='{"owner":"studio","repo":"crucible-inbox","branch":"main","token":"github_pat_...","expiresAt":"2027-06-01"}'
              className="mt-3 w-full rounded-xl border border-[#223242] bg-[#0B1117] p-3 font-mono text-base text-[#E6EDF3] placeholder:text-[#4E6075] focus:border-[#9BF2FF]/60 focus:outline-none sm:text-sm"
            />

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void handleImportPairingJson()}
                className="flex min-h-[44px] items-center justify-center rounded-xl bg-[#1D3140] px-4 text-xs font-semibold text-[#9BF2FF] hover:bg-[#253F52] whitespace-nowrap shrink-0"
              >
                Import Pairing JSON
              </button>

              {pairingFeedback && (
                <span
                  className={`text-xs ${
                    pairingFeedback.type === 'ok' ? 'text-[#9BF2FF]' : 'text-[#FCA5A5]'
                  }`}
                >
                  {pairingFeedback.text}
                </span>
              )}
            </div>
          </section>

          {/* GitHub Repository & Fine-Grained PAT */}
          <section className="rounded-2xl border border-[#223242] bg-[#131D26] p-4 sm:p-5">
            <h2 className="text-base font-semibold text-[#E6EDF3]">
              GitHub Repository &amp; Token
            </h2>
            <p className="mt-0.5 text-xs text-[#8B9BB0]">
              Fine-Grained PAT (Contents: Read &amp; Write on a single private repo). Stored strictly in local IndexedDB.
            </p>

            <form onSubmit={handleSaveCredentials} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="gh-owner"
                    className="block text-xs font-medium text-[#9FB0C4]"
                  >
                    GitHub Owner
                  </label>
                  <input
                    id="gh-owner"
                    type="text"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={owner}
                    onChange={(e) => setOwner(e.target.value)}
                    placeholder="your-username-or-org"
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#223242] bg-[#0B1117] px-3 text-base text-[#E6EDF3] placeholder:text-[#4E6075] focus:border-[#9BF2FF]/60 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="gh-repo"
                    className="block text-xs font-medium text-[#9FB0C4]"
                  >
                    Repository
                  </label>
                  <input
                    id="gh-repo"
                    type="text"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={repo}
                    onChange={(e) => setRepo(e.target.value)}
                    placeholder="crucible-inbox"
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#223242] bg-[#0B1117] px-3 text-base text-[#E6EDF3] placeholder:text-[#4E6075] focus:border-[#9BF2FF]/60 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="gh-branch"
                    className="block text-xs font-medium text-[#9FB0C4]"
                  >
                    Branch
                  </label>
                  <input
                    id="gh-branch"
                    type="text"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="main"
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#223242] bg-[#0B1117] px-3 text-base text-[#E6EDF3] placeholder:text-[#4E6075] focus:border-[#9BF2FF]/60 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="gh-expiry"
                    className="block text-xs font-medium text-[#9FB0C4]"
                  >
                    PAT Expiry Date (optional)
                  </label>
                  <input
                    id="gh-expiry"
                    type="date"
                    value={expiresAt}
                    onChange={(e) => setExpiresAt(e.target.value)}
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#223242] bg-[#0B1117] px-3 text-base text-[#E6EDF3] focus:border-[#9BF2FF]/60 focus:outline-none"
                  />
                  {expiryDaysRemaining !== null && (
                    <p
                      className={`mt-1 text-xs tabular-nums ${
                        expiryDaysRemaining <= 0
                          ? 'text-[#FCA5A5]'
                          : expiryDaysRemaining <= 14
                          ? 'text-[#FB923C]'
                          : 'text-[#8B9BB0]'
                      }`}
                    >
                      {expiryDaysRemaining <= 0
                        ? 'PAT expiry date has passed.'
                        : `Expires in ${expiryDaysRemaining} day${expiryDaysRemaining === 1 ? '' : 's'}.`}
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label
                  htmlFor="gh-pat"
                  className="block text-xs font-medium text-[#9FB0C4]"
                >
                  Fine-Grained PAT
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="gh-pat"
                    type={showToken ? 'text' : 'password'}
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="github_pat_..."
                    className="min-h-[44px] w-full rounded-xl border border-[#223242] bg-[#0B1117] pl-3 pr-12 font-mono text-base text-[#E6EDF3] placeholder:text-[#4E6075] focus:border-[#9BF2FF]/60 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((v) => !v)}
                    className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-[#8B9BB0] hover:text-[#E6EDF3]"
                    aria-label={showToken ? 'Hide token' : 'Show token'}
                  >
                    {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="submit"
                  disabled={savingCreds}
                  className="flex min-h-[44px] items-center justify-center rounded-xl bg-[#9BF2FF] px-4 text-sm font-bold text-[#0B1117] transition-transform active:scale-[0.98] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {savingCreds ? 'Saving...' : 'Save Settings'}
                </button>

                <button
                  type="button"
                  onClick={() => void handleTestConnection()}
                  disabled={testing || !owner.trim() || !token.trim()}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#223242] bg-[#0B1117] px-4 text-sm font-semibold text-[#E6EDF3] transition-colors hover:border-[#9BF2FF]/50 hover:text-[#9BF2FF] disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-4 w-4 ${testing ? 'animate-spin' : ''}`} />
                  <span>{testing ? 'Testing...' : 'Test Connection'}</span>
                </button>
              </div>

              {savedNotice && (
                <p className="text-xs text-[#9BF2FF]">{savedNotice}</p>
              )}

              {testResult && (
                <div
                  className={`rounded-xl border p-3.5 text-xs ${
                    testResult.ok
                      ? 'border-[#9BF2FF]/35 bg-[#0F232C] text-[#D7F7FF]'
                      : 'border-[#F87171]/40 bg-[#2A151B] text-[#FCA5A5]'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {testResult.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#9BF2FF]" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#F87171]" />
                    )}
                    <div className="space-y-1">
                      {testResult.ok ? (
                        <>
                          <div className="font-semibold">
                            Connected to {testResult.fullName} (
                            {testResult.isPrivate ? 'Private' : 'Public'})
                          </div>
                          <div className="font-mono text-[11px] opacity-90">
                            permissions.push === true · default branch: {testResult.defaultBranch}
                          </div>
                        </>
                      ) : (
                        <div>{testResult.error}</div>
                      )}
                      {remoteConfigMsg && (
                        <div className="text-[#9BF2FF]">{remoteConfigMsg}</div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </form>
          </section>
        </div>

        {/* Right Column: Games Editor + Storage & Persistence */}
        <div className="space-y-5 lg:col-span-5">
          {/* Games List Editor */}
          <section className="rounded-2xl border border-[#223242] bg-[#131D26] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[#E6EDF3]">
                  Games &amp; Projects
                </h2>
                <p className="mt-0.5 text-xs text-[#8B9BB0]">
                  Source: {gamesSource === 'remote' ? 'config/studio-config.json' : gamesSource === 'custom' ? 'Custom local list' : 'Studio defaults'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void onSaveGames([...DEFAULT_GAMES])}
                className="text-xs font-medium text-[#8B9BB0] hover:text-[#E6EDF3] whitespace-nowrap shrink-0"
              >
                Reset defaults
              </button>
            </div>

            <form onSubmit={handleAddGame} className="mt-3.5 flex items-center gap-2">
              <input
                type="text"
                autoCapitalize="none"
                autoCorrect="off"
                value={newGame}
                onChange={(e) => setNewGame(e.target.value)}
                placeholder="Add project slug (e.g. emberfall)"
                className="min-h-[44px] flex-1 rounded-xl border border-[#223242] bg-[#0B1117] px-3 text-base text-[#E6EDF3] placeholder:text-[#4E6075] focus:border-[#9BF2FF]/60 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!newGame.trim()}
                className="flex min-h-[44px] items-center gap-1 rounded-xl bg-[#1D3140] px-3.5 text-xs font-semibold text-[#9BF2FF] hover:bg-[#253F52] disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>Add</span>
              </button>
            </form>

            <ul className="mt-3.5 divide-y divide-[#1D2B38]">
              {games.map((g) => (
                <li
                  key={g}
                  className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                >
                  <span className="font-mono text-sm text-[#E6EDF3]">{g}</span>
                  <button
                    type="button"
                    onClick={() => void handleRemoveGame(g)}
                    disabled={games.length <= 1}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-[#8B9BB0] hover:bg-[#1A2734] hover:text-[#FCA5A5] disabled:opacity-30"
                    aria-label={`Remove ${g}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {/* Storage, Persistence & PWA Install Card */}
          <section className="rounded-2xl border border-[#223242] bg-[#131D26] p-4 sm:p-5">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-[#9BF2FF]" />
              <h2 className="text-base font-semibold text-[#E6EDF3]">
                Storage &amp; Persistence
              </h2>
            </div>

            <div className="mt-3.5 space-y-3">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[#1E2D3B] bg-[#0E161E] px-3.5 py-3">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck
                    className={`h-5 w-5 shrink-0 ${
                      storageStatus.persisted ? 'text-[#9BF2FF]' : 'text-[#FB923C]'
                    }`}
                  />
                  <div>
                    <div className="text-sm font-semibold text-[#E6EDF3]">
                      {storageStatus.persisted
                        ? 'Persistent Storage Granted'
                        : 'Best-Effort Storage'}
                    </div>
                    <div className="text-xs text-[#8B9BB0]">
                      {storageStatus.persisted
                        ? 'IndexedDB outbox is protected from automatic eviction.'
                        : 'Request persistent storage to protect offline drops.'}
                    </div>
                  </div>
                </div>
              </div>

              {!storageStatus.persisted && storageStatus.supported && (
                <button
                  type="button"
                  disabled={requestingPersist}
                  onClick={async () => {
                    setRequestingPersist(true);
                    try {
                      await onRequestPersistence();
                    } finally {
                      setRequestingPersist(false);
                    }
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[#9BF2FF]/40 bg-[#9BF2FF]/10 px-4 text-xs font-semibold text-[#9BF2FF] hover:bg-[#9BF2FF]/20"
                >
                  {requestingPersist ? 'Requesting...' : 'Request Persistent Storage'}
                </button>
              )}

              {typeof storageStatus.usageBytes === 'number' &&
                typeof storageStatus.quotaBytes === 'number' && (
                  <div className="flex items-center justify-between text-xs text-[#8B9BB0]">
                    <span>Local IndexedDB &amp; Cache usage</span>
                    <span className="font-mono tabular-nums text-[#E6EDF3]">
                      {formatBytes(storageStatus.usageBytes)} /{' '}
                      {formatBytes(storageStatus.quotaBytes)}
                    </span>
                  </div>
                )}

              <div className="border-t border-[#1D2B38] pt-3.5">
                <div className="mb-2 text-xs font-medium text-[#9FB0C4]">
                  WebAPK Installation
                </div>
                <PWAInstallButton showInstalledState />
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
