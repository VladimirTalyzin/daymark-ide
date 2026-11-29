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
  writeJson(`daymark.git.pending.${repoKey(owner, repo, branch)}`, pending);
}

export function loadStaged(owner: string, repo: string, branch: string): string[] {
  const value = readJson<string[]>(`daymark.git.staged.${repoKey(owner, repo, branch)}`);
  return Array.isArray(value) ? value.filter((path) => typeof path === 'string') : [];
}

export function saveStaged(owner: string, repo: string, branch: string, staged: Iterable<string>): void {
  writeJson(`daymark.git.staged.${repoKey(owner, repo, branch)}`, [...staged]);
}

/* ── Working-copy overlay for GitHub projects ─────────────────────── */

function overlayKey(owner: string, repo: string): string {
  return `daymark.git.overlay.${owner}/${repo}`;
}

export function loadOverlay(owner: string, repo: string): Record<string, string> {
  const value = readJson<Record<string, string>>(overlayKey(owner, repo));
  return value && typeof value === 'object' ? value : {};
}

export function writeOverlay(owner: string, repo: string, overlay: Record<string, string>): void {
  writeJson(overlayKey(owner, repo), overlay);
}

export function clearOverlay(owner: string, repo: string): void {
  try { localStorage.removeItem(overlayKey(owner, repo)); } catch { /* ignore */ }
}
