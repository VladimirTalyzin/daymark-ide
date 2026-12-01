import demoData from './data/demo.json';
import type { FileNode, LocalFileSnapshot, ProjectKind, ProjectMeta, ProjectSource } from './types';
import { basename, extname, formatBytes } from './dom';
import { loadOverlay, writeOverlay } from './git/storage';
import { t } from './i18n';

const DEMO_FILES = demoData as Record<string, string>;
const DEMO_EDITS_KEY = 'daymark.demo.edits.v1';
const RECENTS_KEY = 'daymark.projects.v1';
const workspaceWrites = new Map<string, Promise<unknown>>();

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

function filePathParts(path: string): string[] {
  const parts = path.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || /[\\\u0000-\u001f]/.test(part))) {
    throw new Error(t('tree.invalidPath'));
  }
  return parts;
}

function ensureVirtualPath(path: string, existing: Iterable<string>): void {
  filePathParts(path);
  for (const item of existing) {
    if (item === path || item.startsWith(`${path}/`) || path.startsWith(`${item}/`)) {
      throw new Error(t('tree.fileExists', { path }));
    }
  }
}

function withWorkspaceLock<T>(id: string, action: () => Promise<T> | T): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request(`daymark.files.${id}`, () => action());
  }
  const previous = workspaceWrites.get(id) ?? Promise.resolve();
  const write = previous.catch(() => undefined).then(action);
  workspaceWrites.set(id, write);
  return write.finally(() => {
    if (workspaceWrites.get(id) === write) workspaceWrites.delete(id);
  });
}

function readDemoEdits(): Record<string, string | null> {
  try {
    const raw = localStorage.getItem(DEMO_EDITS_KEY);
    const edits = raw ? JSON.parse(raw) as Record<string, unknown> : {};
    return Object.fromEntries(Object.entries(edits).filter(
      (entry): entry is [string, string | null] => entry[1] === null || typeof entry[1] === 'string',
    ));
  } catch {
    return {};
  }
}

function saveDemoEdits(edits: Record<string, string | null>): void {
  localStorage.setItem(DEMO_EDITS_KEY, JSON.stringify(edits));
}

export function createDemoProject(): ProjectSource {
  const readContent = () => {
    const files = new Map(Object.entries(DEMO_FILES));
    for (const [path, value] of Object.entries(readDemoEdits())) {
      if (value === null) files.delete(path);
      else files.set(path, value);
    }
    return files;
  };
  let content = readContent();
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
      await withWorkspaceLock(project.id, () => {
        saveDemoEdits({ ...readDemoEdits(), [path]: value });
        content.set(path, value);
        refreshDemoProject(project, content);
      });
    },
    async createFile(path, value) {
      await withWorkspaceLock(project.id, () => {
        const files = readContent();
        ensureVirtualPath(path, files.keys());
        saveDemoEdits({ ...readDemoEdits(), [path]: value });
        files.set(path, value);
        content = files;
        refreshDemoProject(project, content);
      });
    },
    async renameFile(from, to) {
      await withWorkspaceLock(project.id, () => {
        const files = readContent();
        const value = files.get(from);
        if (value === undefined) throw new Error(t('error.fileNotFound', { path: from }));
        ensureVirtualPath(to, files.keys());
        saveDemoEdits({ ...readDemoEdits(), [from]: null, [to]: value });
        files.delete(from);
        files.set(to, value);
        content = files;
        refreshDemoProject(project, content);
      });
    },
    async fileExists(path) { return content.has(path); },
    refreshWorkingCopy() {
      content = readContent();
      refreshDemoProject(project, content);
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
  removeEntry(name: string): Promise<void>;
  isSameEntry?(other: AnyDirHandle): Promise<boolean>;
  queryPermission?(opts: { mode: string }): Promise<PermissionState>;
  requestPermission?(opts: { mode: string }): Promise<PermissionState>;
};
type AnyFileHandle = {
  name: string;
  kind: 'file';
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string | Blob): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }>;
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
  let id = `local:${root.name}:${crypto.randomUUID()}`;
  try {
    const keys = await localFolderRequest<IDBValidKey[]>('readonly', (store) => store.getAllKeys());
    const prefix = `local:${root.name}`;
    for (const key of keys) {
      if (typeof key !== 'string' || (key !== prefix && !key.startsWith(`${prefix}:`))) continue;
      const known = await localFolderRequest<AnyDirHandle | undefined>('readonly', (store) => store.get(key));
      if (known && await root.isSameEntry?.(known)) {
        id = key;
        break;
      }
    }
    await localFolderRequest('readwrite', (store) => store.put(root, id));
  } catch { /* folder can still be used in this session */ }
  return indexLocalProject(root, id);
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

async function folderForFile(root: AnyDirHandle, path: string, create = false): Promise<{ dir: AnyDirHandle; name: string }> {
  const parts = filePathParts(path);
  const name = parts.pop()!;
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
  return { dir, name };
}

async function findLocalFile(root: AnyDirHandle, path: string): Promise<AnyFileHandle | undefined> {
  try {
    const { dir, name } = await folderForFile(root, path);
    return await dir.getFileHandle(name);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return undefined;
    throw error;
  }
}

async function writeLocalFile(handle: AnyFileHandle, value: string | Blob, beforeClose?: () => Promise<boolean>): Promise<void> {
  const writable = await handle.createWritable();
  try {
    await writable.write(value);
    if (beforeClose && !await beforeClose()) {
      await writable.abort?.();
      return;
    }
    await writable.close();
  } catch (error) {
    await writable.abort?.().catch(() => undefined);
    throw error;
  }
}

async function revisionOf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function readLocalSnapshot(root: AnyDirHandle, path: string): Promise<LocalFileSnapshot> {
  try {
    const handle = await findLocalFile(root, path);
    if (!handle) return { revision: null, text: null };
    const file = await handle.getFile();
    if (file.size > 2 * 1024 * 1024) throw new Error(t('error.fileTooLarge', { size: formatBytes(file.size) }));
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { revision: await revisionOf(bytes), text: new TextDecoder().decode(bytes) };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return { revision: null, text: null };
    throw error;
  }
}

async function requestWriteAccess(handle: AnyFileHandle): Promise<void> {
  if (handle.requestPermission && await handle.requestPermission({ mode: 'readwrite' }) !== 'granted') {
    throw new Error(t('error.writeDenied'));
  }
}

async function scanLocalFiles(root: AnyDirHandle): Promise<Map<string, AnyFileHandle>> {
  const files = new Map<string, AnyFileHandle>();
  async function walk(dir: AnyDirHandle, prefix: string): Promise<void> {
    for await (const handle of dir.values()) {
      if (handle.name.startsWith('.') && handle.name !== '.env.example' && handle.name !== '.gitignore') continue;
      const path = prefix ? `${prefix}/${handle.name}` : handle.name;
      if (handle.kind === 'directory') {
        if (HEAVY_DIRS.has(handle.name)) continue;
        await walk(handle, path);
      } else if (isProbablyText(path)) {
        files.set(path, handle);
      }
    }
  }
  await walk(root, '');
  return files;
}

async function indexLocalProject(root: AnyDirHandle, id: string): Promise<ProjectSource> {
  let handles = await scanLocalFiles(root);
  const updateTree = () => {
    project.tree = buildTree([...handles.keys()]);
    project.files = flattenFiles(project.tree);
    project.description = t('projects.localFolder', { count: project.files.length });
  };
  const tree = buildTree([...handles.keys()]);
  const project: ProjectSource = {
    id,
    name: root.name,
    kind: 'local',
    branch: 'local',
    description: t('projects.localFolder', { count: handles.size }),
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
      await requestWriteAccess(handle);
      await writeLocalFile(handle, value);
    },
    readLocalFile: (path) => readLocalSnapshot(root, path),
    saveLocalFile: (path, value, expectedRevision) => withWorkspaceLock(id, async () => {
      const disk = await readLocalSnapshot(root, path);
      if (disk.revision !== expectedRevision) return { saved: false, disk };

      const revision = await revisionOf(new TextEncoder().encode(value));
      let handle = await findLocalFile(root, path);
      let beforeWrite = disk.revision;
      if (beforeWrite === null && !handle) {
        const { dir, name } = await folderForFile(root, path, true);
        handle = await dir.getFileHandle(name, { create: true });
        beforeWrite = await revisionOf(new Uint8Array());
      } else if (beforeWrite === null || !handle) {
        return { saved: false, disk: await readLocalSnapshot(root, path) };
      }
      await requestWriteAccess(handle);
      let conflict: LocalFileSnapshot | undefined;
      await writeLocalFile(handle, value, async () => {
        const latest = await readLocalSnapshot(root, path);
        if (latest.revision === beforeWrite) return true;
        conflict = latest;
        return false;
      });
      if (conflict) return { saved: false, disk: conflict };
      handles.set(path, handle);
      if (disk.revision === null) updateTree();
      return { saved: true, revision };
    }),
    async createFile(path, value) {
      if (await findLocalFile(root, path)) throw new Error(t('tree.fileExists', { path }));
      const { dir, name } = await folderForFile(root, path, true);
      const handle = await dir.getFileHandle(name, { create: true });
      try {
        await writeLocalFile(handle, value);
      } catch (error) {
        await dir.removeEntry(name).catch(() => undefined);
        throw error;
      }
      handles.set(path, handle);
      updateTree();
    },
    async renameFile(from, to) {
      if (await findLocalFile(root, to)) throw new Error(t('tree.fileExists', { path: to }));
      const source = await folderForFile(root, from);
      const file = await (await source.dir.getFileHandle(source.name)).getFile();
      const target = await folderForFile(root, to, true);
      const handle = await target.dir.getFileHandle(target.name, { create: true });
      try {
        await writeLocalFile(handle, file);
        await source.dir.removeEntry(source.name);
      } catch (error) {
        await target.dir.removeEntry(target.name).catch(() => undefined);
        throw error;
      }
      handles.delete(from);
      handles.set(to, handle);
      updateTree();
    },
    async refresh() {
      handles = await scanLocalFiles(root);
      updateTree();
    },
    async fileExists(path) { return Boolean(await findLocalFile(root, path)); },
    async revealFile(path) {
      if (handles.has(path)) return true;
      const parts = filePathParts(path);
      if (!isProbablyText(path) || parts.includes('.git') || /^(?:\.env)(?:$|\.(?!example$))/.test(parts.at(-1)!)) return false;
      const handle = await findLocalFile(root, path);
      if (!handle) return false;
      handles.set(path, handle);
      updateTree();
      return true;
    },
  };
  return project;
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
    blobs.set(item.path, item.sha);
    if (paths.length < 2500 && isProbablyText(item.path)) paths.push(item.path);
  }
  const { owner, repo } = parsed;
  const legacyId = `github:${owner}/${repo}`;
  const legacyBranch = readRecents().find((item) => item.id.toLowerCase() === legacyId.toLowerCase())?.branch
    || info.default_branch;
  let overlay = loadOverlay(owner, repo, branch, legacyBranch);
  const sourcePaths = () => {
    const visible = new Set(paths);
    for (const [path, value] of Object.entries(overlay)) {
      if (value === null) visible.delete(path);
      else if (isProbablyText(path)) visible.add(path);
    }
    return [...visible];
  };
  const updateTree = () => {
    project.tree = buildTree(sourcePaths());
    project.files = flattenFiles(project.tree);
  };
  const setOverlay = (next: typeof overlay, structural = true) => {
    writeOverlay(owner, repo, branch, next);
    overlay = next;
    if (structural) updateTree();
  };
  async function destinationExists(path: string): Promise<boolean> {
    if (Object.hasOwn(overlay, path)) return overlay[path] !== null;
    if (treeData.tree.some((item) => item.path === path)) return true;
    if (!treeData.truncated) return false;
    const encodedPath = path.split('/').map(encodeURIComponent).join('/');
    const response = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
      { headers },
    );
    if (response.status === 404) return false;
    if (!response.ok) throw await githubError(response);
    return true;
  }
  const readOverlay = () => loadOverlay(owner, repo, branch, legacyBranch);

  function refreshOverlay(next: typeof overlay): void {
    const differs = Object.keys(next).length !== Object.keys(overlay).length
      || Object.keys(next).some((path) => (next[path] === null) !== (overlay[path] === null) || !Object.hasOwn(overlay, path));
    overlay = next;
    if (differs) updateTree();
  }
  const tree = buildTree(sourcePaths());
  const cache = new Map<string, string>();
  const project: ProjectSource = {
    id: `${legacyId.toLowerCase()}@${encodeURIComponent(branch)}`,
    legacyStorageId: branch === legacyBranch ? legacyId : undefined,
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
    readAvailableFile(path) {
      return Object.hasOwn(overlay, path) ? overlay[path] ?? undefined : cache.get(path);
    },
    async readFile(path, signal) {
      signal?.throwIfAborted();
      if (Object.hasOwn(overlay, path)) {
        const local = overlay[path];
        if (local === null) throw new Error(t('error.fileNotFound', { path }));
        return local;
      }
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
      await withWorkspaceLock(project.id, () => {
        refreshOverlay(readOverlay());
        setOverlay({ ...overlay, [path]: value }, !project.files.includes(path));
      });
    },
    async createFile(path, value) {
      await withWorkspaceLock(project.id, async () => {
        refreshOverlay(readOverlay());
        ensureVirtualPath(path, sourcePaths());
        if (await destinationExists(path)) throw new Error(t('tree.fileExists', { path }));
        setOverlay({ ...overlay, [path]: value });
      });
    },
    async renameFile(from, to) {
      await withWorkspaceLock(project.id, async () => {
        refreshOverlay(readOverlay());
        ensureVirtualPath(to, sourcePaths());
        if (await destinationExists(to)) throw new Error(t('tree.fileExists', { path: to }));
        const value = await project.readFile(from);
        setOverlay({ ...overlay, [from]: null, [to]: value });
      });
    },
    modifiedPaths() {
      return new Set(Object.keys(overlay));
    },
    removedPaths() {
      return new Set(Object.keys(overlay).filter((path) => overlay[path] === null));
    },
    refreshWorkingCopy() {
      refreshOverlay(readOverlay());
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
  private activation: Promise<void> = Promise.resolve();

  constructor(
    private readonly onChange: (project: ProjectSource) => void,
    private readonly beforeChange?: () => Promise<void>,
  ) {}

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
    const recent = this.recents().filter((item) => item.kind !== 'demo');
    return [demo, ...recent.filter((item) => !recent.some((other) =>
      other.id.startsWith(`${item.id.toLowerCase()}@`) && other.branch === item.branch,
    ))];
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
      await this.activate(createDemoProject(), false);
      return null;
    }

    let project: ProjectSource | null = null;
    try {
      project = await this.loadRecentProject(item, false);
    } catch { /* keep the selection available to reopen */ }
    if (this.current) return null;
    if (!project) return item;
    await this.activate(project, false);
    return null;
  }

  async openDemo(): Promise<ProjectSource> {
    const project = createDemoProject();
    await this.activate(project);
    return project;
  }

  async openLocal(): Promise<ProjectSource> {
    const project = await createLocalProject();
    await this.activate(project);
    return project;
  }

  async openGitHub(input: string, token?: string): Promise<ProjectSource> {
    const project = await createGitHubProject(input, token ?? this.token);
    if (token) this.token = token;
    await this.activate(project);
    return project;
  }

  async openGitHubBranch(item: ProjectMeta, branch: string): Promise<ProjectSource> {
    if (item.kind !== 'github' || !item.owner || !item.repo) throw new Error(t('error.repoInvalid'));
    return this.openRecent({ ...item, branch });
  }

  async openDemoPreview(): Promise<ProjectSource> {
    const project = createDemoProject();
    await this.activate(project, false);
    return project;
  }

  async openRecent(item: ProjectMeta): Promise<ProjectSource> {
    if (item.kind === 'demo') return this.openDemo();
    const project = await this.loadRecentProject(item, true);
    if (!project) return this.openLocal();
    await this.activate(project);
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
    return indexLocalProject(root, item.id);
  }

  private activate(project: ProjectSource, remember = true): Promise<void> {
    const next = this.activation.then(async () => {
      if (this.current) {
        await this.beforeChange?.();
        project.refreshWorkingCopy?.();
      }
      this.current = project;
      if (remember) saveRecent(project);
      this.onChange(project);
    });
    this.activation = next.catch(() => undefined);
    return next;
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
