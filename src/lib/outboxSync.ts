import {
  CommittedDropSchema,
  OutboxDrop,
  SyncedDropRecord,
} from '../types';
import {
  getAllOutboxDrops,
  getAuthState,
  getGitHubConfig,
  markDropSynced,
  saveAuthState,
  updateOutboxDrop,
} from './db';
import { encodeBlobBase64, encodeTextBase64 } from './encoding';
import { putImmutableRepoFile } from './github';

const MIN_PUT_INTERVAL_MS = 1050; // >= 1,000 ms between PUT calls to prevent 409 races
const BACKOFF_SCHEDULE_MS = [2000, 5000, 15000, 45000];

type SyncListener = () => void;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeJitteredBackoff(attemptIndex: number, retryAfterMs?: number): number {
  if (typeof retryAfterMs === 'number' && retryAfterMs > 0) {
    return retryAfterMs;
  }
  const base =
    BACKOFF_SCHEDULE_MS[Math.min(attemptIndex, BACKOFF_SCHEDULE_MS.length - 1)];
  const jitter = base * (Math.random() * 0.4 - 0.2); // +-20% jitter
  return Math.max(1500, Math.round(base + jitter));
}

export async function registerBackgroundSync(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const syncReg = reg as ServiceWorkerRegistration & {
      sync?: { register: (tag: string) => Promise<void> };
    };
    if (syncReg.sync) {
      await syncReg.sync.register('crucible-outbox-sync');
    }
  } catch {
    // Background Sync may be unavailable on desktop Safari / Firefox; in-app auto-resume covers it
  }
}

class SequentialOutboxEngine {
  private isDraining = false;
  private lastPutCompletedAt = 0;
  private retryTimer: number | null = null;
  private listeners = new Set<SyncListener>();

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    this.listeners.forEach((fn) => fn());
  }

  getDrainingState(): boolean {
    return this.isDraining;
  }

  private clearRetryTimer() {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private scheduleRetry(delayMs: number) {
    this.clearRetryTimer();
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      void this.drain(false);
    }, delayMs);
  }

  private async waitPutThrottle() {
    if (this.lastPutCompletedAt === 0) return;
    const elapsed = Date.now() - this.lastPutCompletedAt;
    if (elapsed < MIN_PUT_INTERVAL_MS) {
      await sleep(MIN_PUT_INTERVAL_MS - elapsed);
    }
  }

  /**
   * Drains the IndexedDB outbox strictly sequentially (concurrency = 1).
   * If forceImmediate is true, ignores backoff timers (used by Sync Now / Retry / online resume).
   */
  async drain(forceImmediate = false): Promise<void> {
    if (this.isDraining) return;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      void registerBackgroundSync();
      return;
    }

    const authState = await getAuthState();
    if (authState.patExpired) {
      return;
    }

    const config = await getGitHubConfig();
    if (!config.owner || !config.repo || !config.token) {
      return;
    }

    const allDrops = await getAllOutboxDrops();
    if (allDrops.length === 0) {
      this.clearRetryTimer();
      return;
    }

    this.isDraining = true;
    this.clearRetryTimer();
    this.emit();

    let earliestPendingRetry: number | null = null;

    try {
      for (const drop of allDrops) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          void registerBackgroundSync();
          break;
        }

        if (
          !forceImmediate &&
          drop.nextRetryAt &&
          drop.nextRetryAt > Date.now()
        ) {
          if (earliestPendingRetry === null || drop.nextRetryAt < earliestPendingRetry) {
            earliestPendingRetry = drop.nextRetryAt;
          }
          continue;
        }

        const currentDrop: OutboxDrop = {
          ...drop,
          status: 'uploading',
          progressText:
            drop.attachments.length > 0
              ? `Preparing ${drop.attachments.length} attachment${drop.attachments.length > 1 ? 's' : ''}...`
              : 'Committing drop JSON...',
          nextRetryAt: undefined,
        };
        await updateOutboxDrop(currentDrop);
        this.emit();

        // Step 1: Upload all media attachments strictly sequentially FIRST
        let stepFailed = false;
        let patExpiredTriggered = false;

        for (let i = 0; i < currentDrop.attachments.length; i++) {
          const att = currentDrop.attachments[i];
          if (att.uploaded) continue;

          currentDrop.progressText = `Uploading media ${i + 1}/${currentDrop.attachments.length}...`;
          await updateOutboxDrop(currentDrop);
          this.emit();

          await this.waitPutThrottle();
          const b64 = await encodeBlobBase64(att.blob);
          const mediaRes = await putImmutableRepoFile(
            config,
            att.path,
            b64,
            `inbox: media ${att.path}`
          );
          this.lastPutCompletedAt = Date.now();

          if (!mediaRes.ok) {
            if (mediaRes.status === 401) {
              patExpiredTriggered = true;
              await this.handleUnauthorized(currentDrop);
            } else {
              const nextAt = await this.handleTransientFailure(
                currentDrop,
                mediaRes.status,
                mediaRes.error || 'Media upload failed',
                mediaRes.retryAfterMs
              );
              if (earliestPendingRetry === null || nextAt < earliestPendingRetry) {
                earliestPendingRetry = nextAt;
              }
            }
            stepFailed = true;
            break;
          }

          currentDrop.attachments[i] = { ...att, uploaded: true };
          await updateOutboxDrop(currentDrop);
          this.emit();
        }

        if (patExpiredTriggered) {
          break;
        }
        if (stepFailed) {
          // Preserve strict sequential ordering — pause queue until retry
          break;
        }

        // Step 2: Only after all media succeed, PUT inbox/pending/{ts}-{id}.json
        currentDrop.progressText = 'Committing drop JSON...';
        await updateOutboxDrop(currentDrop);
        this.emit();

        const jsonPath = `inbox/pending/${currentDrop.ts}-${currentDrop.id}.json`;
        const committedSchema: CommittedDropSchema = {
          schema_version: 1,
          id: currentDrop.id,
          created_at: currentDrop.created_at,
          source_device: 'android-pwa',
          game: currentDrop.game,
          category: currentDrop.category,
          urgency: currentDrop.urgency,
          text: currentDrop.text,
          attachments: currentDrop.attachments.map((att) => {
            const meta: CommittedDropSchema['attachments'][number] = {
              path: att.path,
              kind: att.kind,
              mime_type: att.mime_type,
              bytes: att.bytes,
            };
            if (typeof att.width === 'number') meta.width = att.width;
            if (typeof att.height === 'number') meta.height = att.height;
            if (typeof att.duration_sec === 'number') meta.duration_sec = att.duration_sec;
            return meta;
          }),
          transcription_status: currentDrop.transcription_status,
        };

        await this.waitPutThrottle();
        const jsonBase64 = encodeTextBase64(JSON.stringify(committedSchema, null, 2));
        const jsonRes = await putImmutableRepoFile(
          config,
          jsonPath,
          jsonBase64,
          `inbox: ${currentDrop.game}/${currentDrop.category} (${currentDrop.id})`
        );
        this.lastPutCompletedAt = Date.now();

        if (!jsonRes.ok) {
          if (jsonRes.status === 401) {
            await this.handleUnauthorized(currentDrop);
          } else {
            const nextAt = await this.handleTransientFailure(
              currentDrop,
              jsonRes.status,
              jsonRes.error || 'JSON commit failed',
              jsonRes.retryAfterMs
            );
            if (earliestPendingRetry === null || nextAt < earliestPendingRetry) {
              earliestPendingRetry = nextAt;
            }
          }
          break;
        }

        // Success: atomically move to synced_history (keeps last 20) & remove from outbox
        const syncedRecord: SyncedDropRecord = {
          id: currentDrop.id,
          created_at: currentDrop.created_at,
          syncedAt: Date.now(),
          game: currentDrop.game,
          category: currentDrop.category,
          urgency: currentDrop.urgency,
          text: currentDrop.text,
          attachmentCount: currentDrop.attachments.length,
          jsonPath,
          mediaPaths: currentDrop.attachments.map((a) => a.path),
        };
        await markDropSynced(syncedRecord, currentDrop.id);
        this.emit();
      }
    } finally {
      this.isDraining = false;
      this.emit();

      if (earliestPendingRetry !== null) {
        const delay = Math.max(1500, earliestPendingRetry - Date.now());
        this.scheduleRetry(delay);
        void registerBackgroundSync();
      }
    }
  }

  private async handleUnauthorized(drop: OutboxDrop): Promise<void> {
    // Pause outbox & preserve all unsent drops cleanly in IndexedDB
    await saveAuthState(true, 'GitHub PAT expired — open Settings to update');
    const pausedDrop: OutboxDrop = {
      ...drop,
      status: 'failed',
      progressText: undefined,
      lastHttpStatus: 401,
      lastError: 'HTTP 401 Unauthorized — paused until PAT is updated',
      nextRetryAt: undefined,
    };
    await updateOutboxDrop(pausedDrop);
    this.clearRetryTimer();
    this.emit();
  }

  private async handleTransientFailure(
    drop: OutboxDrop,
    status: number,
    error: string,
    retryAfterMs?: number
  ): Promise<number> {
    const attemptIndex = drop.attempts || 0;
    const delayMs = computeJitteredBackoff(attemptIndex, retryAfterMs);
    const nextRetryAt = Date.now() + delayMs;

    const updated: OutboxDrop = {
      ...drop,
      status: 'failed',
      progressText: undefined,
      attempts: attemptIndex + 1,
      lastHttpStatus: status || undefined,
      lastError: error,
      nextRetryAt,
    };
    await updateOutboxDrop(updated);
    this.emit();
    return nextRetryAt;
  }

  async retryDrop(id: string): Promise<void> {
    const all = await getAllOutboxDrops();
    const target = all.find((d) => d.id === id);
    if (!target) return;
    await updateOutboxDrop({
      ...target,
      status: 'queued',
      nextRetryAt: undefined,
      lastError: undefined,
      lastHttpStatus: undefined,
      progressText: undefined,
    });
    this.emit();
    void this.drain(true);
  }
}

export const outboxSync = new SequentialOutboxEngine();
