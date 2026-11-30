import { describe, expect, it, vi } from 'vitest';
import type { ProjectDirectoryHandle, ProjectSource } from '../types';
import { clearTypeScriptInputCache, collectTypeScriptInputs, isTypeScriptInput } from './project-typescript-input';

type Entry = ProjectDirectoryHandle | { name: string; kind: 'file'; getFile(): Promise<File> };

function project(files: string[], readFile: ProjectSource['readFile'], localDirectory?: ProjectDirectoryHandle): ProjectSource {
  return {
    id: 'fixture', name: 'fixture', kind: localDirectory ? 'local' : 'github', files,
    tree: { name: '', path: '', kind: 'dir', children: [] }, readFile, localDirectory,
  };
}

function localFolder(contents: Map<string, string>, reads: string[], prefix = ''): ProjectDirectoryHandle {
  function entries() {
    const directoryPath = prefix ? `${prefix}/` : '';
    const children = new Map<string, Entry>();
    for (const path of contents.keys()) {
      if (!path.startsWith(directoryPath)) continue;
      const [name, next] = path.slice(directoryPath.length).split('/');
      if (children.has(name)) continue;
      children.set(name, next ? localFolder(contents, reads, directoryPath + name) : {
        name, kind: 'file', async getFile() {
          reads.push(path);
          const content = contents.get(path);
          if (content === undefined) throw new DOMException('Missing file', 'NotFoundError');
          return new File([content], name);
        },
      });
    }
    return children;
  }
  return {
    name: prefix.split('/').pop() || 'fixture', kind: 'directory',
    async *values() { yield* entries().values(); },
    async getDirectoryHandle(name) {
      const directory = entries().get(name);
      if (directory?.kind !== 'directory') throw new DOMException('Missing directory', 'NotFoundError');
      return directory;
    },
  };
}

describe('TypeScript project snapshot', () => {
  it('prefers live text, bounds reads, and reports unavailable source files', async () => {
    const paths = Array.from({ length: 10 }, (_, index) => `src/file-${index}.tsx`);
    let active = 0;
    let peak = 0;
    const read = vi.fn(async (path: string) => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      if (path === 'missing.ts') throw new Error('Unavailable');
      return `contents of ${path}`;
    });
    const source = project([...paths, 'missing.ts', 'readme.md', 'config/tsconfig.jsonc', 'data.json'], read);
    const overlays = new Map([[paths[0], ''], ['new-file.mts', 'const newFile = true;']]);
    const snapshot = await collectTypeScriptInputs(source, overlays, new AbortController().signal);
    expect(peak).toBe(6);
    expect(read.mock.calls.map(([path]) => path)).not.toContain(paths[0]);
    expect(read.mock.calls.map(([path]) => path)).not.toContain('readme.md');
    expect(snapshot.skipped).toEqual(['missing.ts']);
    expect(new Map(snapshot.files)).toEqual(new Map([
      [paths[0], ''], ...paths.slice(1).map((path): [string, string] => [path, `contents of ${path}`]),
      ['config/tsconfig.jsonc', 'contents of config/tsconfig.jsonc'], ['data.json', 'contents of data.json'],
      ['new-file.mts', 'const newFile = true;'],
    ]));
    expect(isTypeScriptInput('module.JSX')).toBe(true);
    expect(isTypeScriptInput('types.d.cts')).toBe(true);
    expect(isTypeScriptInput('assets/logo.svg')).toBe(false);
  });

  it('avoids starting stale reads and passes cancellation through to in-flight reads', async () => {
    const paths = Array.from({ length: 10 }, (_, index) => `src/file-${index}.ts`);
    let finishReads!: () => void;
    const pending = new Promise<void>((resolve) => { finishReads = resolve; });
    const read = vi.fn(async (_path: string, signal?: AbortSignal) => {
      await pending;
      signal?.throwIfAborted();
      return '';
    });
    const source = project(paths, read);
    const error = new DOMException('Cancelled snapshot', 'AbortError');
    await expect(collectTypeScriptInputs(source, new Map(), AbortSignal.abort(error))).rejects.toBe(error);
    expect(read).not.toHaveBeenCalled();
    const controller = new AbortController();
    const result = collectTypeScriptInputs(source, new Map(), controller.signal);
    expect(read).toHaveBeenCalledTimes(6);
    expect(read).toHaveBeenLastCalledWith(paths[5], controller.signal);
    controller.abort(error);
    finishReads();
    await expect(result).rejects.toBe(error);
    expect(read).toHaveBeenCalledTimes(6);
  });

  it('loads installed package types and transitive dependencies only as needed and caches them', async () => {
    const contents = new Map<string, string>([
      ['package.json', '{"dependencies":{"@vendor/library":"1"}}'],
      ['packages/example/package.json', '{"devDependencies":{"lib":"2"}}'],
      ['src/app.ts', 'import { Library } from "@vendor/library";'],
      ['node_modules/@vendor/library/package.json', '{"types":"./dist/index.d.ts","dependencies":{"shared":"1"}}'],
      ['node_modules/@vendor/library/dist/index.d.ts', 'import { Shared } from "shared"; export type Library = Shared;'],
      ['node_modules/@vendor/library/dist/index.js', 'throw new Error("runtime never needed");'],
      ['node_modules/@vendor/library/node_modules/shared/index.d.ts', 'export type Shared = string;'],
      ['node_modules/@types/node/index.d.ts', 'declare const process: object;'],
      ['node_modules/unrelated/index.d.ts', 'export type Unrelated = number;'],
      ['node_modules/lib/index.d.ts', 'export type Lib = number;'],
      ['packages/example/node_modules/lib/index.d.ts', 'export type Lib = boolean;'],
    ]);
    const reads: string[] = [];
    const source = project(['package.json', 'packages/example/package.json', 'src/app.ts'],
      async (path) => contents.get(path)!, localFolder(contents, reads));
    const signal = new AbortController().signal;
    const first = await collectTypeScriptInputs(source, new Map(), signal);
    expect(first.skipped).toEqual([]);
    const inputs = new Map(first.files);
    expect(inputs.has('node_modules/@vendor/library/dist/index.d.ts')).toBe(true);
    expect(inputs.has('node_modules/@vendor/library/node_modules/shared/index.d.ts')).toBe(true);
    expect(inputs.has('node_modules/@types/node/index.d.ts')).toBe(true);
    expect(inputs.has('packages/example/node_modules/lib/index.d.ts')).toBe(true);
    expect(inputs.has('node_modules/lib/index.d.ts')).toBe(false);
    expect(reads).not.toContain('node_modules/@vendor/library/dist/index.js');
    expect(reads).not.toContain('node_modules/unrelated/index.d.ts');

    const readsAfterFirst = reads.length;
    const shared = 'node_modules/@vendor/library/node_modules/shared/index.d.ts';
    contents.set(shared, 'export type Shared = bigint;');
    const second = await collectTypeScriptInputs(source, new Map([['src/app.ts', 'live text']]), signal);
    expect(reads).toHaveLength(readsAfterFirst);
    expect(new Map(second.files).get('src/app.ts')).toBe('live text');
    expect(new Map(second.files).get(shared)).toBe('export type Shared = string;');

    const refreshed = await collectTypeScriptInputs(source, new Map(), signal, true);
    expect(new Map(refreshed.files).get(shared)).toBe('export type Shared = bigint;');
    const readsAfterRefresh = reads.length;
    clearTypeScriptInputCache(source);
    await collectTypeScriptInputs(source, new Map(), signal);
    expect(reads.length).toBeGreaterThan(readsAfterRefresh);
  });
});
