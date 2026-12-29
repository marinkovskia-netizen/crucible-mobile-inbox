import {
  AuthStateRecord,
  DEFAULT_GAMES,
  GitHubConfig,
  OutboxDrop,
  SharedIncomingPayload,
  StudioConfig,
  StudioSnapshotRecord,
  SyncedDropRecord,
} from '../types';

const DB_NAME = 'crucible-inbox-db';
const DB_VERSION = 1;
const MAX_SYNCED_HISTORY = 20;

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('outbox')) {
        const outbox = db.createObjectStore('outbox', { keyPath: 'id' });
        outbox.createIndex('createdAt', 'created_at', { unique: false });
      }
      if (!db.objectStoreNames.contains('synced_history')) {
        const history = db.createObjectStore('synced_history', { keyPath: 'id' });
        history.createIndex('syncedAt', 'syncedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('shared_incoming')) {
        db.createObjectStore('shared_incoming', { keyPath: 'id', autoIncrement: true });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });
  return dbPromise;
}

async function getSetting<T>(id: string): Promise<T | undefined> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('settings', 'readonly');
    const req = tx.objectStore('settings').get(id);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function putSetting<T extends { id: string }>(record: T): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('settings', 'readwrite');
    tx.objectStore('settings').put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getGitHubConfig(): Promise<GitHubConfig> {
  const saved = await getSetting<GitHubConfig>('github_config');
  return (
    saved || {
      id: 'github_config',
      owner: '',
      repo: 'crucible-inbox',
      branch: 'main',
      token: '',
      expiresAt: '',
    }
  );
}

export async function saveGitHubConfig(
  cfg: Omit<GitHubConfig, 'id'>
): Promise<GitHubConfig> {
  const record: GitHubConfig = {
    id: 'github_config',
    owner: cfg.owner.trim(),
    repo: cfg.repo.trim() || 'crucible-inbox',
    branch: cfg.branch.trim() || 'main',
    token: cfg.token.trim(),
    expiresAt: cfg.expiresAt?.trim() || '',
  };
  await putSetting(record);
  return record;
}

export async function getStudioConfig(): Promise<StudioConfig> {
  const saved = await getSetting<StudioConfig>('studio_config');
  if (saved && Array.isArray(saved.games) && saved.games.length > 0) {
    return saved;
  }
  return {
    id: 'studio_config',
    games: [...DEFAULT_GAMES],
    source: 'default',
  };
}

export async function saveStudioConfig(
  games: string[],
  source: StudioConfig['source'] = 'custom',
  etag?: string
): Promise<StudioConfig> {
  const cleaned = Array.from(
    new Set(games.map((g) => g.trim().toLowerCase()).filter(Boolean))
  );
  const record: StudioConfig = {
    id: 'studio_config',
    games: cleaned.length > 0 ? cleaned : [...DEFAULT_GAMES],
    updatedAt: Date.now(),
    etag,
    source,
  };
  await putSetting(record);
  return record;
}

export async function getStudioSnapshot(): Promise<StudioSnapshotRecord | undefined> {
  return getSetting<StudioSnapshotRecord>('studio_snapshot');
}

export async function saveStudioSnapshot(
  data: StudioSnapshotRecord['data'],
  etag?: string
): Promise<StudioSnapshotRecord> {
  const record: StudioSnapshotRecord = {
    id: 'studio_snapshot',
    data,
    etag,
    fetchedAt: Date.now(),
  };
  await putSetting(record);
  return record;
}

export async function getAuthState(): Promise<AuthStateRecord> {
  const saved = await getSetting<AuthStateRecord>('auth_state');
  return saved || { id: 'auth_state', patExpired: false };
}

export async function saveAuthState(
  patExpired: boolean,
  message?: string
): Promise<AuthStateRecord> {
  const record: AuthStateRecord = {
    id: 'auth_state',
    patExpired,
    message,
  };
  await putSetting(record);
  return record;
}

/** Atomically persist a drop + compressed Blobs into the outbox store */
export async function enqueueOutboxDrop(drop: OutboxDrop): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').put(drop);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllOutboxDrops(): Promise<OutboxDrop[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('outbox', 'readonly');
    const req = tx.objectStore('outbox').getAll();
    req.onsuccess = () => {
      const items = (req.result as OutboxDrop[]) || [];
      items.sort((a, b) => a.created_at.localeCompare(b.created_at));
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function updateOutboxDrop(drop: OutboxDrop): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').put(drop);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteOutboxDrop(id: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function markDropSynced(
  record: SyncedDropRecord,
  outboxId: string
): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['outbox', 'synced_history'], 'readwrite');
    const outboxStore = tx.objectStore('outbox');
    const historyStore = tx.objectStore('synced_history');

    outboxStore.delete(outboxId);
    historyStore.put(record);

    const allReq = historyStore.getAll();
    allReq.onsuccess = () => {
      const items = (allReq.result as SyncedDropRecord[]) || [];
      if (items.length > MAX_SYNCED_HISTORY) {
        items.sort((a, b) => b.syncedAt - a.syncedAt);
        const toPrune = items.slice(MAX_SYNCED_HISTORY);
        for (const old of toPrune) {
          historyStore.delete(old.id);
        }
      }
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getSyncedHistory(): Promise<SyncedDropRecord[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('synced_history', 'readonly');
    const req = tx.objectStore('synced_history').getAll();
    req.onsuccess = () => {
      const items = (req.result as SyncedDropRecord[]) || [];
      items.sort((a, b) => b.syncedAt - a.syncedAt);
      resolve(items.slice(0, MAX_SYNCED_HISTORY));
    };
    req.onerror = () => reject(req.error);
  });
}

export async function consumeSharedIncoming(): Promise<SharedIncomingPayload[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('shared_incoming', 'readwrite');
    const store = tx.objectStore('shared_incoming');
    const req = store.getAll();
    let results: SharedIncomingPayload[] = [];
    req.onsuccess = () => {
      results = (req.result as SharedIncomingPayload[]) || [];
      if (results.length > 0) {
        store.clear();
      }
    };
    tx.oncomplete = () => resolve(results);
    tx.onerror = () => reject(tx.error);
  });
}

export interface StoragePersistenceStatus {
  supported: boolean;
  persisted: boolean;
  usageBytes?: number;
  quotaBytes?: number;
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return false;
  }
  try {
    const already = await navigator.storage.persisted?.();
    if (already) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function getStorageStatus(): Promise<StoragePersistenceStatus> {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { supported: false, persisted: false };
  }
  try {
    const persisted = (await navigator.storage.persisted?.()) ?? false;
    const estimate = await navigator.storage.estimate?.();
    return {
      supported: Boolean(navigator.storage.persist),
      persisted,
      usageBytes: estimate?.usage,
      quotaBytes: estimate?.quota,
    };
  } catch {
    return { supported: false, persisted: false };
  }
}
