import { basename, dirname, extname } from '../dom';
import type { ProjectDirectoryHandle, ProjectSource } from '../types';
import { isTypeScriptInput } from './project-typescript-paths';

export { isTypeScriptInput } from './project-typescript-paths';

interface Snapshot {
  files: [string, string][];
  skipped: string[];
}

interface PackageRequest {
  directory: string;
  name: string;
}

const MAX_CONCURRENT_READS = 6;
const MAX_LOCAL_FILE_BYTES = 2 * 1024 * 1024;
const PACKAGE_INPUTS = new Set(['ts', 'tsx', 'mts', 'cts', 'json', 'jsonc']);
const dependencyCache = new WeakMap<ProjectSource, { key: string; snapshot: Snapshot }>();

export function clearTypeScriptInputCache(project: ProjectSource): void {
  dependencyCache.delete(project);
}

export async function collectTypeScriptInputs(
  project: ProjectSource,
  overlays: ReadonlyMap<string, string>,
  signal: AbortSignal,
  refreshDependencies = false,
): Promise<Snapshot> {
  signal.throwIfAborted();
  const paths = [...new Set([...project.files, ...overlays.keys()].filter(isTypeScriptInput))];
  const source = await readInputs(paths, (path) => overlays.get(path) ?? project.readFile(path, signal), signal);
  if (!project.localDirectory) return source;

  const manifests = source.files.filter(([path]) => basename(path) === 'package.json' && !path.split('/').includes('node_modules'));
  const packages = manifests.map(([path, content]) => ({ directory: dirname(path), names: dependencyNames(content, true) }));
  const key = JSON.stringify(packages);
  const cached = refreshDependencies ? undefined : dependencyCache.get(project);
  const dependencies = cached?.key === key
    ? cached.snapshot
    : await collectInstalledInputs(project.localDirectory, packages, signal);
  signal.throwIfAborted();
  if (cached?.key !== key) dependencyCache.set(project, { key, snapshot: dependencies });

  const files = new Map(dependencies.files);
  for (const [path, content] of source.files) files.set(path, content);
  return { files: [...files], skipped: [...new Set([...source.skipped, ...dependencies.skipped])].filter((path) => !files.has(path)) };
}

async function readInputs(
  paths: readonly string[],
  read: (path: string) => string | Promise<string>,
  signal: AbortSignal,
): Promise<Snapshot> {
  const files: ([string, string] | undefined)[] = Array(paths.length);
  const skipped: (string | undefined)[] = Array(paths.length);
  let cursor = 0;
  const readers = Array.from({ length: Math.min(MAX_CONCURRENT_READS, paths.length) }, async () => {
    while (cursor < paths.length) {
      signal.throwIfAborted();
      const index = cursor++;
      const path = paths[index];
      try {
        const content = await read(path);
        signal.throwIfAborted();
        files[index] = [path, content];
      } catch {
        signal.throwIfAborted();
        skipped[index] = path;
      }
    }
  });
  await Promise.all(readers);
  signal.throwIfAborted();
  return { files: files.filter((file) => file !== undefined), skipped: skipped.filter((path) => path !== undefined) };
}

function dependencyNames(content: string, workspace: boolean): string[] {
  try {
    const manifest = JSON.parse(content.replace(/^\uFEFF/, '')) as Record<string, unknown> | null;
    const fields = ['dependencies', 'optionalDependencies', 'peerDependencies'];
    if (workspace) fields.push('devDependencies');
    const names = new Set<string>();
    for (const field of fields) {
      const entries = manifest?.[field];
      if (!entries || typeof entries !== 'object' || Array.isArray(entries)) continue;
      for (const name of Object.keys(entries)) if (isPackageName(name)) names.add(name);
    }
    return [...names].sort();
  } catch {
    return [];
  }
}

function isPackageName(name: string): boolean {
  const leaf = basename(name);
  return /^(?:@[\w.-]+\/)?[\w.-]+$/.test(name) && leaf !== '.' && leaf !== '..';
}

function childPath(directory: string, name: string): string {
  return directory ? `${directory}/${name}` : name;
}

function missingDirectory(error: unknown): boolean {
  return error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'TypeMismatchError');
}

async function collectInstalledInputs(
  root: ProjectDirectoryHandle,
  packages: ReadonlyArray<{ directory: string; names: readonly string[] }>,
  signal: AbortSignal,
): Promise<Snapshot> {
  const files: Snapshot['files'] = [];
  const skipped = new Set<string>();
  const directories = new Map<string, Promise<ProjectDirectoryHandle | undefined>>([['', Promise.resolve(root)]]);

  function getDirectory(path: string): Promise<ProjectDirectoryHandle | undefined> {
    signal.throwIfAborted();
    const existing = directories.get(path);
    if (existing) return existing;
    const resolved = getDirectory(dirname(path))
      .then((parent) => {
        signal.throwIfAborted();
        return parent?.getDirectoryHandle(basename(path));
      })
      .catch((error: unknown) => {
        signal.throwIfAborted();
        if (!missingDirectory(error)) skipped.add(path);
        return undefined;
      });
    directories.set(path, resolved);
    return resolved;
  }

  const requests: PackageRequest[] = [];
  const ancestorDirectories = new Set(['']);
  for (const { directory, names } of packages) {
    for (const name of names) requests.push({ directory, name });
    for (let parent = directory; parent; parent = dirname(parent)) ancestorDirectories.add(parent);
  }

  for (const directory of ancestorDirectories) {
    const typesPath = childPath(directory, 'node_modules/@types');
    const types = await getDirectory(typesPath);
    if (!types) continue;
    try {
      signal.throwIfAborted();
      for await (const entry of types.values()) {
        signal.throwIfAborted();
        const name = `@types/${entry.name}`;
        if (entry.kind === 'directory' && isPackageName(name)) requests.push({ directory, name });
      }
    } catch {
      signal.throwIfAborted();
      skipped.add(typesPath);
    }
  }

  const visited = new Set<string>();
  const attempted = new Set<string>();
  for (const { directory, name } of requests) {
    const request = `${directory}\n${name}`;
    if (attempted.has(request)) continue;
    attempted.add(request);
    let from = directory;
    while (true) {
      signal.throwIfAborted();
      const candidate = childPath(from, `node_modules/${name}`);
      const handle = basename(from) === 'node_modules' ? undefined : await getDirectory(candidate);
      if (handle) {
        if (visited.has(candidate)) break;
        visited.add(candidate);
        const result = await readPackageInputs(handle, candidate, signal);
        for (const file of result.files) files.push(file);
        for (const path of result.skipped) skipped.add(path);
        const manifest = result.files.find(([path]) => path === `${candidate}/package.json`)?.[1];
        if (manifest !== undefined) {
          for (const dependency of dependencyNames(manifest, false)) requests.push({ directory: candidate, name: dependency });
        }
        break;
      }
      if (!from) break;
      from = dirname(from);
    }
  }
  return { files, skipped: [...skipped] };
}

async function readPackageInputs(root: ProjectDirectoryHandle, path: string, signal: AbortSignal): Promise<Snapshot> {
  const readers = new Map<string, () => Promise<string>>();
  const skipped: string[] = [];
  async function walk(directory: ProjectDirectoryHandle, prefix: string): Promise<void> {
    signal.throwIfAborted();
    try {
      for await (const entry of directory.values()) {
        signal.throwIfAborted();
        const entryPath = childPath(prefix, entry.name);
        if (entry.kind === 'directory') {
          if (entry.name !== 'node_modules' && entry.name !== '.git') await walk(entry, entryPath);
        } else if (PACKAGE_INPUTS.has(extname(entry.name))) {
          readers.set(entryPath, async () => {
            const file = await entry.getFile();
            if (file.size > MAX_LOCAL_FILE_BYTES) throw new Error('File too large');
            signal.throwIfAborted();
            return file.text();
          });
        }
      }
    } catch {
      signal.throwIfAborted();
      skipped.push(prefix);
    }
  }

  await walk(root, path);
  const result = await readInputs([...readers.keys()], (file) => readers.get(file)!(), signal);
  return { files: result.files, skipped: [...skipped, ...result.skipped] };
}
