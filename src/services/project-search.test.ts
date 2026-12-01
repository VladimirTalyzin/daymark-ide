import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGitHubProject } from '../projects';
import type { ProjectSource } from '../types';
import { searchProject } from './project-search';

const signal = () => new AbortController().signal;

function localProject(readFile: ProjectSource['readFile'], ...files: string[]): ProjectSource {
  return { id: 'local:project', name: 'project', kind: 'local', tree: { kind: 'dir', name: '', path: '' }, files, readFile };
}

afterEach(() => vi.unstubAllGlobals());

describe('project content search', () => {
  it('prefers unsaved text, matches literal smart case, and reports editor positions', async () => {
    const readFile = vi.fn(async () => 'needle. old disk text');
    const project = localProject(readFile, 'main.ts', 'readme.md');
    const liveText = new Map([
      ['main.ts', 'NEEDLE?\r\n🪧 Needle.\rneedle.'],
      ['readme.md', ''],
    ]);
    const result = await searchProject(project, 'needle.', liveText, signal());
    expect(result.matches).toEqual([
      { path: 'main.ts', line: 2, column: 4, text: '🪧 Needle.' },
      { path: 'main.ts', line: 3, column: 1, text: 'needle.' },
    ]);
    expect((await searchProject(project, 'Needle.', liveText, signal())).matches).toHaveLength(1);
    expect(readFile).not.toHaveBeenCalled();
  });

  it('searches GitHub cached text and working-copy edits without fetching more blobs', async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => { stored.set(key, value); },
    });
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith('/repos/test/repo')) {
        return Response.json({ name: 'repo', full_name: 'test/repo', default_branch: 'main' });
      }
      if (url.includes('/git/trees/')) {
        return Response.json({ tree: ['opened', 'unopened', 'removed', 'modified'].map((sha) => ({
          path: `${sha}.txt`, type: 'blob', sha,
        })) });
      }
      if (/\/git\/blobs\/(opened|removed)$/.test(url)) {
        return Response.json({ content: btoa('needle cached'), encoding: 'base64' });
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetch);
    const project = await createGitHubProject('test/repo');
    await project.readFile('opened.txt');
    await project.readFile('removed.txt');
    await project.renameFile?.('removed.txt', 'renamed.txt');
    await project.writeFile?.('modified.txt', 'needle overlay');
    fetch.mockClear();

    const result = await searchProject(project, 'needle', new Map([['opened.txt', 'needle unsaved']]), signal());
    expect(result.available).toBe(3);
    expect(result.matches.map(({ path, text }) => [path, text])).toEqual([
      ['opened.txt', 'needle unsaved'], ['modified.txt', 'needle overlay'], ['renamed.txt', 'needle cached'],
    ]);
    const cached = await searchProject(project, 'needle', new Map(), signal());
    expect(cached.matches).toContainEqual({ path: 'opened.txt', line: 1, column: 1, text: 'needle cached' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports skipped files and caps ordinary file and match counts', async () => {
    const readFile = vi.fn(async (path: string) => {
      if (path === 'unavailable.txt') throw new Error('Unavailable');
      return path === 'binary.txt' ? 'needle\0' : path === 'matches.txt' ? 'needle\n'.repeat(251) : '';
    });
    const project = localProject(readFile, 'unavailable.txt', 'binary.txt', 'matches.txt');
    const result = await searchProject(project, 'needle', new Map(), signal());
    expect(result.skipped).toBe(2);
    expect(result.matches).toHaveLength(250);
    expect(result.truncated).toBe(true);

    const files = Array.from({ length: 2001 }, (_, index) => `${index}.txt`);
    const limited = await searchProject(localProject(readFile, ...files), 'needle', new Map(), signal());
    expect(limited).toMatchObject({ limited: true, searched: 2000, available: 2001 });
    expect(readFile).not.toHaveBeenCalledWith('2000.txt', expect.anything());
  });

  it('passes cancellation through to the active read and stops before reading the next file', async () => {
    const controller = new AbortController();
    const readFile = vi.fn(async () => {
      controller.abort();
      return 'needle';
    });
    const project = localProject(readFile, 'first.txt', 'second.txt');
    await expect(searchProject(project, 'needle', new Map(), controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(readFile).toHaveBeenCalledExactlyOnceWith('first.txt', controller.signal);
  });
});
