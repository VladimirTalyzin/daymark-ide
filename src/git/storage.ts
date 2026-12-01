import type { GitHubUser } from './github';

const TOKEN_KEY = 'daymark.github.token.v1';
const USER_KEY = 'daymark.github.user.v1';

export interface RemoteConfig {
  owner: string;
  repo: string;
  branch: string;
}

export interface PendingCommit {
  sha: string;
  treeSha: string;
  parent?: string;
  message: string;
  createdAt: number;
  files: { path: string; status: 'added' | 'modified' | 'deleted' }[];
  /** Root commit used to replace a bootstrap commit on an empty repository. */
  force?: boolean;
  bootstrapSha?: string;
}

function readJson<T>(key: string): T | null {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) as T : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ }
}

/* ── Global GitHub access ─────────────────────────────────────────── */

export function loadToken(): string | undefined {
  try { return localStorage.getItem(TOKEN_KEY) || undefined; } catch { return undefined; }
}

export function saveToken(token: string): void {
  try { localStorage.setItem(TOKEN_KEY, token); } catch { /* ignore */ }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch { /* ignore */ }
}

export function loadCachedUser(): GitHubUser | null {
  return readJson<GitHubUser>(USER_KEY);
}

export function saveCachedUser(user: GitHubUser): void {
  writeJson(USER_KEY, user);
}

/* ── Per-project remote ───────────────────────────────────────────── */

function remoteKey(projectId: string): string {
  return `daymark.git.remote.${projectId}`;
}

export function loadRemote(projectId: string): RemoteConfig | null {
  const value = readJson<RemoteConfig>(remoteKey(projectId));
  if (!value?.owner || !value.repo) return null;
  return { owner: value.owner, repo: value.repo, branch: value.branch || '' };
}

export function saveRemote(projectId: string, remote: RemoteConfig): void {
  writeJson(remoteKey(projectId), remote);
}

export function clearRemote(projectId: string): void {
  try { localStorage.removeItem(remoteKey(projectId)); } catch { /* ignore */ }
}

/* ── Pending commits and staging ──────────────────────────────────── */

function repoKey(owner: string, repo: string, branch: string): string {
  return `${owner}/${repo}@${branch}`;
}

export function loadPending(owner: string, repo: string, branch: string): PendingCommit[] {
  const value = readJson<PendingCommit[]>(`daymark.git.pending.${repoKey(owner, repo, branch)}`);
  return Array.isArray(value) ? value.filter((item) => item?.sha && item.treeSha) : [];
}

export function savePending(owner: string, repo: string, branch: string, pending: PendingCommit[]): void {
  const key = `daymark.git.pending.${repoKey(owner, repo, branch)}`;
  if (pending.length) localStorage.setItem(key, JSON.stringify(pending));
  else localStorage.removeItem(key);
}

export function loadLegacyStaged(owner: string, repo: string, branch: string): string[] {
  const value = readJson<string[]>(`daymark.git.staged.${repoKey(owner, repo, branch)}`);
  return Array.isArray(value) ? value.filter((path) => typeof path === 'string') : [];
}

export function clearLegacyStaged(remote: RemoteConfig, paths?: ReadonlySet<string>): void {
  const { owner, repo, branch } = remote;
  const key = `daymark.git.staged.${repoKey(owner, repo, branch)}`;
  try {
    const remainder = paths ? loadLegacyStaged(owner, repo, branch).filter((path) => !paths.has(path)) : [];
    if (remainder.length) localStorage.setItem(key, JSON.stringify(remainder));
    else localStorage.removeItem(key);
  } catch { /* Leave the legacy selection available if it could not be updated. */ }
}

/* ── Working-copy overlay for GitHub projects ─────────────────────── */

type WorkingCopyOverlay = Record<string, string | null>;

function overlayKey(owner: string, repo: string, branch: string): string {
  return `daymark.git.overlay.v2.${repoKey(owner.toLowerCase(), repo.toLowerCase(), branch)}`;
}

export function loadOverlay(owner: string, repo: string, branch: string, legacyBranch?: string): WorkingCopyOverlay {
  const key = overlayKey(owner, repo, branch);
  const overlay = readJson<WorkingCopyOverlay>(key) ?? {};
  if (branch !== legacyBranch) return overlay;

  let legacyKey = `daymark.git.overlay.${owner}/${repo}`;
  let legacy = readJson<WorkingCopyOverlay>(legacyKey);
  try {
    if (!legacy && !Object.keys(overlay).length) {
      const legacyName = legacyKey.toLowerCase();
      for (let index = 0; index < localStorage.length; index++) {
        const candidate = localStorage.key(index);
        if (candidate?.toLowerCase() !== legacyName) continue;
        legacy = readJson<WorkingCopyOverlay>(candidate);
        if (!legacy) continue;
        legacyKey = candidate;
        break;
      }
    }
  } catch { return overlay; }
  if (!legacy) return overlay;
  const merged = { ...legacy, ...overlay };
  try {
    localStorage.setItem(key, JSON.stringify(merged));
    localStorage.removeItem(legacyKey);
  } catch { /* Preserve the legacy copy if migration cannot be saved. */ }
  return merged;
}

export function writeOverlay(owner: string, repo: string, branch: string, overlay: WorkingCopyOverlay): void {
  localStorage.setItem(overlayKey(owner, repo, branch), JSON.stringify(overlay));
}

export function clearOverlay(owner: string, repo: string, branch: string): void {
  try { localStorage.removeItem(overlayKey(owner, repo, branch)); } catch { /* ignore */ }
}
