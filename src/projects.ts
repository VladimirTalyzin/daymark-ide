import demoData from './data/demo.json';
import type { FileNode, ProjectKind, ProjectMeta, ProjectSource } from './types';
import { basename, extname, formatBytes } from './dom';
import { loadOverlay, writeOverlay } from './git/storage';
import { t } from './i18n';

const DEMO_FILES = demoData as Record<string, string>;
const DEMO_EDITS_KEY = 'daymark.demo.edits.v1';
const RECENTS_KEY = 'daymark.projects.v1';

const BINARY_EXT = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'avif', 'pdf', 'zip', 'gz', 'tar',
  'woff', 'woff2', 'ttf', 'otf', 'mp3', 'mp4', 'mov', 'wav', 'wasm', 'exe', 'dmg',
  'class', 'jar', 'so', 'dylib', 'dll', 'sqlite', 'db',
]);
const HEAVY_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.nuxt', 'target', 'venv', '.venv',
  '__pycache__', '.cache', 'coverage', '.idea', '.vscode', 'Pods', 'DerivedData',
]);

export function isProbablyText(path: string): boolean {
  return !BINARY_EXT.has(extname(path));
}

export function buildTree(paths: string[]): FileNode {
  const root: FileNode = { name: '', path: '', kind: 'dir', children: [] };
  const nodes = new Map<string, FileNode>();
  for (const raw of paths) {
    const clean = raw.replace(/^\/+/, '').replace(/\/+$/, '');
    if (!clean) continue;
    const parts = clean.split('/');
    let cursor = root;
    let path = '';
    for (const [index, part] of parts.entries()) {
      if (!cursor.children) break;
      path = index === 0 ? part : `${path}/${part}`;
      const isFile = index === parts.length - 1;
      let child = nodes.get(path);
      if (!child) {
        child = { name: part, path, kind: isFile ? 'file' : 'dir', ...(isFile ? {} : { children: [] }) };
        cursor.children.push(child);
        nodes.set(path, child);
      }
      cursor = child;
    }
  }
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  const sort = (node: FileNode) => {
    node.children?.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      return collator.compare(a.name, b.name);
    });
    node.children?.forEach(sort);
  };
  sort(root);
  return root;
}

function flattenFiles(node: FileNode, out: string[] = []): string[] {
  if (node.kind === 'file') out.push(node.path);
  node.children?.forEach((child) => flattenFiles(child, out));
  return out;
}

function idFor(meta: { kind: ProjectKind; name: string; owner?: string; repo?: string }): string {
  if (meta.kind === 'demo') return 'demo:daymark';
  if (meta.kind === 'github' && meta.owner && meta.repo) return `github:${meta.owner}/${meta.repo}`;
  return `local:${meta.name}`;
}

function readDemoEdits(): Record<string, string> {
  try {
    const raw = localStorage.getItem(DEMO_EDITS_KEY);
    return raw ? JSON.parse(raw) as Record<string, string> : {};
  } catch {
    return {};
  }
}

function saveDemoEdits(edits: Record<string, string>): void {
  try { localStorage.setItem(DEMO_EDITS_KEY, JSON.stringify(edits)); } catch { /* quota */ }
}

export function createDemoProject(): ProjectSource {
  const edits = readDemoEdits();
  const content = new Map<string, string>(Object.entries({ ...DEMO_FILES, ...edits }));
  const tree = buildTree([...content.keys()]);
  const project: ProjectSource = {
    id: 'demo:daymark',
    name: t('projects.demoName'),
    kind: 'demo',
    branch: 'main',
    description: t('projects.demoDescription'),
    color: '#5eead4',
    tree,
    files: flattenFiles(tree),
    async readFile(path) {
      const value = content.get(path);
      if (value === undefined) throw new Error(t('error.fileNotFound', { path }));
      return value;
    },
    async writeFile(path, value) {
      content.set(path, value);
      const current = readDemoEdits();
      current[path] = value;
      saveDemoEdits(current);
      refreshDemoProject(project, content);
    },
    async createFile(path, value) {
      if (content.has(path)) return this.writeFile?.(path, value);
      await this.writeFile?.(path, value);
    },
  };
  return project;
}

function refreshDemoProject(project: ProjectSource, content: Map<string, string>): void {
  project.tree = buildTree([...content.keys()]);
  project.files = flattenFiles(project.tree);
}

/* ── Local folder (File System Access API) ─────────────────────────── */

type AnyDirHandle = {
  name: string;
  kind: 'directory';
  values(): AsyncIterableIterator<AnyHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<AnyFileHandle>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<AnyDirHandle>;
  queryPermission?(opts: { mode: string }): Promise<PermissionState>;
  requestPermission?(opts: { mode: string }): Promise<PermissionState>;
};
type AnyFileHandle = {
  name: string;
  kind: 'file';
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
  queryPermission?(opts: { mode: string }): Promise<PermissionState>;
  requestPermission?(opts: { mode: string }): Promise<PermissionState>;
};
type AnyHandle = AnyDirHandle | AnyFileHandle;

declare global {
  interface Window {
    showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<AnyDirHandle>;
  }
}

export async function createLocalProject(): Promise<ProjectSource> {
  if (!window.showDirectoryPicker) {
    throw new Error(t('error.folderUnsupported'));
  }
  const root = await window.showDirectoryPicker({ mode: 'readwrite' });
  const project = await indexLocalProject(root);
  try {
    await localFolderRequest('readwrite', (store) => store.put(root, project.id));
  } catch { /* folder can still be used in this session */ }
  return project;
}

async function localFolderRequest<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('daymark-local-projects', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('folders');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('folders', mode);
      const request = run(transaction.objectStore('folders'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

async function indexLocalProject(root: AnyDirHandle): Promise<ProjectSource> {
  const handles = new Map<string, AnyFileHandle>();
  const paths: string[] = [];

  async function walk(dir: AnyDirHandle, prefix: string): Promise<void> {
    for await (const handle of dir.values()) {
      if (handle.name.startsWith('.') && handle.name !== '.env.example') continue;
      const path = prefix ? `${prefix}/${handle.name}` : handle.name;
      if (handle.kind === 'directory') {
        if (HEAVY_DIRS.has(handle.name)) continue;
        await walk(handle, path);
      } else if (isProbablyText(path)) {
        handles.set(path, handle);
        paths.push(path);
      }
    }
  }

  await walk(root, '');
  const tree = buildTree(paths);
  const project: ProjectSource = {
    id: idFor({ kind: 'local', name: root.name }),
    name: root.name,
    kind: 'local',
    branch: 'local',
    description: t('projects.localFolder', { count: paths.length }),
    color: '#f2cc60',
    tree,
    files: flattenFiles(tree),
    readOnly: false,
    localDirectory: root,
    async readFile(path) {
      const handle = handles.get(path);
      if (!handle) throw new Error(t('error.fileUnavailable', { path }));
      const file = await handle.getFile();
      if (file.size > 2 * 1024 * 1024) throw new Error(t('error.fileTooLarge', { size: formatBytes(file.size) }));
      return file.text();
    },
    async writeFile(path, value) {
      const handle = handles.get(path);
      if (!handle) throw new Error(t('error.fileNotFound', { path }));
      if (handle.requestPermission) {
        const permission = await handle.requestPermission({ mode: 'readwrite' });
        if (permission !== 'granted') throw new Error(t('error.writeDenied'));
      }
      const writable = await handle.createWritable();
      await writable.write(value);
      await writable.close();
      refreshLocalProject(project, paths);
    },
    async createFile(path, value) {
      const parts = path.split('/').filter(Boolean);
      const name = parts.pop();
      if (!name) throw new Error(t('error.fileNotFound', { path }));
      let dir = root;
      for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
      const handle = await dir.getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      await writable.write(value);
      await writable.close();
      handles.set(path, handle);
      if (!paths.includes(path)) paths.push(path);
      refreshLocalProject(project, paths);
    },
  };
  return project;
}

function refreshLocalProject(project: ProjectSource, paths: string[]): void {
  project.tree = buildTree(paths);
  project.files = flattenFiles(project.tree);
}

/* ── GitHub (public read, optional token in session) ───────────────── */

interface GitHubProjectLocation { owner: string; repo: string; branch?: string }

export function parseGitHubInput(input: string): GitHubProjectLocation {
  let value = input.trim();
  if (!value) throw new Error(t('error.repoRequired'));
  value = value.replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
  const parts = value.split('/').filter(Boolean);
  if (parts.length < 2) throw new Error(t('error.repoInvalid'));
  let branch: string | undefined;
  if (parts[2] === 'tree' && parts[3]) branch = parts.slice(3).join('/');
  return { owner: parts[0], repo: parts[1].replace(/\.git$/i, ''), branch };
}

function githubHeaders(token?: string): HeadersInit {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function githubError(response: Response): Promise<Error> {
  let detail = `${response.status} ${response.statusText}`;
  try {
    const data = await response.json() as { message?: string };
    if (data.message) detail = data.message;
  } catch { /* ignore */ }
  if (response.status === 403 && /rate limit/i.test(detail)) {
    return new Error(t('error.rateLimit'));
  }
  if (response.status === 404) return new Error(t('error.repoNotFound'));
  return new Error(`GitHub: ${detail}`);
}

export async function createGitHubProject(input: string | GitHubProjectLocation, token?: string): Promise<ProjectSource> {
  const parsed = typeof input === 'string' ? parseGitHubInput(input) : input;
  const headers = githubHeaders(token);
  const infoResponse = await fetch(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}`, { headers });
  if (!infoResponse.ok) throw await githubError(infoResponse);
  const info = await infoResponse.json() as {
    name: string; full_name: string; default_branch: string; description?: string; private: boolean;
  };
  const branch = parsed.branch || info.default_branch;
  const treeResponse = await fetch(
    `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    { headers },
  );
  if (!treeResponse.ok) throw await githubError(treeResponse);
  const treeData = await treeResponse.json() as {
    tree: { path: string; type: string; sha: string; size?: number }[];
    truncated: boolean;
  };
  const blobs = new Map<string, string>();
  const paths: string[] = [];
  for (const item of treeData.tree) {
    if (item.type !== 'blob') continue;
    if (!isProbablyText(item.path)) continue;
    if (paths.length >= 2500) break;
    blobs.set(item.path, item.sha);
    paths.push(item.path);
  }
  const overlay = loadOverlay(parsed.owner, parsed.repo);
  for (const path of Object.keys(overlay)) {
    if (isProbablyText(path) && !paths.includes(path)) paths.push(path);
  }
  const tree = buildTree(paths);
  const cache = new Map<string, string>();
  const project: ProjectSource = {
    id: idFor({ kind: 'github', name: info.name, owner: parsed.owner, repo: parsed.repo }),
    name: info.full_name,
    kind: 'github',
    branch,
    description: t('projects.githubDescription'),
    owner: parsed.owner,
    repo: parsed.repo,
    color: '#8b7cf6',
    tree,
    files: flattenFiles(tree),
    readOnly: false,
    async readFile(path, signal) {
      signal?.throwIfAborted();
      const local = overlay[path];
      if (local !== undefined) return local;
      const cached = cache.get(path);
      if (cached !== undefined) return cached;
      const sha = blobs.get(path);
      if (!sha) throw new Error(t('error.fileNotFound', { path }));
      const response = await fetch(
        `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/git/blobs/${sha}`,
        { headers, signal },
      );
      if (!response.ok) throw await githubError(response);
      const data = await response.json() as { content: string; encoding: string };
      const binary = atob(data.content.replace(/\n/g, ''));
      const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
      const text = new TextDecoder('utf-8').decode(bytes);
      if (text.length > 1_500_000) throw new Error(t('error.fileTooLargeEditor'));
      cache.set(path, text);
      return text;
    },
    async writeFile(path, value) {
      overlay[path] = value;
      writeOverlay(parsed.owner, parsed.repo, overlay);
      cache.set(path, value);
      if (!project.files.includes(path)) {
        project.files = [...project.files, path];
        project.tree = buildTree(project.files);
      }
    },
    async createFile(path, value) {
      await this.writeFile?.(path, value);
    },
    modifiedPaths() {
      return new Set(Object.keys(overlay));
    },
  };
  return project;
}

/* ── Recents ───────────────────────────────────────────────────────── */

export interface RecentProject {
  id: string;
  name: string;
  kind: ProjectKind;
  branch?: string;
  description?: string;
  owner?: string;
  repo?: string;
  lastOpened: number;
}

function readRecents(): RecentProject[] {
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    const parsed = raw ? JSON.parse(raw) as RecentProject[] : [];
    return Array.isArray(parsed) ? parsed.filter((item) => item && item.id && item.kind) : [];
  } catch {
    return [];
  }
}

function saveRecent(project: ProjectSource): void {
  const recents = readRecents().filter((item) => item.id !== project.id);
  recents.unshift({
    id: project.id,
    name: project.name,
    kind: project.kind,
    branch: project.branch,
    description: project.description,
    owner: project.owner,
    repo: project.repo,
    lastOpened: Date.now(),
  });
  try { localStorage.setItem(RECENTS_KEY, JSON.stringify(recents.slice(0, 8))); } catch { /* quota */ }
}

export class ProjectManager {
  current: ProjectSource | null = null;
  private token: string | undefined;

  constructor(private readonly onChange: (project: ProjectSource) => void) {}

  recents(): RecentProject[] {
    return readRecents();
  }

  allProjects(): (ProjectMeta & { lastOpened?: number })[] {
    const demo: ProjectMeta & { lastOpened?: number } = {
      id: 'demo:daymark',
      name: t('projects.demoName'),
      kind: 'demo',
      branch: 'main',
      description: t('projects.recentDemo'),
      color: '#5eead4',
      lastOpened: Date.now(),
    };
    return [demo, ...this.recents().filter((item) => item.kind !== 'demo')];
  }

  setToken(token: string): void {
    this.token = token.trim() || undefined;
  }

  getToken(): string | undefined {
    return this.token;
  }

  async restoreLast(): Promise<RecentProject | null> {
    const item = this.recents()[0];
    if (this.current) return null;
    if (!item || item.kind === 'demo') {
      this.activate(createDemoProject(), false);
      return null;
    }

    let project: ProjectSource | null = null;
    try {
      project = await this.loadRecentProject(item, false);
    } catch { /* keep the selection available to reopen */ }
    if (this.current) return null;
    if (!project) return item;
    this.activate(project, false);
    return null;
  }

  async openDemo(): Promise<ProjectSource> {
    const project = createDemoProject();
    this.activate(project);
    return project;
  }

  async openLocal(): Promise<ProjectSource> {
    const project = await createLocalProject();
    this.activate(project);
    return project;
  }

  async openGitHub(input: string, token?: string): Promise<ProjectSource> {
    const project = await createGitHubProject(input, token ?? this.token);
    if (token) this.token = token;
    this.activate(project);
    return project;
  }

  async openRecent(item: ProjectMeta): Promise<ProjectSource> {
    if (item.kind === 'demo') return this.openDemo();
    const project = await this.loadRecentProject(item, true);
    if (!project) return this.openLocal();
    this.activate(project);
    return project;
  }

  private async loadRecentProject(item: ProjectMeta, requestAccess: boolean): Promise<ProjectSource | null> {
    if (item.kind === 'github') {
      if (!item.owner || !item.repo) throw new Error(t('error.repoInvalid'));
      return createGitHubProject({ owner: item.owner, repo: item.repo, branch: item.branch }, this.token);
    }

    let root: AnyDirHandle | undefined;
    try {
      root = await localFolderRequest<AnyDirHandle | undefined>('readonly', (store) => store.get(item.id));
    } catch { /* the folder can be picked again */ }
    if (!root) return null;
    const options = { mode: 'readwrite' };
    const permission = requestAccess
      ? await root.requestPermission?.(options)
      : await root.queryPermission?.(options);
    if (permission && permission !== 'granted') {
      if (requestAccess) throw new Error(t('error.writeDenied'));
      return null;
    }
    return indexLocalProject(root);
  }

  private activate(project: ProjectSource, remember = true): void {
    this.current = project;
    if (remember) saveRecent(project);
    this.onChange(project);
  }
}

export function recentSubtitle(item: ProjectMeta): string {
  if (item.kind === 'demo') return t('projects.recentDemo');
  if (item.kind === 'github') return t('projects.recentGithub', { branch: item.branch || 'main' });
  return t('projects.recentLocal');
}

export function projectInitial(name: string): string {
  const clean = name.replace(/^[^/]+\//, '');
  return (clean[0] || 'D').toUpperCase();
}

export function projectIdForDisplay(project: ProjectSource): string {
  return project.kind === 'github' ? `${project.owner}/${project.repo}` : basename(project.name);
}
