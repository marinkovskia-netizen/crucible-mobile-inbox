import { GitHubConfig } from '../types';

const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';

function encodeRepoPath(filePath: string): string {
  return filePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function parseRetryAfterMs(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const seconds = Number(headerVal);
  if (!Number.isNaN(seconds) && seconds >= 0) {
    return Math.max(1000, Math.round(seconds * 1000));
  }
  const dateMs = Date.parse(headerVal);
  if (!Number.isNaN(dateMs)) {
    return Math.max(1000, dateMs - Date.now());
  }
  return undefined;
}

export interface RepoTestResult {
  ok: boolean;
  status: number;
  fullName?: string;
  isPrivate?: boolean;
  defaultBranch?: string;
  hasPush?: boolean;
  error?: string;
}

/**
 * Verifies repository access & permissions.push === true via GitHub REST API.
 * Strictly uses cache: 'no-store' and NEVER sends a Cache-Control request header.
 */
export async function testRepositoryConnection(
  config: Pick<GitHubConfig, 'owner' | 'repo' | 'token'>
): Promise<RepoTestResult> {
  if (!config.owner.trim() || !config.repo.trim() || !config.token.trim()) {
    return { ok: false, status: 0, error: 'Owner, repository, and Fine-Grained PAT are required.' };
  }

  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(
    config.owner.trim()
  )}/${encodeURIComponent(config.repo.trim())}`;

  try {
    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${config.token.trim()}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': GITHUB_API_VERSION,
      },
    });

    if (response.status === 401) {
      return {
        ok: false,
        status: 401,
        error: 'HTTP 401 Unauthorized — PAT is invalid or expired.',
      };
    }

    if (response.status === 404) {
      return {
        ok: false,
        status: 404,
        error: 'HTTP 404 Not Found — verify owner/repo and PAT repository scope.',
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: `GitHub API returned HTTP ${response.status}.`,
      };
    }

    const data = await response.json();
    const hasPush = Boolean(data?.permissions?.push === true);

    if (!hasPush) {
      return {
        ok: false,
        status: response.status,
        fullName: data?.full_name,
        isPrivate: Boolean(data?.private),
        defaultBranch: data?.default_branch,
        hasPush: false,
        error: 'Connected, but PAT lacks Contents: Read and Write (permissions.push !== true).',
      };
    }

    return {
      ok: true,
      status: response.status,
      fullName: data?.full_name,
      isPrivate: Boolean(data?.private),
      defaultBranch: data?.default_branch,
      hasPush: true,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Network error reaching api.github.com.',
    };
  }
}

export interface RawFileResult<T> {
  ok: boolean;
  status: number;
  notModified?: boolean;
  etag?: string;
  data?: T;
  error?: string;
}

/**
 * Reads a private file via GitHub Contents API using Accept: application/vnd.github.raw+json.
 * Supports conditional If-None-Match (304 Not Modified = 0 GitHub quota).
 * NEVER fetches raw.githubusercontent.com and NEVER sends Cache-Control request header.
 */
export async function fetchRawRepoJson<T>(
  config: Pick<GitHubConfig, 'owner' | 'repo' | 'branch' | 'token'>,
  filePath: string,
  etag?: string
): Promise<RawFileResult<T>> {
  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(
    config.owner.trim()
  )}/${encodeURIComponent(config.repo.trim())}/contents/${encodeRepoPath(
    filePath
  )}?ref=${encodeURIComponent(config.branch.trim() || 'main')}`;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.token.trim()}`,
    Accept: 'application/vnd.github.raw+json',
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
  };
  if (etag) {
    headers['If-None-Match'] = etag;
  }

  try {
    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers,
    });

    if (response.status === 304) {
      return {
        ok: true,
        status: 304,
        notModified: true,
        etag: response.headers.get('etag') || etag,
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error:
          response.status === 404
            ? `${filePath} not found on branch ${config.branch || 'main'}`
            : `HTTP ${response.status}`,
      };
    }

    const text = await response.text();
    const parsed = JSON.parse(text) as T;
    return {
      ok: true,
      status: response.status,
      etag: response.headers.get('etag') || undefined,
      data: parsed,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Failed to fetch file',
    };
  }
}

export interface PutFileResult {
  ok: boolean;
  status: number;
  idempotent?: boolean;
  retryAfterMs?: number;
  error?: string;
}

/**
 * Commits an immutable file via PUT /repos/{owner}/{repo}/contents/{path}.
 * On HTTP 422, probes GET /contents/{path} and treats 200 OK as idempotently synced.
 */
export async function putImmutableRepoFile(
  config: Pick<GitHubConfig, 'owner' | 'repo' | 'branch' | 'token'>,
  filePath: string,
  contentBase64: string,
  commitMessage: string
): Promise<PutFileResult> {
  const encodedPath = encodeRepoPath(filePath);
  const baseUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(
    config.owner.trim()
  )}/${encodeURIComponent(config.repo.trim())}/contents/${encodedPath}`;
  const branch = config.branch.trim() || 'main';

  try {
    const response = await fetch(baseUrl, {
      method: 'PUT',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${config.token.trim()}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': GITHUB_API_VERSION,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: commitMessage,
        content: contentBase64,
        branch,
      }),
    });

    if (response.ok) {
      return { ok: true, status: response.status };
    }

    // HTTP 422 on immutable PUT: probe GET to confirm if file was already committed
    if (response.status === 422) {
      const probeResp = await fetch(
        `${baseUrl}?ref=${encodeURIComponent(branch)}`,
        {
          method: 'GET',
          cache: 'no-store',
          headers: {
            Authorization: `Bearer ${config.token.trim()}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': GITHUB_API_VERSION,
          },
        }
      );

      if (probeResp.ok) {
        return { ok: true, status: 200, idempotent: true };
      }
    }

    let message = `HTTP ${response.status}`;
    try {
      const body = await response.json();
      if (body?.message) {
        message = `HTTP ${response.status}: ${body.message}`;
      }
    } catch {
      // ignore non-json error bodies
    }

    return {
      ok: false,
      status: response.status,
      retryAfterMs: parseRetryAfterMs(response.headers.get('Retry-After')),
      error: message,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Offline or network unreachable',
    };
  }
}
