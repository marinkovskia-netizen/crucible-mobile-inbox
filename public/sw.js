/* Crucible Mobile Inbox — Dependency-Free Service Worker */
const CACHE_NAME = 'crucible-shell-v2';
const DB_NAME = 'crucible-inbox-db';
const DB_VERSION = 1;

const getBasePath = () => new URL('./', self.registration.scope).pathname;
const resolveFromScope = (rel) => new URL(rel, self.registration.scope).toString();

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './pwa-192x192.png',
  './pwa-512x512.png',
  './pwa-maskable-192x192.png',
  './pwa-maskable-512x512.png',
  './apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          APP_SHELL_ASSETS.map((rel) =>
            cache.add(new Request(resolveFromScope(rel), { cache: 'reload' })).catch(() => undefined)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

function openCrucibleDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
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
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function storeSharedPayload(payload) {
  const db = await openCrucibleDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('shared_incoming', 'readwrite');
    tx.objectStore('shared_incoming').add(payload);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function handleShareTarget(request) {
  try {
    const formData = await request.formData();
    const title = String(formData.get('title') || '').trim();
    const text = String(formData.get('text') || '').trim();
    const url = String(formData.get('url') || '').trim();

    const files = [];
    for (const [, value] of formData.entries()) {
      if (value && typeof value === 'object' && 'size' in value && 'type' in value && value.size > 0) {
        files.push({
          name: value.name || 'shared-file',
          type: value.type || 'application/octet-stream',
          blob: value,
        });
      }
    }

    await storeSharedPayload({
      title,
      text,
      url,
      files,
      receivedAt: Date.now(),
    });
  } catch (err) {
    console.error('[SW] Failed to store shared payload:', err);
  }
  return Response.redirect(resolveFromScope('./?shared=1'), 303);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  const basePath = getBasePath();

  // 1. Web Share Target POST handler
  if (
    request.method === 'POST' &&
    url.origin === self.location.origin &&
    url.pathname === `${basePath}share-target`
  ) {
    event.respondWith(handleShareTarget(request));
    return;
  }

  // 2. NetworkOnly strictly for GitHub REST API
  if (url.origin === 'https://api.github.com') {
    event.respondWith(fetch(request));
    return;
  }

  // Only handle GET requests for caching
  if (request.method !== 'GET') {
    return;
  }

  // Skip Vite dev-server module endpoints so dev reloads stay fresh
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/@') ||
      url.pathname.startsWith('/src/') ||
      url.pathname.startsWith('/node_modules/'))
  ) {
    return;
  }

  // 3. CacheFirst for app shell assets & same-origin/font static assets
  const isSameOrigin = url.origin === self.location.origin;
  const isFontOrigin =
    url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com';

  if (isSameOrigin || isFontOrigin) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const isRootShell =
          isSameOrigin &&
          (url.pathname === basePath || url.pathname === `${basePath}index.html`);
        const matchOptions = isRootShell ? { ignoreSearch: true } : undefined;
        const cached = await cache.match(request, matchOptions);
        if (cached) {
          return cached;
        }
        try {
          const networkResp = await fetch(request);
          if (networkResp && (networkResp.status === 200 || networkResp.type === 'opaque')) {
            cache.put(request, networkResp.clone()).catch(() => undefined);
          }
          return networkResp;
        } catch {
          if (request.mode === 'navigate') {
            const shell =
              (await cache.match(resolveFromScope('./index.html'))) ||
              (await cache.match(resolveFromScope('./')));
            if (shell) return shell;
          }
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        }
      })()
    );
  }
});

/* Background Sync — sequential GitHub outbox drain when window clients are closed */
function bytesToBase64(bytes) {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, i + CHUNK);
    let chunkStr = '';
    for (let j = 0; j < slice.length; j++) {
      chunkStr += String.fromCharCode(slice[j]);
    }
    binary += chunkStr;
  }
  return btoa(binary);
}

function encodeTextBase64(text) {
  const encoder = new TextEncoder();
  return bytesToBase64(encoder.encode(text));
}

async function encodeBlobBase64(blob) {
  const buf = await blob.arrayBuffer();
  return bytesToBase64(new Uint8Array(buf));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function dbGet(db, storeName, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function dbGetAll(db, storeName) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function dbPut(db, storeName, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function dbDelete(db, storeName, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function swPutGithubFile(config, filePath, contentBase64, message) {
  const encodedPath = filePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const url = `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(
    config.repo
  )}/contents/${encodedPath}`;

  const resp = await fetch(url, {
    method: 'PUT',
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${config.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message,
      content: contentBase64,
      branch: config.branch || 'main',
    }),
  });

  if (resp.ok) return { ok: true, status: resp.status };

  if (resp.status === 422) {
    const probe = await fetch(
      `${url}?ref=${encodeURIComponent(config.branch || 'main')}`,
      {
        method: 'GET',
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${config.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      }
    );
    if (probe.ok) {
      return { ok: true, status: 200, idempotent: true };
    }
  }

  return { ok: false, status: resp.status };
}

async function drainOutboxInSW() {
  const db = await openCrucibleDB();
  try {
    const config = await dbGet(db, 'settings', 'github_config');
    const authState = await dbGet(db, 'settings', 'auth_state');
    if (!config || !config.owner || !config.repo || !config.token || authState?.patExpired) {
      return;
    }

    const items = await dbGetAll(db, 'outbox');
    items.sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));

    let lastPutAt = 0;
    const waitThrottle = async () => {
      const elapsed = Date.now() - lastPutAt;
      if (lastPutAt > 0 && elapsed < 1050) {
        await sleep(1050 - elapsed);
      }
    };

    for (const item of items) {
      // Upload media first
      let aborted = false;
      for (let i = 0; i < (item.attachments || []).length; i++) {
        const att = item.attachments[i];
        if (att.uploaded) continue;
        await waitThrottle();
        const b64 = await encodeBlobBase64(att.blob);
        const res = await swPutGithubFile(
          config,
          att.path,
          b64,
          `inbox: add media ${att.path}`
        );
        lastPutAt = Date.now();
        if (!res.ok) {
          if (res.status === 401) {
            await dbPut(db, 'settings', {
              id: 'auth_state',
              patExpired: true,
              message: 'GitHub PAT expired — open Settings to update',
            });
          } else {
            item.status = 'failed';
            item.lastHttpStatus = res.status;
            item.attempts = (item.attempts || 0) + 1;
            await dbPut(db, 'outbox', item);
          }
          aborted = true;
          break;
        }
        att.uploaded = true;
        await dbPut(db, 'outbox', item);
      }

      if (aborted) break;

      // Upload pending JSON
      await waitThrottle();
      const jsonPath = `inbox/pending/${item.ts}-${item.id}.json`;
      const payload = {
        schema_version: 1,
        id: item.id,
        created_at: item.created_at,
        source_device: 'android-pwa',
        game: item.game,
        category: item.category,
        urgency: item.urgency,
        text: item.text,
        attachments: (item.attachments || []).map((a) => {
          const entry = {
            path: a.path,
            kind: a.kind,
            mime_type: a.mime_type,
            bytes: a.bytes,
          };
          if (typeof a.width === 'number') entry.width = a.width;
          if (typeof a.height === 'number') entry.height = a.height;
          if (typeof a.duration_sec === 'number') entry.duration_sec = a.duration_sec;
          return entry;
        }),
        transcription_status: item.transcription_status,
      };

      const jsonRes = await swPutGithubFile(
        config,
        jsonPath,
        encodeTextBase64(JSON.stringify(payload, null, 2)),
        `inbox: drop ${item.game}/${item.category} (${item.id})`
      );
      lastPutAt = Date.now();

      if (!jsonRes.ok) {
        if (jsonRes.status === 401) {
          await dbPut(db, 'settings', {
            id: 'auth_state',
            patExpired: true,
            message: 'GitHub PAT expired — open Settings to update',
          });
        } else {
          item.status = 'failed';
          item.lastHttpStatus = jsonRes.status;
          item.attempts = (item.attempts || 0) + 1;
          await dbPut(db, 'outbox', item);
        }
        break;
      }

      await dbPut(db, 'synced_history', {
        id: item.id,
        created_at: item.created_at,
        syncedAt: Date.now(),
        game: item.game,
        category: item.category,
        urgency: item.urgency,
        text: item.text,
        attachmentCount: (item.attachments || []).length,
        jsonPath,
        mediaPaths: (item.attachments || []).map((a) => a.path),
      });
      await dbDelete(db, 'outbox', item.id);
    }
  } finally {
    db.close();
  }
}

self.addEventListener('sync', (event) => {
  if (event.tag === 'crucible-outbox-sync') {
    event.waitUntil(
      (async () => {
        const allClients = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        if (allClients.length > 0) {
          allClients.forEach((client) =>
            client.postMessage({ type: 'CRUCIBLE_SYNC_REQUEST' })
          );
        } else {
          await drainOutboxInSW();
        }
      })()
    );
  }
});
