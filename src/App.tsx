import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertOctagon,
  Layers,
  PenLine,
  Settings as SettingsIcon,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  AuthStateRecord,
  DEFAULT_GAMES,
  DraftAttachment,
  DropCategory,
  GitHubConfig,
  OutboxAttachment,
  OutboxDrop,
  StudioConfig,
  StudioSnapshotData,
  StudioSnapshotRecord,
  SyncedDropRecord,
  TabId,
} from './types';
import {
  consumeSharedIncoming,
  deleteOutboxDrop,
  enqueueOutboxDrop,
  getAllOutboxDrops,
  getAuthState,
  getGitHubConfig,
  getStorageStatus,
  getStudioConfig,
  getStudioSnapshot,
  getSyncedHistory,
  requestPersistentStorage,
  saveAuthState,
  saveGitHubConfig,
  saveStudioConfig,
  saveStudioSnapshot,
  StoragePersistenceStatus,
} from './lib/db';
import { formatUtcSlug, generateDropId, mimeToExtension } from './lib/encoding';
import { fetchRawRepoJson } from './lib/github';
import { processAudioBlob, processImageBlob } from './lib/media';
import { outboxSync, registerBackgroundSync } from './lib/outboxSync';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { CaptureScreen } from './components/CaptureScreen';
import { QueuePulseScreen } from './components/QueuePulseScreen';
import { SettingsScreen } from './components/SettingsScreen';
import { PWAInstallButton } from './components/PWAInstallButton';

const LAST_GAME_STORAGE_KEY = 'crucible_last_game';

function readInitialGame(): string {
  try {
    const saved = localStorage.getItem(LAST_GAME_STORAGE_KEY);
    return saved && saved.trim() ? saved.trim().toLowerCase() : DEFAULT_GAMES[0];
  } catch {
    return DEFAULT_GAMES[0];
  }
}

export default function App() {
  const isOnline = useOnlineStatus();

  const [activeTab, setActiveTab] = useState<TabId>('capture');

  // Persisted state hydrated from IndexedDB
  const [githubConfig, setGithubConfig] = useState<GitHubConfig>({
    id: 'github_config',
    owner: '',
    repo: 'crucible-inbox',
    branch: 'main',
    token: '',
    expiresAt: '',
  });
  const [studioConfig, setStudioConfig] = useState<StudioConfig>({
    id: 'studio_config',
    games: [...DEFAULT_GAMES],
    source: 'default',
  });
  const [snapshot, setSnapshot] = useState<StudioSnapshotRecord | undefined>(undefined);
  const [authState, setAuthState] = useState<AuthStateRecord>({
    id: 'auth_state',
    patExpired: false,
  });
  const [outbox, setOutbox] = useState<OutboxDrop[]>([]);
  const [syncedHistory, setSyncedHistory] = useState<SyncedDropRecord[]>([]);
  const [isDraining, setIsDraining] = useState(false);
  const [storageStatus, setStorageStatus] = useState<StoragePersistenceStatus>({
    supported: false,
    persisted: false,
  });

  // Capture form draft state
  const [selectedGame, setSelectedGame] = useState<string>(readInitialGame);
  const [selectedCategory, setSelectedCategory] = useState<DropCategory>('idea');
  const [urgent, setUrgent] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [draftAttachments, setDraftAttachments] = useState<DraftAttachment[]>([]);
  const [submittingDrop, setSubmittingDrop] = useState(false);

  // Pulse refresh & transient toast state
  const [refreshingPulse, setRefreshingPulse] = useState(false);
  const [pulseError, setPulseError] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  const refreshLocalState = useCallback(async () => {
    const [box, hist, auth, storage] = await Promise.all([
      getAllOutboxDrops(),
      getSyncedHistory(),
      getAuthState(),
      getStorageStatus(),
    ]);
    setOutbox(box);
    setSyncedHistory(hist);
    setAuthState(auth);
    setStorageStatus(storage);
    setIsDraining(outboxSync.getDrainingState());
  }, []);

  const hydrateRemoteStudioConfig = useCallback(
    async (cfg: Pick<GitHubConfig, 'owner' | 'repo' | 'branch' | 'token'>) => {
      if (!cfg.owner || !cfg.repo || !cfg.token) return false;
      const existingCfg = await getStudioConfig();
      const res = await fetchRawRepoJson<{ games?: unknown }>(
        cfg,
        'config/studio-config.json',
        existingCfg.source === 'remote' ? existingCfg.etag : undefined
      );
      if (res.status === 401) {
        await saveAuthState(true, 'GitHub PAT expired — open Settings to update');
        setAuthState({
          id: 'auth_state',
          patExpired: true,
          message: 'GitHub PAT expired — open Settings to update',
        });
        return false;
      }
      if (res.notModified) {
        return true;
      }
      if (res.ok && res.data && Array.isArray(res.data.games)) {
        const remoteGames = res.data.games
          .map((g) => (typeof g === 'string' ? g : (g as { id?: string; slug?: string })?.slug || (g as { id?: string })?.id || ''))
          .filter(Boolean);
        if (remoteGames.length > 0) {
          const saved = await saveStudioConfig(remoteGames, 'remote', res.etag);
          setStudioConfig(saved);
          return true;
        }
      }
      return false;
    },
    []
  );

  // Initial hydration + Web Share Target consumption
  useEffect(() => {
    let mounted = true;

    const boot = async () => {
      const [ghCfg, stCfg, snap, auth, box, hist, storage] = await Promise.all([
        getGitHubConfig(),
        getStudioConfig(),
        getStudioSnapshot(),
        getAuthState(),
        getAllOutboxDrops(),
        getSyncedHistory(),
        getStorageStatus(),
      ]);

      if (!mounted) return;
      setGithubConfig(ghCfg);
      setStudioConfig(stCfg);
      setSnapshot(snap);
      setAuthState(auth);
      setOutbox(box);
      setSyncedHistory(hist);
      setStorageStatus(storage);

      // Ensure selectedGame exists in current game list
      setSelectedGame((prev) =>
        stCfg.games.includes(prev) ? prev : stCfg.games[0] || DEFAULT_GAMES[0]
      );

      // Consume any incoming Web Share Target payloads stored by sw.js
      const sharedPayloads = await consumeSharedIncoming();
      if (mounted && sharedPayloads.length > 0) {
        const textParts: string[] = [];
        const importedAttachments: DraftAttachment[] = [];

        for (const payload of sharedPayloads) {
          const pieces = [payload.title, payload.text, payload.url].filter(Boolean);
          if (pieces.length > 0) {
            textParts.push(pieces.join('\n'));
          }
          for (const file of payload.files || []) {
            try {
              if (file.type.startsWith('image/')) {
                importedAttachments.push(await processImageBlob(file.blob, file.name));
              } else if (file.type.startsWith('audio/')) {
                importedAttachments.push(
                  await processAudioBlob(file.blob, undefined, file.name)
                );
              }
            } catch {
              // Skip oversized or corrupt shared files gracefully
            }
          }
        }

        if (textParts.length > 0) {
          setDraftText((prev) =>
            prev.trim() ? `${prev.trim()}\n\n${textParts.join('\n\n')}` : textParts.join('\n\n')
          );
        }
        if (importedAttachments.length > 0) {
          setDraftAttachments((prev) => [...prev, ...importedAttachments]);
        }

        setActiveTab('capture');
        showToast('Imported shared item into Capture');

        if (window.location.search.includes('shared=1')) {
          window.history.replaceState({}, '', import.meta.env.BASE_URL || '/');
        }
      }

      // Kick off outbox drain if pending items exist and online
      if (box.length > 0 && navigator.onLine && ghCfg.token && !auth.patExpired) {
        void outboxSync.drain(false);
      }
    };

    void boot();

    const unsubscribe = outboxSync.subscribe(() => {
      void refreshLocalState();
    });

    const onOnline = () => {
      void outboxSync.drain(true);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refreshLocalState();
        void outboxSync.drain(false);
      }
    };

    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'CRUCIBLE_SYNC_REQUEST') {
        void outboxSync.drain(true);
      }
    };

    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    navigator.serviceWorker?.addEventListener('message', onSwMessage);

    return () => {
      mounted = false;
      unsubscribe();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      navigator.serviceWorker?.removeEventListener('message', onSwMessage);
    };
  }, [refreshLocalState, showToast]);

  // Keep a lightweight countdown tick when failed items have a pending retry timer
  useEffect(() => {
    const hasPendingTimer = outbox.some(
      (item) => item.status === 'failed' && item.nextRetryAt && item.nextRetryAt > Date.now()
    );
    if (!hasPendingTimer) return;
    const id = window.setInterval(() => {
      setOutbox((prev) => [...prev]);
    }, 1000);
    return () => window.clearInterval(id);
  }, [outbox]);

  const handleSelectGame = (game: string) => {
    setSelectedGame(game);
    try {
      localStorage.setItem(LAST_GAME_STORAGE_KEY, game);
    } catch {
      // ignore storage quota error
    }
  };

  const handleAddAttachments = (items: DraftAttachment[]) => {
    setDraftAttachments((prev) => [...prev, ...items]);
  };

  const handleReplaceAttachment = (localId: string, replacement: DraftAttachment) => {
    setDraftAttachments((prev) =>
      prev.map((a) => {
        if (a.localId === localId) {
          URL.revokeObjectURL(a.previewUrl);
          return replacement;
        }
        return a;
      })
    );
  };

  const handleRemoveAttachment = (localId: string) => {
    setDraftAttachments((prev) => {
      const target = prev.find((a) => a.localId === localId);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((a) => a.localId !== localId);
    });
  };

  const handleSubmitDrop = async () => {
    const trimmed = draftText.trim();
    if (!trimmed && draftAttachments.length === 0) return;

    setSubmittingDrop(true);
    try {
      const now = new Date();
      const id = generateDropId();
      const ts = formatUtcSlug(now);
      const created_at = now.toISOString();

      const outboxAttachments: OutboxAttachment[] = draftAttachments.map((att, idx) => {
        const ext = mimeToExtension(att.mime_type);
        const path = `inbox/media/${ts}-${id}-${idx}.${ext}`;
        return {
          idx,
          path,
          kind: att.kind,
          mime_type: att.mime_type,
          bytes: att.bytes,
          width: att.width,
          height: att.height,
          duration_sec: att.duration_sec,
          blob: att.blob,
          uploaded: false,
        };
      });

      const hasAudio = outboxAttachments.some((a) => a.kind === 'audio');

      const drop: OutboxDrop = {
        id,
        ts,
        created_at,
        source_device: 'android-pwa',
        game: selectedGame,
        category: selectedCategory,
        urgency: urgent ? 'urgent' : 'normal',
        text: trimmed,
        attachments: outboxAttachments,
        transcription_status: hasAudio ? 'pending' : 'none',
        status: 'queued',
        attempts: 0,
      };

      // Atomically persist to IndexedDB BEFORE clearing the form
      await enqueueOutboxDrop(drop);

      // Revoke draft preview URLs and clear form immediately for rapid follow-up drops
      draftAttachments.forEach((a) => URL.revokeObjectURL(a.previewUrl));
      setDraftText('');
      setDraftAttachments([]);
      setUrgent(false);

      // Request persistent storage on first drop
      if (!storageStatus.persisted) {
        await requestPersistentStorage();
      }

      await refreshLocalState();
      void registerBackgroundSync();

      const isConfigured = Boolean(
        githubConfig.owner && githubConfig.repo && githubConfig.token
      );
      if (isConfigured && isOnline && !authState.patExpired) {
        showToast('Dropped · syncing to GitHub');
        void outboxSync.drain(false);
      } else if (!isOnline) {
        showToast('Saved offline in IndexedDB outbox');
      } else {
        showToast('Saved to local outbox');
      }
    } finally {
      setSubmittingDrop(false);
    }
  };

  const handleSaveGitHubConfig = async (cfg: Omit<GitHubConfig, 'id'>) => {
    const saved = await saveGitHubConfig(cfg);
    setGithubConfig(saved);

    // Updating token clears 401 paused banner and allows sync to resume
    if (authState.patExpired && saved.token) {
      const cleared = await saveAuthState(false);
      setAuthState(cleared);
      if (navigator.onLine) {
        void outboxSync.drain(true);
      }
    }
  };

  const handleConnectionVerified = async () => {
    if (authState.patExpired) {
      const cleared = await saveAuthState(false);
      setAuthState(cleared);
    }
    void outboxSync.drain(true);
  };

  const handleSaveGames = async (nextGames: string[]) => {
    const saved = await saveStudioConfig(nextGames, 'custom');
    setStudioConfig(saved);
    if (!saved.games.includes(selectedGame)) {
      handleSelectGame(saved.games[0]);
    }
  };

  const handleRefreshPulse = async () => {
    if (!githubConfig.owner || !githubConfig.repo || !githubConfig.token) {
      setPulseError('Configure your GitHub repository and PAT in Settings first.');
      return;
    }

    setRefreshingPulse(true);
    setPulseError(null);
    try {
      // Pull both studio-snapshot.json (ETag 304 cached) and studio-config.json sequentially
      const snapRes = await fetchRawRepoJson<StudioSnapshotData>(
        githubConfig,
        'state/studio-snapshot.json',
        snapshot?.etag
      );

      if (snapRes.status === 401) {
        const nextAuth = await saveAuthState(
          true,
          'GitHub PAT expired — open Settings to update'
        );
        setAuthState(nextAuth);
        return;
      }

      if (snapRes.notModified && snapshot) {
        const refreshed = await saveStudioSnapshot(snapshot.data, snapRes.etag || snapshot.etag);
        setSnapshot(refreshed);
        showToast('Studio Pulse up to date (304 · 0 quota)');
      } else if (snapRes.ok && snapRes.data) {
        const saved = await saveStudioSnapshot(snapRes.data, snapRes.etag);
        setSnapshot(saved);
        showToast('Studio Pulse updated');
      } else if (snapRes.status === 404) {
        setPulseError(
          `state/studio-snapshot.json was not found on ${githubConfig.owner}/${githubConfig.repo}@${githubConfig.branch}. Crucible Desktop writes this snapshot automatically.`
        );
      } else {
        setPulseError(snapRes.error || 'Could not refresh Studio Pulse.');
      }

      // Also silently refresh studio-config.json if present
      await hydrateRemoteStudioConfig(githubConfig);
    } finally {
      setRefreshingPulse(false);
    }
  };

  const handleDeleteOutboxDrop = async (id: string) => {
    await deleteOutboxDrop(id);
    await refreshLocalState();
    showToast('Removed drop from outbox');
  };

  const handleRequestPersistence = async () => {
    const granted = await requestPersistentStorage();
    const updated = await getStorageStatus();
    setStorageStatus(updated);
    showToast(
      granted
        ? 'Persistent storage granted'
        : 'Browser kept best-effort storage (install PWA to elevate)'
    );
  };

  const repoConfigured = Boolean(
    githubConfig.owner && githubConfig.repo && githubConfig.token
  );

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#0B1117] text-[#E6EDF3] pt-safe">
      {/* Non-dismissible 401 PAT Expired Top Banner */}
      {authState.patExpired && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-[#F87171]/45 bg-[#3A141A] px-3.5 py-2.5 text-xs font-medium text-[#FEE2E2]"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertOctagon className="h-4 w-4 shrink-0 text-[#F87171]" />
            <span className="truncate">
              GitHub PAT expired — open Settings to update
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className="min-h-[34px] rounded-lg bg-[#F87171] px-3 text-xs font-bold text-[#1A070A] whitespace-nowrap shrink-0"
          >
            Open Settings
          </button>
        </div>
      )}

      {/* Compact Single-Row Top Bar */}
      <header className="flex min-h-[52px] shrink-0 items-center justify-between gap-2 border-b border-[#1D2B38] bg-[#0B1117]/95 px-3 backdrop-blur-md lg:px-6">
        {/* Left: Connectivity Status + Pending Outbox Counter */}
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
              isOnline
                ? 'border-[#223242] bg-[#131D26] text-[#D7E2EE]'
                : 'border-[#FB923C]/45 bg-[#2A1D12] text-[#FDBA74]'
            }`}
            aria-live="polite"
          >
            {isOnline ? (
              <Wifi className="h-3.5 w-3.5 text-[#9BF2FF]" />
            ) : (
              <WifiOff className="h-3.5 w-3.5 text-[#FB923C]" />
            )}
            <span>{isOnline ? 'Online' : 'Offline'}</span>
          </div>

          {outbox.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('queue')}
              className="inline-flex min-h-[30px] items-center gap-1 rounded-full border border-[#9BF2FF]/40 bg-[#9BF2FF]/15 px-2.5 font-mono text-xs font-semibold tabular-nums text-[#9BF2FF] whitespace-nowrap shrink-0"
              title="Pending outbox items"
            >
              <span>{outbox.length}</span>
              <span className="hidden sm:inline font-sans font-medium">pending</span>
            </button>
          )}
        </div>

        {/* Right: Tab Switcher (Capture | Queue & Pulse | Settings) + Optional Install */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="hidden sm:block">
            <PWAInstallButton compact />
          </div>

          <nav
            className="flex items-center gap-0.5 rounded-xl bg-[#131D26] p-1"
            aria-label="Primary views"
          >
            <button
              type="button"
              onClick={() => setActiveTab('capture')}
              aria-current={activeTab === 'capture' ? 'page' : undefined}
              className={`flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 sm:px-3 ${
                activeTab === 'capture'
                  ? 'bg-[#1F3140] text-[#9BF2FF]'
                  : 'text-[#8B9BB0] hover:text-[#E6EDF3]'
              }`}
            >
              <PenLine className="h-3.5 w-3.5" />
              <span>Capture</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('queue')}
              aria-current={activeTab === 'queue' ? 'page' : undefined}
              className={`flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 sm:px-3 ${
                activeTab === 'queue'
                  ? 'bg-[#1F3140] text-[#9BF2FF]'
                  : 'text-[#8B9BB0] hover:text-[#E6EDF3]'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Queue &amp; Pulse</span>
              <span className="sm:hidden">Queue</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              aria-current={activeTab === 'settings' ? 'page' : undefined}
              aria-label="Settings"
              className={`flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 sm:px-3 ${
                activeTab === 'settings'
                  ? 'bg-[#1F3140] text-[#9BF2FF]'
                  : 'text-[#8B9BB0] hover:text-[#E6EDF3]'
              }`}
            >
              <SettingsIcon className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Settings</span>
            </button>
          </nav>
        </div>
      </header>

      {/* Active Screen Viewport */}
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === 'capture' && (
          <CaptureScreen
            games={studioConfig.games}
            selectedGame={selectedGame}
            onSelectGame={handleSelectGame}
            selectedCategory={selectedCategory}
            onSelectCategory={setSelectedCategory}
            urgent={urgent}
            onToggleUrgent={() => setUrgent((u) => !u)}
            text={draftText}
            onTextChange={setDraftText}
            attachments={draftAttachments}
            onAddAttachments={handleAddAttachments}
            onReplaceAttachment={handleReplaceAttachment}
            onRemoveAttachment={handleRemoveAttachment}
            onSubmitDrop={handleSubmitDrop}
            submitting={submittingDrop}
            repoConfigured={repoConfigured}
            outbox={outbox}
            syncedHistory={syncedHistory}
            onOpenQueue={() => setActiveTab('queue')}
            onOpenSettings={() => setActiveTab('settings')}
          />
        )}

        {activeTab === 'queue' && (
          <QueuePulseScreen
            outbox={outbox}
            syncedHistory={syncedHistory}
            snapshot={snapshot}
            games={studioConfig.games}
            isOnline={isOnline}
            isDraining={isDraining}
            repoConfigured={repoConfigured}
            patExpired={authState.patExpired}
            refreshingPulse={refreshingPulse}
            pulseError={pulseError}
            onSyncNow={() => void outboxSync.drain(true)}
            onRetryDrop={(id) => void outboxSync.retryDrop(id)}
            onDeleteDrop={(id) => void handleDeleteOutboxDrop(id)}
            onRefreshPulse={() => void handleRefreshPulse()}
            onOpenSettings={() => setActiveTab('settings')}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsScreen
            githubConfig={githubConfig}
            games={studioConfig.games}
            gamesSource={studioConfig.source}
            storageStatus={storageStatus}
            onSaveGitHubConfig={handleSaveGitHubConfig}
            onSaveGames={handleSaveGames}
            onHydrateRemoteConfig={hydrateRemoteStudioConfig}
            onRequestPersistence={handleRequestPersistence}
            onConnectionVerified={handleConnectionVerified}
          />
        )}
      </main>

      {/* Subtle transient feedback toast */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed left-1/2 top-16 z-40 -translate-x-1/2 rounded-xl border border-[#9BF2FF]/35 bg-[#131D26]/95 px-4 py-2 text-xs font-medium text-[#E6EDF3] shadow-xl backdrop-blur-md"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
