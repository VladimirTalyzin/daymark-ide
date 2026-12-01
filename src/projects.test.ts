import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalProject, ProjectManager } from './projects';

type Entry = ReturnType<typeof file> | Directory;

interface Directory {
  kind: 'directory';
  name: string;
  values(): AsyncIterableIterator<Entry>;
}

function file(name: string) {
  return { kind: 'file' as const, name, getFile: async () => new Blob([name]) };
}

function directory(name: string, entries: Entry[]): Directory {
  return {
    kind: 'directory',
    name,
    async *values() {
      yield* entries;
    },
  };
}

function selectFolder(root: Directory): void {
  vi.stubGlobal('window', { showDirectoryPicker: async () => root });
}

afterEach(() => vi.unstubAllGlobals());

describe('createLocalProject', () => {
  it('indexes later folders after finding more than 901 files', async () => {
    const files = Array.from({ length: 925 }, (_, index) => file(`file-${index}.txt`));
    selectFolder(directory('Test', [
      directory('archive', files),
      directory('src', [file('main.php')]),
    ]));

    const project = await createLocalProject();

    expect(project.files).toHaveLength(926);
    expect(project.tree.children?.map((node) => node.name)).toEqual(['archive', 'src']);
    await expect(project.readFile('src/main.php')).resolves.toBe('main.php');
  });

  it('indexes files more than 12 directories deep', async () => {
    const names = Array.from({ length: 13 }, (_, index) => `level-${index + 1}`);
    const entries = names.reduceRight<Entry[]>((children, name) => [directory(name, children)], [file('deep.txt')]);
    selectFolder(directory('Test', entries));

    const project = await createLocalProject();

    const path = [...names, 'deep.txt'].join('/');
    expect(project.files).toEqual([path]);
    await expect(project.readFile(path)).resolves.toBe('deep.txt');
  });
});

function selectWritableFolder(initial: string | null) {
  let content = initial;
  const afterWrite = vi.fn<() => void>();
  const closed = vi.fn();
  const aborted = vi.fn();
  const handle = {
    ...file('notes.txt'),
    getFile: async () => {
      if (content === null) throw new DOMException('Missing file', 'NotFoundError');
      return new File([content], 'notes.txt');
    },
    createWritable: async () => {
      let pending: string;
      return {
        async write(value: string) { pending = value; afterWrite(); },
        async close() { content = pending; closed(); },
        async abort() { aborted(); },
      };
    },
  };
  const root = {
    ...directory('Writable', []),
    async *values() { if (content !== null) yield handle; },
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (name !== handle.name || (content === null && !options?.create)) throw new DOMException('Missing file', 'NotFoundError');
      if (content === null) content = '';
      return handle;
    },
  };
  selectFolder(root);
  return { read: () => content, change: (text: string | null) => { content = text; }, afterWrite, closed, aborted };
}

describe('guarded local file saves', () => {
  it('preserves external edits until the particular disk version has been reviewed', async () => {
    const disk = selectWritableFolder('original');
    const project = await createLocalProject();
    const baseline = await project.readLocalFile!('notes.txt');
    disk.change('external');
    expect(await project.readFile('notes.txt')).toBe('external');
    const theirs = await project.readLocalFile!('notes.txt');
    expect(await project.saveLocalFile!('notes.txt', 'mine', baseline.revision)).toEqual({ saved: false, disk: theirs });
    expect(await project.saveLocalFile!('notes.txt', 'legacy draft', undefined)).toEqual({ saved: false, disk: theirs });
    expect(disk.closed).not.toHaveBeenCalled();
    expect(disk.read()).toBe('external');

    const result = await project.saveLocalFile!('notes.txt', 'mine', theirs.revision);
    expect(result).toEqual({ saved: true, revision: (await project.readLocalFile!('notes.txt')).revision });
    expect(disk.read()).toBe('mine');
  });

  it('aborts the temporary write if the disk changes while the save is in progress', async () => {
    const disk = selectWritableFolder('original\r\n');
    const project = await createLocalProject();
    const baseline = await project.readLocalFile!('notes.txt');
    disk.afterWrite.mockImplementationOnce(() => disk.change('original\n'));
    const result = await project.saveLocalFile!('notes.txt', 'mine', baseline.revision);
    expect(result).toEqual({ saved: false, disk: await project.readLocalFile!('notes.txt') });
    expect(disk.aborted).toHaveBeenCalledOnce();
    expect(disk.closed).not.toHaveBeenCalled();
    expect(disk.read()).toBe('original\n');
  });

  it('requires explicit restoration of a removed path and serializes concurrent saves', async () => {
    const disk = selectWritableFolder('original');
    const project = await createLocalProject();
    const baseline = await project.readLocalFile!('notes.txt');
    disk.change(null);
    await project.refresh!();
    expect(await project.saveLocalFile!('notes.txt', 'mine', baseline.revision)).toEqual({ saved: false, disk: { text: null, revision: null } });
    const results = await Promise.all([
      project.saveLocalFile!('notes.txt', 'restore', null),
      project.saveLocalFile!('notes.txt', 'second', null),
    ]);
    expect(results.map((result) => result.saved)).toEqual([true, false]);
    expect(disk.read()).toBe('restore');
    expect(project.files).toContain('notes.txt');
  });
});

const repoUrl = 'https://api.github.com/repos/test/repo';

function repoInfo(defaultBranch = 'main'): Response {
  return Response.json({ name: 'repo', full_name: 'test/repo', default_branch: defaultBranch });
}

function mockGitHub(defaultBranch?: string) {
  const fetch = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === repoUrl) return repoInfo(defaultBranch);
    if (url.startsWith(`${repoUrl}/git/trees/`)) return Response.json({ tree: [] });
    throw new Error(`Unexpected GitHub request: ${url}`);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('ProjectManager startup', () => {
  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => { stored.set(key, value); },
    });
  });

  it('opens the demo on the first visit', async () => {
    const onChange = vi.fn();
    const projects = new ProjectManager(onChange);

    await expect(projects.restoreLast()).resolves.toBeNull();

    expect(projects.current?.kind).toBe('demo');
    expect(onChange).toHaveBeenCalledWith(projects.current);
  });

  it('restores the selected GitHub branch with the configured token', async () => {
    const fetch = mockGitHub();
    const projects = new ProjectManager(vi.fn());
    await projects.openGitHub('test/repo/tree/release/next');

    fetch.mockClear();
    const onChange = vi.fn();
    const reloaded = new ProjectManager(onChange);
    reloaded.setToken('test-token');
    await expect(reloaded.restoreLast()).resolves.toBeNull();

    expect(reloaded.current).toMatchObject({ id: 'github:test/repo@release%2Fnext', branch: 'release/next' });
    expect(onChange).toHaveBeenCalledWith(reloaded.current);
    expect(fetch).toHaveBeenCalledWith(`${repoUrl}/git/trees/release%2Fnext?recursive=1`, expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer test-token' }),
    }));
  });

  it('reopens a recent GitHub project on a saved branch ending in .git', async () => {
    mockGitHub('release/fix.git');
    const projects = new ProjectManager(vi.fn());
    await projects.openGitHub('test/repo');

    const fetch = mockGitHub();
    const reloaded = new ProjectManager(vi.fn());
    await expect(reloaded.openRecent(reloaded.recents()[0])).resolves.toMatchObject({ branch: 'release/fix.git' });

    expect(fetch).toHaveBeenCalledWith(`${repoUrl}/git/trees/release%2Ffix.git?recursive=1`, expect.anything());
  });

  it('persists the demo when selected after a GitHub project', async () => {
    const fetch = mockGitHub();
    const projects = new ProjectManager(vi.fn());
    await projects.openGitHub('test/repo');
    await projects.openDemo();

    fetch.mockClear();
    const reloaded = new ProjectManager(vi.fn());
    await expect(reloaded.restoreLast()).resolves.toBeNull();

    expect(reloaded.current?.kind).toBe('demo');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps the last selection available for retry when GitHub is unreachable', async () => {
    const fetch = mockGitHub();
    const projects = new ProjectManager(vi.fn());
    await projects.openGitHub('test/repo');
    const recents = projects.recents();

    fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const offline = new ProjectManager(vi.fn());
    await expect(offline.restoreLast()).resolves.toEqual(recents[0]);
    expect(offline.recents()).toEqual(recents);

    const online = new ProjectManager(vi.fn());
    await expect(online.restoreLast()).resolves.toBeNull();
    expect(online.current?.id).toBe('github:test/repo@main');
  });

  it('keeps the manual selection when a startup restore finishes later', async () => {
    const fetch = mockGitHub();
    const projects = new ProjectManager(vi.fn());
    await projects.openGitHub('test/repo');

    let finishFetch!: (response: Response) => void;
    fetch.mockReturnValueOnce(new Promise((resolve) => { finishFetch = resolve; }));
    const onChange = vi.fn();
    const reloaded = new ProjectManager(onChange);
    const restoring = reloaded.restoreLast();
    await reloaded.openDemo();
    finishFetch(repoInfo());

    await expect(restoring).resolves.toBeNull();
    expect(reloaded.current?.kind).toBe('demo');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(reloaded.recents()[0].kind).toBe('demo');
  });

  it('runs the save guard before switching and keeps the current project when preservation fails', async () => {
    mockGitHub();
    const onChange = vi.fn();
    const preserve = vi.fn(async () => { throw new Error('draft unavailable'); });
    const projects = new ProjectManager(onChange, preserve);
    await projects.openGitHub('test/repo');
    const previous = projects.current;

    await expect(projects.openDemo()).rejects.toThrow('draft unavailable');

    expect(preserve).toHaveBeenCalledOnce();
    expect(projects.current).toBe(previous);
    expect(projects.recents()[0].id).toBe(previous?.id);
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('refreshes a newly created source after the outgoing project is saved', async () => {
    const projects = new ProjectManager(vi.fn(), async () => {
      await projects.current?.writeFile?.('README.md', 'last edit before reopening');
    });
    await projects.openDemo();

    const reopened = await projects.openDemo();

    await expect(reopened.readFile('README.md')).resolves.toBe('last edit before reopening');
  });

  it('isolates editable file contents and rename tombstones by GitHub branch', async () => {
    mockGitHub();
    const projects = new ProjectManager(vi.fn());
    const main = await projects.openGitHub('test/repo');
    await main.createFile?.('first.ts', 'main contents');
    await main.renameFile?.('first.ts', 'renamed.ts');

    const other = await projects.openGitHubBranch(main, 'feature/docs');
    expect(other.files).toEqual([]);
    await other.createFile?.('renamed.ts', 'feature contents');
    const restored = await projects.openGitHubBranch(other, 'main');

    expect(restored.files).toEqual(['renamed.ts']);
    expect(restored.removedPaths?.()).toEqual(new Set(['first.ts']));
    await expect(restored.readFile('renamed.ts')).resolves.toBe('main contents');
    await expect(other.readFile('renamed.ts')).resolves.toBe('feature contents');
  });

  it('keeps different file edits made by two open copies of the same branch', async () => {
    mockGitHub();
    const first = await new ProjectManager(vi.fn()).openGitHub('test/repo');
    const second = await new ProjectManager(vi.fn()).openGitHub('test/repo');

    await Promise.all([
      first.createFile?.('first.ts', 'first workspace'),
      second.createFile?.('second.ts', 'second workspace'),
    ]);

    const reopened = await new ProjectManager(vi.fn()).openGitHub('test/repo');
    expect(reopened.files).toEqual(['first.ts', 'second.ts']);
  });
});
