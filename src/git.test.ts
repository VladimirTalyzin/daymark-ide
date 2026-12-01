import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GitController } from './git/controller';
import { GitHubError, type GitHubCommit, type GitHubRepo, type GitHubTreeEntry } from './git/github';
import { t } from './i18n';
import { loadOverlay, loadPending, savePending, saveRemote, writeOverlay, type PendingCommit, type RemoteConfig } from './git/storage';
import type { StagedFile } from './git/staging';
import { gitBlobSha } from './git/utils';
import type { FileNode, ProjectSource } from './types';

const stagedByBranch = vi.hoisted(() => new Map<string, Map<string, StagedFile>>());

vi.mock('./git/staging', () => {
  const key = ({ owner, repo, branch }: RemoteConfig) => `${owner}/${repo}@${branch}`;
  return {
    readStaging: async (remote: RemoteConfig) => new Map(stagedByBranch.get(key(remote))),
    updateStaging: async (remote: RemoteConfig, change: (files: Map<string, StagedFile>) => void) => {
      const files = new Map(stagedByBranch.get(key(remote)));
      change(files);
      stagedByBranch.set(key(remote), files);
      return new Map(files);
    },
  };
});

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => { map.delete(key); },
    setItem: (key, value) => { map.set(key, value); },
  };
}

const repo: GitHubRepo = {
  name: 'repo', full_name: 'test/repo', owner: { login: 'test' },
  default_branch: 'main', private: false,
};

function remoteCommit(sha: string): GitHubCommit {
  return { sha, message: sha, author: null, committer: null, tree: { sha: `${sha}-tree` } };
}

function pendingCommit(sha: string, parent: string): PendingCommit {
  return { sha, parent, treeSha: `${sha}-tree`, message: sha, createdAt: 1, files: [] };
}

function source(overrides: Partial<ProjectSource> = {}): ProjectSource {
  return {
    id: 'github:test/repo@main', name: 'test/repo', kind: 'github', branch: 'main', owner: 'test', repo: 'repo',
    tree: { name: '', path: '', kind: 'dir', children: [] }, files: [], async readFile() { return ''; }, ...overrides,
  };
}

function configuredController(project: ProjectSource, tree: GitHubTreeEntry[] = [], branch = 'main'): GitController {
  saveRemote(project.id, { owner: 'test', repo: 'repo', branch });
  const git = new GitController(project, 'token');
  const base = remoteCommit('base');
  vi.spyOn(git.client, 'getRepo').mockResolvedValue(repo);
  vi.spyOn(git.client, 'getBranch').mockResolvedValue({ name: branch, commit: base });
  vi.spyOn(git.client, 'getCommit').mockResolvedValue(base);
  vi.spyOn(git.client, 'getTree').mockResolvedValue(tree);
  vi.spyOn(git.client, 'getUser').mockResolvedValue({ login: 'tester' });
  return git;
}

function blob(path: string): GitHubTreeEntry {
  return { path, sha: 'remote-blob', mode: '100644', type: 'blob' };
}

describe('GitController', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    stagedByBranch.clear();
  });

  it('creates a dangling commit and pushes the branch ref', async () => {
    const content: Record<string, string> = {
      'README.md': '# Hello\n',
      'src/a.ts': 'const a = 1;\n',
    };
    const baseShas = new Map<string, string>();
    for (const [path, value] of Object.entries(content)) baseShas.set(path, await gitBlobSha(value));
    const baseTree = [...baseShas.entries()].map(([path, sha]) => ({ path, mode: '100644', type: 'blob' as const, sha }));

    const project: ProjectSource = {
      id: 'github:test/repo',
      name: 'test/repo',
      kind: 'github',
      branch: 'main',
      owner: 'test',
      repo: 'repo',
      tree: { name: '', path: '', kind: 'dir', children: [] } as FileNode,
      files: Object.keys(content),
      async readFile(path) { return content[path]; },
      async writeFile(path, value) { content[path] = value; },
    };

    const repo: GitHubRepo = {
      name: 'repo', full_name: 'test/repo', owner: { login: 'test' },
      default_branch: 'main', private: false,
    };
    const baseCommit: GitHubCommit = {
      sha: 'base-commit', message: 'base', author: null, committer: null, tree: { sha: 'base-tree' },
    };
    const controller = new GitController(project, 'token');
    vi.spyOn(controller.client, 'getRepo').mockResolvedValue(repo);
    vi.spyOn(controller.client, 'getBranch').mockResolvedValue({ name: 'main', commit: baseCommit });
    vi.spyOn(controller.client, 'getCommit').mockResolvedValue(baseCommit);
    let newTree: GitHubTreeEntry[] = [];
    vi.spyOn(controller.client, 'getTree').mockImplementation(async (_owner, _repo, sha) => {
      if (sha === 'new-tree') return newTree;
      return baseTree;
    });
    vi.spyOn(controller.client, 'getBlobText').mockResolvedValue('const a = 1;\n');
    vi.spyOn(controller.client, 'getUser').mockResolvedValue({ login: 'tester', name: 'Tester', email: 'tester@example.com' });
    const blobs: string[] = [];
    const createBlob = vi.spyOn(controller.client, 'createBlob').mockImplementation(async (_owner, _repo, value) => {
      const sha = await gitBlobSha(value);
      blobs.push(sha);
      return sha;
    });
    const createTree = vi.spyOn(controller.client, 'createTree').mockImplementation(async (_owner, _repo, entries) => {
      const paths = new Set(entries.map(({ path }) => path));
      newTree = [...baseTree.filter(({ path }) => !paths.has(path))];
      for (const { path, sha, mode } of entries) {
        if (sha) newTree.push({ path, sha, mode: mode ?? '100644', type: 'blob' });
      }
      return 'new-tree';
    });
    const createCommit = vi.spyOn(controller.client, 'createCommit').mockResolvedValue({
      sha: 'commit-1', message: 'Change a', author: null, committer: null, tree: { sha: 'new-tree' },
    });
    const updateRef = vi.spyOn(controller.client, 'updateRef').mockResolvedValue();
    const createRef = vi.spyOn(controller.client, 'createRef').mockResolvedValue();

    await controller.load();
    expect(controller.files).toEqual([]);
    content['src/a.ts'] = 'const a = 2;\n';
    await controller.refreshStatus();
    expect(controller.files.map((file) => [file.path, file.status])).toEqual([['src/a.ts', 'modified']]);

    await controller.stage('src/a.ts');
    content['src/a.ts'] = 'const a = 1;\n';
    await controller.refreshStatus();
    expect(controller.stagedCount).toBe(1);
    expect(controller.files).toEqual([]);
    expect(controller.unstagedFiles).toEqual([{ path: 'src/a.ts', status: 'modified', staged: false }]);
    await expect(controller.getDiff('src/a.ts', 'staged')).resolves.toEqual({
      original: 'const a = 1;\n', modified: 'const a = 2;\n',
    });
    await expect(controller.getDiff('src/a.ts', 'working-staged')).resolves.toEqual({
      original: 'const a = 2;\n', modified: 'const a = 1;\n',
    });
    const pending = await controller.commit('Change a');
    expect(pending.sha).toBe('commit-1');
    expect(controller.pending).toHaveLength(1);
    expect(controller.headSha).toBe('commit-1');
    expect(controller.stagedCount).toBe(0);
    expect(controller.unstagedFiles).toEqual([{ path: 'src/a.ts', status: 'modified', staged: false }]);
    expect(createBlob).toHaveBeenCalledTimes(1);
    expect(blobs[0]).toBe(await gitBlobSha('const a = 2;\n'));
    expect(createTree).toHaveBeenCalledWith('test', 'repo', [{ path: 'src/a.ts', mode: '100644', type: 'blob', sha: blobs[0] }], 'base-tree');
    expect(createCommit).toHaveBeenCalledWith('test', 'repo', expect.objectContaining({ tree: 'new-tree', parents: ['base-commit'] }));
    expect(updateRef).not.toHaveBeenCalled();
    expect(createRef).not.toHaveBeenCalled();

    await controller.push();
    expect(updateRef).toHaveBeenCalledWith('test', 'repo', 'main', 'commit-1');
    expect(controller.pending).toHaveLength(0);
    expect(controller.remoteHeadSha).toBe('commit-1');
  });

  it('publishes an empty repository, creates the initial commit and ref', async () => {
    const content: Record<string, string> = { 'README.md': '# New\n' };
    const project: ProjectSource = {
      id: 'local:new-project', name: 'new-project', kind: 'local', branch: 'main',
      tree: { name: '', path: '', kind: 'dir', children: [] } as FileNode,
      files: Object.keys(content),
      async readFile(path) { return content[path]; },
      async writeFile(path, value) { content[path] = value; },
      async createFile(path, value) { content[path] = value; this.files = [...this.files, path]; },
    };
    const repo: GitHubRepo = {
      name: 'new-project', full_name: 'tester/new-project', owner: { login: 'tester' },
      default_branch: 'main', private: false,
    };
    const controller = new GitController(project, 'token');
    vi.spyOn(controller.client, 'getUser').mockResolvedValue({ login: 'tester', name: 'Tester', email: 't@example.com' });
    const createRepo = vi.spyOn(controller.client, 'createRepo').mockResolvedValue(repo);
    vi.spyOn(controller.client, 'getRepo').mockResolvedValue(repo);
    let branchSha: string | undefined;
    vi.spyOn(controller.client, 'hasBranches').mockImplementation(async () => Boolean(branchSha));
    const getBranch = vi.spyOn(controller.client, 'getBranch').mockImplementation(async () =>
      branchSha ? { name: 'main', commit: { sha: branchSha, message: 'bootstrap', author: null, committer: null } } : null,
    );
    vi.spyOn(controller.client, 'getCommit').mockResolvedValue({
      sha: 'bootstrap-commit', message: 'bootstrap', author: null, committer: null, tree: { sha: 'bootstrap-tree' },
    });
    const getTree = vi.spyOn(controller.client, 'getTree').mockImplementation(async (_owner, _repo, sha) => {
      if (sha === 'bootstrap-tree') return [{ path: '.gitkeep', mode: '100644', type: 'blob', sha: 'init-blob' }];
      return await Promise.all(Object.entries(content).map(async ([path, value]) => ({
        path, mode: '100644', type: 'blob' as const, sha: await gitBlobSha(value),
      })));
    });
    const putFile = vi.spyOn(controller.client, 'putFile').mockImplementation(async () => {
      branchSha = 'bootstrap-commit';
      return { commit: { sha: 'bootstrap-commit' } };
    });
    vi.spyOn(controller.client, 'createBlob').mockImplementation(async (_owner, _repo, value) => gitBlobSha(value));
    const createTree = vi.spyOn(controller.client, 'createTree').mockResolvedValue('initial-tree');
    const createCommit = vi.spyOn(controller.client, 'createCommit').mockResolvedValue({
      sha: 'initial-commit', message: 'Initial commit', author: null, committer: null, tree: { sha: 'initial-tree' },
    });
    const updateRef = vi.spyOn(controller.client, 'updateRef').mockImplementation(async (_owner, _repo, _branch, sha) => { branchSha = sha; });
    const createRef = vi.spyOn(controller.client, 'createRef').mockResolvedValue();

    const remote = await controller.publishNew({ name: 'new-project', private: false });

    expect(createRepo).toHaveBeenCalledWith({ name: 'new-project', description: undefined, private: false });
    expect(putFile).toHaveBeenCalledWith('tester', 'new-project', '.gitkeep', expect.any(String), '\n', 'main');
    expect(getBranch).toHaveBeenCalled();
    expect(createTree).toHaveBeenCalledWith('tester', 'new-project', expect.any(Array), undefined);
    expect(createCommit).toHaveBeenCalledWith('tester', 'new-project', expect.objectContaining({ parents: [] }));
    expect(updateRef).toHaveBeenCalledWith('tester', 'new-project', 'main', 'initial-commit', true);
    expect(createRef).not.toHaveBeenCalled();
    expect(remote).toEqual({ owner: 'tester', repo: 'new-project', branch: 'main' });
    expect(controller.pending).toHaveLength(0);
    expect(controller.remoteHeadSha).toBe('initial-commit');
    expect(getTree).toHaveBeenCalledWith('tester', 'new-project', 'bootstrap-tree');
    await expect(controller.createBranch('feature/first')).resolves.toBe('feature/first');
    expect(createRef).toHaveBeenCalledExactlyOnceWith('tester', 'new-project', 'feature/first', 'initial-commit');
  });

  it('marks only files confirmed missing as local deletions', async () => {
    const paths = ['.env', 'vendor/readme.txt', 'too-large.ts', 'denied.ts', 'gone-from-tree.ts', 'gone-before-refresh.ts'];
    let restored = false;
    const project = source({
      kind: 'local', id: 'local:working', files: ['too-large.ts', 'denied.ts', 'gone-before-refresh.ts'],
      async readFile() { throw new Error('Cannot read this file'); },
      async fileExists(path) {
        if (path === 'denied.ts') throw new DOMException('Permission denied', 'NotAllowedError');
        if (path === 'gone-from-tree.ts') return restored;
        return path !== 'gone-before-refresh.ts';
      },
    });
    const git = configuredController(project, paths.map(blob));
    await git.load();
    expect(git.files.map(({ path, status }) => [path, status])).toEqual([
      ['gone-before-refresh.ts', 'deleted'], ['gone-from-tree.ts', 'deleted'],
    ]);
    restored = true;
    await expect(git.stage('gone-from-tree.ts')).rejects.toThrow('gone-from-tree.ts');
    expect(git.stagedCount).toBe(0);
  });

  it('keeps a staged deletion when a file is recreated before commit', async () => {
    const path = 'deleted.ts';
    const project = source({
      kind: 'local', files: [],
      async readFile() { return 'new working file'; },
      async fileExists() { return project.files.includes(path); },
    });
    const git = configuredController(project, [blob(path)]);
    await git.load();
    await git.stage(path);
    project.files.push(path);
    await git.refreshStatus();
    expect(git.stagedFiles).toEqual([{ path, status: 'deleted', staged: true }]);
    expect(git.unstagedFiles).toEqual([{ path, status: 'added', staged: false }]);
    const createBlob = vi.spyOn(git.client, 'createBlob');
    const createTree = vi.spyOn(git.client, 'createTree').mockResolvedValue('new-tree');
    vi.spyOn(git.client, 'createCommit').mockResolvedValue(remoteCommit('delete'));
    await git.commit('Delete file');
    expect(createBlob).not.toHaveBeenCalled();
    expect(createTree).toHaveBeenCalledWith('test', 'repo', [{ path, mode: '100644', type: 'blob', sha: null }], 'base-tree');
  });

  it('recovers snapshots on reload, isolates branches, and requires review of path-only staging', async () => {
    let value = 'old';
    const project = source({ files: ['file.ts'], async readFile() { return value; } });
    localStorage.setItem('daymark.git.staged.test/repo@main', JSON.stringify(['file.ts']));
    const git = configuredController(project);
    await git.load();
    expect(git.legacyStagedPaths).toEqual(['file.ts']);
    await expect(git.commit('Do not silently migrate')).rejects.toThrow();
    expect(await git.stageAll()).toBe(1);
    expect(git.legacyStagedPaths).toEqual([]);
    value = 'changed after Stage';

    const feature = configuredController(project, [], 'feature/next');
    await feature.load();
    expect(feature.stagedCount).toBe(0);
    expect(feature.pullRequestUrl()).toBe('https://github.com/test/repo/compare/main...feature%2Fnext?expand=1');

    const reloaded = configuredController(project);
    await reloaded.load();
    expect(reloaded.pullRequestUrl()).toBeUndefined();
    expect(reloaded.stagedCount).toBe(1);
    expect(reloaded.unstagedFiles).toEqual([{ path: 'file.ts', status: 'modified', staged: false }]);
    await expect(reloaded.getDiff('file.ts', 'staged')).resolves.toEqual({ original: '', modified: 'old' });
  });

  it('keeps staged bytes after a failed upload and does not commit later edits on retry', async () => {
    let value = 'approved';
    const git = configuredController(source({ files: ['file.ts'], async readFile() { return value; } }));
    await git.load();
    await git.stage('file.ts');
    const upload = vi.spyOn(git.client, 'createBlob').mockRejectedValueOnce(new Error('Connection interrupted'))
      .mockResolvedValueOnce('new-blob');
    await expect(git.commit('Approved')).rejects.toThrow('Connection interrupted');
    expect(git.stagedCount).toBe(1);
    value = 'later edit';
    vi.spyOn(git.client, 'createTree').mockResolvedValue('new-tree');
    vi.spyOn(git.client, 'createCommit').mockResolvedValue(remoteCommit('approved'));
    await git.commit('Approved');
    expect(upload.mock.calls).toEqual([
      ['test', 'repo', 'approved'],
      ['test', 'repo', 'approved'],
    ]);
  });

  it('requires review if another controller updates the staged snapshot', async () => {
    let value = 'reviewed';
    const project = source({ files: ['file.ts'], async readFile() { return value; } });
    const git = configuredController(project);
    await git.load();
    await git.stage('file.ts');
    value = 'staged elsewhere';
    const other = configuredController(project);
    await other.load();
    await other.stage('file.ts');

    const upload = vi.spyOn(git.client, 'createBlob');
    await expect(git.commit('Reviewed')).rejects.toThrow(t('git.reviewStage'));
    expect(upload).not.toHaveBeenCalled();
    await expect(git.getDiff('file.ts', 'staged')).resolves.toEqual({ original: '', modified: 'staged elsewhere' });
  });

  it('uses explicit GitHub tombstones and never treats unlisted or unreadable blobs as deleted', async () => {
    const fileExists = vi.fn(async () => false);
    const git = configuredController(source({
      files: ['renamed.ts', 'unreadable.ts', 'old-unmodified.ts'],
      modifiedPaths: () => new Set(['renamed.ts', 'unreadable.ts']),
      removedPaths: () => new Set(['old.ts']),
      async readFile() { throw new Error('Cannot read this file'); },
      fileExists,
    }), ['old.ts', 'unreadable.ts', 'unlisted.ts'].map(blob));
    await git.load();
    expect(fileExists).not.toHaveBeenCalled();
    expect(git.files.map(({ path, status }) => [path, status])).toEqual([
      ['old.ts', 'deleted'], ['renamed.ts', 'added'],
    ]);
  });

  it('creates a branch at the fetched remote tip without including pending commits', async () => {
    const git = configuredController(source());
    await git.load();
    git.pending = [pendingCommit('pending', 'base')];
    const tip = remoteCommit('new-tip');
    vi.mocked(git.client.getBranch).mockResolvedValue({ name: 'main', commit: tip });
    const list = vi.spyOn(git.client, 'listBranches').mockResolvedValue([{ name: 'main', commit: tip }]);
    const createRef = vi.spyOn(git.client, 'createRef').mockResolvedValue();
    expect(await git.listBranches()).toEqual([{ name: 'main', commit: tip }]);
    expect(list).toHaveBeenCalledWith('test', 'repo');
    await expect(git.createBranch(' feature/new ')).resolves.toBe('feature/new');
    expect(createRef).toHaveBeenCalledWith('test', 'repo', 'feature/new', 'new-tip');
    expect(git.pending.map(({ sha }) => sha)).toEqual(['pending']);
    expect(git.branch).toBe('main');
  });

  it('compares a rejected push and can publish its full chain without modifying the source branch', async () => {
    const chain = [pendingCommit('first', 'base'), pendingCommit('last', 'first')];
    savePending('test', 'repo', 'main', chain);
    const git = configuredController(source());
    await git.load();
    const updateRef = vi.spyOn(git.client, 'updateRef').mockRejectedValue(new GitHubError('Update is not a fast forward', 422, 'conflict'));
    await expect(git.push()).rejects.toMatchObject({ status: 422 });
    expect(git.pushBlocked).toBe(true);
    expect(git.canPush).toBe(false);
    const tip = remoteCommit('remote-new');
    vi.mocked(git.client.getBranch).mockResolvedValue({ name: 'main', commit: tip });
    vi.mocked(git.client.getCommit).mockResolvedValue(tip);
    const compare = vi.spyOn(git.client, 'compareCommits').mockResolvedValue({ status: 'diverged', ahead_by: 2, behind_by: 1 });
    await expect(git.fetchAndComparePending()).resolves.toEqual({
      status: 'diverged', ahead_by: 2, behind_by: 1, remoteSha: 'remote-new', pendingSha: 'last',
    });
    expect(compare).toHaveBeenCalledWith('test', 'repo', 'remote-new', 'last');
    const createRef = vi.spyOn(git.client, 'createRef').mockResolvedValue();
    await expect(git.publishPendingToBranch('recovery/fix')).resolves.toEqual({ branch: 'recovery/fix', commit: chain[1] });
    expect(createRef).toHaveBeenCalledWith('test', 'repo', 'recovery/fix', 'last');
    expect(updateRef).toHaveBeenCalledExactlyOnceWith('test', 'repo', 'main', 'last');
    expect(git.branch).toBe('main');
    expect(git.pending).toEqual(chain);
    expect(loadPending('test', 'repo', 'main')).toEqual(chain);
  });

  it('distinguishes a generic ref validation error from a verified non-fast-forward rejection', async () => {
    savePending('test', 'repo', 'main', [pendingCommit('last', 'base')]);
    const git = configuredController(source());
    await git.load();
    const error = new GitHubError('Reference update failed', 422, 'conflict');
    vi.spyOn(git.client, 'updateRef').mockRejectedValue(error);
    const compare = vi.spyOn(git.client, 'compareCommits').mockResolvedValue({ status: 'diverged', ahead_by: 1, behind_by: 1 });
    await expect(git.push()).rejects.toBe(error);
    expect(git.errorMessage(error)).toBe('Reference update failed');
    expect(git.pushBlocked).toBe(false);
    expect(compare).not.toHaveBeenCalled();

    vi.mocked(git.client.getBranch).mockResolvedValue({ name: 'main', commit: remoteCommit('advanced') });
    await expect(git.push()).rejects.toThrow('Non-fast-forward');
    expect(compare).toHaveBeenCalledWith('test', 'repo', 'advanced', 'last');
    expect(git.pushBlocked).toBe(true);
  });

  it('does not bootstrap a missing branch in a repository that already has branches', async () => {
    const git = configuredController(source({
      id: 'local:working', kind: 'local', files: ['main.ts'], async readFile() { return 'const x = 1;'; },
    }), [], 'missing');
    vi.mocked(git.client.getBranch).mockResolvedValue(null);
    vi.spyOn(git.client, 'hasBranches').mockResolvedValue(true);
    const putFile = vi.spyOn(git.client, 'putFile');
    await git.load();
    await git.stageAll();
    await expect(git.commit('Add file')).rejects.toMatchObject({ status: 404 });
    expect(putFile).not.toHaveBeenCalled();
  });

  it('does not force-replace an initial bootstrap after the remote advances', async () => {
    const pending = { ...pendingCommit('initial', 'base'), force: true, bootstrapSha: 'base' };
    savePending('test', 'repo', 'main', [pending]);
    const git = configuredController(source());
    await git.load();
    vi.mocked(git.client.getBranch).mockResolvedValue({ name: 'main', commit: remoteCommit('remote-new') });
    const updateRef = vi.spyOn(git.client, 'updateRef');
    await expect(git.push()).rejects.toMatchObject({ status: 422 });
    expect(updateRef).not.toHaveBeenCalled();
    expect(git.pushBlocked).toBe(true);
    expect(git.pending).toEqual([pending]);
  });

  it('migrates the legacy overlay once, only to its assigned branch', () => {
    localStorage.setItem('daymark.git.overlay.test/repo', JSON.stringify({ 'README.md': 'legacy' }));
    expect(loadOverlay('test', 'repo', 'main', 'feature')).toEqual({});
    writeOverlay('test', 'repo', 'feature', { 'removed.ts': null });
    expect(loadOverlay('test', 'repo', 'feature', 'feature')).toEqual({ 'README.md': 'legacy', 'removed.ts': null });
    expect(localStorage.getItem('daymark.git.overlay.test/repo')).toBeNull();
    expect(loadOverlay('test', 'repo', 'feature')).toEqual({ 'README.md': 'legacy', 'removed.ts': null });
    expect(loadOverlay('test', 'repo', 'main')).toEqual({});
  });
});
