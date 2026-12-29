import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  OutboxDrop,
  StudioSnapshotRecord,
  SyncedDropRecord,
} from '../types';
import { formatRelativeTime } from '../lib/encoding';

interface QueuePulseScreenProps {
  outbox: OutboxDrop[];
  syncedHistory: SyncedDropRecord[];
  snapshot?: StudioSnapshotRecord;
  games: string[];
  isOnline: boolean;
  isDraining: boolean;
  repoConfigured: boolean;
  patExpired: boolean;
  refreshingPulse: boolean;
  pulseError: string | null;
  onSyncNow: () => void;
  onRetryDrop: (id: string) => void;
  onDeleteDrop: (id: string) => void;
  onRefreshPulse: () => void;
  onOpenSettings: () => void;
}

export const QueuePulseScreen: React.FC<QueuePulseScreenProps> = ({
  outbox,
  syncedHistory,
  snapshot,
  games,
  isOnline,
  isDraining,
  repoConfigured,
  patExpired,
  refreshingPulse,
  pulseError,
  onSyncNow,
  onRetryDrop,
  onDeleteDrop,
  onRefreshPulse,
  onOpenSettings,
}) => {
  const [pulseGameFilter, setPulseGameFilter] = useState<string>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const sprintName =
    snapshot?.data?.active_sprint?.name || snapshot?.data?.sprint_name || '';

  const sprintTasks = useMemo(() => {
    const all =
      snapshot?.data?.active_sprint?.tasks || snapshot?.data?.sprint_tasks || [];
    if (pulseGameFilter === 'all') return all;
    return all.filter((t) => t.game.toLowerCase() === pulseGameFilter.toLowerCase());
  }, [snapshot, pulseGameFilter]);

  const pendingMedia = useMemo(() => {
    const d = snapshot?.data;
    if (!d) return [];
    const combined = [
      ...(d.pending_assets || []).map((i) => ({
        ...i,
        kind: (i.kind || i.type || 'art') as 'art' | 'audio',
        status: i.status || 'pending',
      })),
      ...(d.pending_media || []).map((i) => ({
        ...i,
        kind: (i.kind || i.type || 'art') as 'art' | 'audio',
        status: i.status || 'pending',
      })),
      ...(d.pending_art || []).map((i) => ({ ...i, kind: 'art' as const, status: i.status || 'pending' })),
      ...(d.pending_audio || []).map((i) => ({ ...i, kind: 'audio' as const, status: i.status || 'pending' })),
    ];
    if (pulseGameFilter === 'all') return combined;
    return combined.filter(
      (item) => item.game.toLowerCase() === pulseGameFilter.toLowerCase()
    );
  }, [snapshot, pulseGameFilter]);

  const pulseGames = useMemo(() => {
    const set = new Set<string>(games);
    const tasks =
      snapshot?.data?.active_sprint?.tasks || snapshot?.data?.sprint_tasks || [];
    tasks.forEach((t) => {
      if (t.game) set.add(t.game.toLowerCase());
    });
    return Array.from(set);
  }, [games, snapshot]);

  const triageUnread =
    snapshot?.data?.inbox_triage?.unread_count ??
    snapshot?.data?.inbox_triage?.unread ??
    0;
  const triageUrgent =
    snapshot?.data?.inbox_triage?.urgent_count ??
    snapshot?.data?.inbox_triage?.urgent ??
    0;

  return (
    <div className="mx-auto w-full max-w-6xl flex-1 overflow-y-auto px-4 py-4 pb-10 lg:px-6 lg:py-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* TOP / LEFT SECTION: IndexedDB Outbox + Last 20 Synced */}
        <section className="space-y-5 lg:col-span-6">
          <div className="rounded-2xl border border-[#223242] bg-[#131D26] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#E6EDF3]">
                  Outbox Queue
                </h2>
                <p className="mt-0.5 text-xs text-[#8B9BB0] tabular-nums">
                  {outbox.length === 0
                    ? '0 pending drops'
                    : `${outbox.length} pending drop${outbox.length === 1 ? '' : 's'} · sequential commit`}
                </p>
              </div>

              <button
                type="button"
                onClick={onSyncNow}
                disabled={
                  !isOnline ||
                  isDraining ||
                  outbox.length === 0 ||
                  !repoConfigured ||
                  patExpired
                }
                className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#9BF2FF] px-3.5 text-xs font-bold text-[#0B1117] transition-transform active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <UploadCloud className={`h-4 w-4 ${isDraining ? 'animate-pulse' : ''}`} />
                <span>{isDraining ? 'Syncing...' : 'Sync Now'}</span>
              </button>
            </div>

            {!repoConfigured && outbox.length > 0 && (
              <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-[#FB923C]/35 bg-[#241A12] px-3.5 py-2.5 text-xs text-[#FDBA74]">
                <span>Drops are safely stored in IndexedDB. Add your GitHub PAT to sync.</span>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="font-semibold text-[#9BF2FF] hover:underline whitespace-nowrap shrink-0"
                >
                  Settings
                </button>
              </div>
            )}

            {outbox.length === 0 ? (
              <div className="mt-4 rounded-xl border border-dashed border-[#223242] bg-[#0B1117]/60 px-4 py-6 text-center">
                <CheckCircle2 className="mx-auto h-6 w-6 text-[#9BF2FF]/75" />
                <p className="mt-2 text-sm font-medium text-[#E6EDF3]">
                  All drops synced
                </p>
                <p className="mt-1 text-xs text-[#8B9BB0]">
                  New drops are stored atomically in IndexedDB before uploading.
                </p>
              </div>
            ) : (
              <ul className="mt-4 divide-y divide-[#1D2B38]">
                {outbox.map((item) => {
                  const retryInSec =
                    item.nextRetryAt && item.nextRetryAt > Date.now()
                      ? Math.ceil((item.nextRetryAt - Date.now()) / 1000)
                      : null;

                  return (
                    <li key={item.id} className="py-3.5 first:pt-0 last:pb-0">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8B9BB0]">
                            <span className="font-semibold text-[#E6EDF3]">{item.game}</span>
                            <span aria-hidden="true">·</span>
                            <span className="capitalize">{item.category}</span>
                            {item.urgency === 'urgent' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 font-semibold text-[#FB923C]">
                                  <AlertTriangle className="h-3 w-3" />
                                  Urgent
                                </span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[11px] tabular-nums">
                              {formatRelativeTime(item.created_at)}
                            </span>
                          </div>

                          <p className="mt-1.5 text-sm leading-snug text-[#E6EDF3]">
                            {item.text || '(Media-only drop)'}
                          </p>

                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                            {item.attachments.length > 0 && (
                              <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-[#8B9BB0]">
                                <Paperclip className="h-3 w-3" />
                                {item.attachments.length} file{item.attachments.length > 1 ? 's' : ''}
                              </span>
                            )}

                            {item.status === 'uploading' && (
                              <span className="font-medium text-[#9BF2FF]">
                                {item.progressText || 'Uploading...'}
                              </span>
                            )}

                            {item.status === 'queued' && (
                              <span className="inline-flex items-center gap-1 text-[#8B9BB0]">
                                <Clock className="h-3 w-3" />
                                Queued
                              </span>
                            )}

                            {item.status === 'failed' && (
                              <span className="font-mono text-[11px] text-[#FCA5A5]">
                                Failed
                                {item.lastHttpStatus ? ` · HTTP ${item.lastHttpStatus}` : ' · Offline'}
                                {retryInSec ? ` · retry in ${retryInSec}s` : ''}
                              </span>
                            )}
                          </div>

                          {item.status === 'failed' && item.lastError && (
                            <p className="mt-1 text-xs text-[#FCA5A5]/85">
                              {item.lastError}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => onRetryDrop(item.id)}
                            disabled={item.status === 'uploading' || patExpired || !repoConfigured}
                            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[#223242] bg-[#0B1117] text-[#9BF2FF] transition-colors hover:bg-[#1A2734] disabled:opacity-35"
                            aria-label="Retry drop"
                            title="Retry now"
                          >
                            <RotateCcw className="h-4 w-4" />
                          </button>

                          {confirmDeleteId === item.id ? (
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteDrop(item.id);
                                setConfirmDeleteId(null);
                              }}
                              className="flex min-h-[40px] items-center rounded-xl bg-[#7F1D1D] px-2.5 text-xs font-semibold text-white whitespace-nowrap shrink-0"
                            >
                              Delete?
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(item.id)}
                              disabled={item.status === 'uploading'}
                              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[#223242] bg-[#0B1117] text-[#8B9BB0] transition-colors hover:border-[#F87171]/50 hover:text-[#FCA5A5] disabled:opacity-35"
                              aria-label="Delete queued drop"
                              title="Delete"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Last 20 Synced Items */}
          <div className="rounded-2xl border border-[#223242] bg-[#131D26] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#E6EDF3]">
                Synced History
              </h2>
              <span className="font-mono text-xs tabular-nums text-[#8B9BB0]">
                Last {syncedHistory.length} / 20
              </span>
            </div>

            {syncedHistory.length === 0 ? (
              <p className="mt-3 text-sm text-[#8B9BB0]">
                No drops synced from this device yet.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-[#1D2B38]">
                {syncedHistory.map((item) => (
                  <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#8B9BB0]">
                      <div className="flex items-center gap-2 truncate">
                        <span className="font-semibold text-[#E6EDF3]">{item.game}</span>
                        <span aria-hidden="true">·</span>
                        <span className="capitalize">{item.category}</span>
                        {item.urgency === 'urgent' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-[#FB923C]">Urgent</span>
                          </>
                        )}
                        {item.attachmentCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {item.attachmentCount} media
                            </span>
                          </>
                        )}
                      </div>
                      <span className="font-mono text-[11px] tabular-nums shrink-0">
                        {formatRelativeTime(item.syncedAt)}
                      </span>
                    </div>

                    <p className="mt-1 line-clamp-2 text-sm text-[#D1DBE6]">
                      {item.text || '(Media-only drop)'}
                    </p>
                    <p className="mt-1 truncate font-mono text-[11px] text-[#607388]">
                      {item.jsonPath}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* BOTTOM / RIGHT SECTION: Offline-Cached Read-Only Studio Pulse */}
        <section className="space-y-5 lg:col-span-6">
          <div className="rounded-2xl border border-[#223242] bg-[#131D26] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#E6EDF3]">
                  Studio Pulse
                </h2>
                <p className="mt-0.5 text-xs text-[#8B9BB0]">
                  {snapshot?.fetchedAt
                    ? `Cached ${formatRelativeTime(snapshot.fetchedAt)} · state/studio-snapshot.json`
                    : 'Offline read-only snapshot · state/studio-snapshot.json'}
                </p>
              </div>

              <button
                type="button"
                onClick={onRefreshPulse}
                disabled={refreshingPulse || !isOnline || !repoConfigured || patExpired}
                className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#223242] bg-[#0B1117] px-3.5 text-xs font-semibold text-[#E6EDF3] transition-colors hover:border-[#9BF2FF]/50 hover:text-[#9BF2FF] disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshingPulse ? 'animate-spin' : ''}`} />
                <span>{refreshingPulse ? 'Pulling...' : 'Refresh'}</span>
              </button>
            </div>

            {pulseError && (
              <div className="mt-3 rounded-xl border border-[#223242] bg-[#0B1117] px-3.5 py-2.5 text-xs text-[#9FB0C4]">
                {pulseError}
              </div>
            )}

            {/* Pinned INBOX-TRIAGE summary */}
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-[#1E2D3B] bg-[#0E161E] p-3.5">
                <div className="text-xs font-medium text-[#8B9BB0]">
                  INBOX-TRIAGE Unread
                </div>
                <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#E6EDF3]">
                  {triageUnread}
                </div>
              </div>

              <div className="rounded-xl border border-[#1E2D3B] bg-[#0E161E] p-3.5">
                <div className="text-xs font-medium text-[#8B9BB0]">
                  INBOX-TRIAGE Urgent
                </div>
                <div
                  className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                    triageUrgent > 0 ? 'text-[#FB923C]' : 'text-[#E6EDF3]'
                  }`}
                >
                  {triageUrgent}
                </div>
              </div>
            </div>

            {/* Game filter bar for Sprint Tasks & Pending Media */}
            <div className="mt-5 flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              <button
                type="button"
                onClick={() => setPulseGameFilter('all')}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  pulseGameFilter === 'all'
                    ? 'bg-[#1D3140] text-[#9BF2FF] ring-1 ring-[#9BF2FF]/45'
                    : 'bg-[#0B1117] text-[#8B9BB0] hover:text-[#E6EDF3]'
                }`}
              >
                All Games
              </button>
              {pulseGames.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setPulseGameFilter(g)}
                  className={`min-h-[36px] rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    pulseGameFilter === g
                      ? 'bg-[#1D3140] text-[#9BF2FF] ring-1 ring-[#9BF2FF]/45'
                      : 'bg-[#0B1117] text-[#8B9BB0] hover:text-[#E6EDF3]'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>

            {!snapshot ? (
              <div className="mt-4 rounded-xl border border-dashed border-[#223242] bg-[#0B1117]/60 p-5 text-center">
                <p className="text-sm font-medium text-[#E6EDF3]">
                  No studio snapshot cached yet
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#8B9BB0]">
                  Configure your private inbox repo in Settings, then tap Refresh to fetch{' '}
                  <span className="font-mono text-[#9FB0C4]">state/studio-snapshot.json</span>{' '}
                  and <span className="font-mono text-[#9FB0C4]">config/studio-config.json</span>.
                </p>
              </div>
            ) : (
              <>
                {/* Active Sprint Tasks */}
                <div className="mt-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#E6EDF3]">
                      Active Sprint Tasks
                      {sprintName ? ` · ${sprintName}` : ''}
                    </h3>
                    <span className="font-mono text-xs tabular-nums text-[#8B9BB0]">
                      {sprintTasks.length}
                    </span>
                  </div>

                  {sprintTasks.length === 0 ? (
                    <p className="mt-2 text-xs text-[#8B9BB0]">
                      No active sprint tasks for this filter.
                    </p>
                  ) : (
                    <ul className="mt-2.5 divide-y divide-[#1D2B38]">
                      {sprintTasks.map((task) => (
                        <li key={task.id} className="py-2.5 first:pt-0 last:pb-0">
                          <div className="text-sm font-medium text-[#E6EDF3]">
                            {task.title}
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-xs text-[#8B9BB0]">
                            <span>{task.game}</span>
                            <span aria-hidden="true">·</span>
                            <span>{task.status}</span>
                            {task.priority && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span
                                  className={
                                    task.priority.toLowerCase() === 'urgent' ||
                                    task.priority.toLowerCase() === 'high'
                                      ? 'text-[#FB923C]'
                                      : ''
                                  }
                                >
                                  {task.priority}
                                </span>
                              </>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Pending Art & Audio Items */}
                <div className="mt-6 border-t border-[#1D2B38] pt-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#E6EDF3]">
                      Pending Art &amp; Audio
                    </h3>
                    <span className="font-mono text-xs tabular-nums text-[#8B9BB0]">
                      {pendingMedia.length}
                    </span>
                  </div>

                  {pendingMedia.length === 0 ? (
                    <p className="mt-2 text-xs text-[#8B9BB0]">
                      No pending art or audio requests in this snapshot.
                    </p>
                  ) : (
                    <ul className="mt-2.5 divide-y divide-[#1D2B38]">
                      {pendingMedia.map((media) => (
                        <li key={media.id} className="py-2.5 first:pt-0 last:pb-0">
                          <div className="text-sm font-medium text-[#E6EDF3]">
                            {media.title}
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-xs text-[#8B9BB0]">
                            <span className="capitalize text-[#9BF2FF]">{media.kind}</span>
                            <span aria-hidden="true">·</span>
                            <span>{media.game}</span>
                            <span aria-hidden="true">·</span>
                            <span>{media.status}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
