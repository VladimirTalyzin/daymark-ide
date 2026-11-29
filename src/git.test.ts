import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GitController } from './git/controller';
import type { GitHubCommit, GitHubRepo } from './git/github';
import { gitBlobSha } from './git/utils';
import type { FileNode, ProjectSource } from './types';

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

describe('GitController', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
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
    vi.spyOn(controller.client, 'getTree').mockImplementation(async (_owner, _repo, sha) => {
      if (sha === 'new-tree') {
        return await Promise.all(Object.entries(content).map(async ([path, value]) => ({
          path, mode: '100644', type: 'blob' as const, sha: await gitBlobSha(value),
        })));
      }
      return baseTree;
    });
    vi.spyOn(controller.client, 'getUser').mockResolvedValue({ login: 'tester', name: 'Tester', email: 'tester@example.com' });
    const blobs: string[] = [];
    const createBlob = vi.spyOn(controller.client, 'createBlob').mockImplementation(async (_owner, _repo, value) => {
      const sha = await gitBlobSha(value);
      blobs.push(sha);
      return sha;
    });
    const createTree = vi.spyOn(controller.client, 'createTree').mockResolvedValue('new-tree');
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

    controller.stage('src/a.ts');
    expect(controller.stagedCount).toBe(1);
    const pending = await controller.commit('Change a');
    expect(pending.sha).toBe('commit-1');
    expect(controller.pending).toHaveLength(1);
    expect(controller.headSha).toBe('commit-1');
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
    const updateRef = vi.spyOn(controller.client, 'updateRef').mockResolvedValue();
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
  });
});
