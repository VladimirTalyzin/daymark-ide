import ignore from 'ignore';
import type { ProjectSource } from '../types';
import { t } from '../i18n';
import { GitHubClient, GitHubError, type GitHubBranch, type GitHubCommit, type GitHubComparison, type GitHubRepo, type GitHubUser, type GitHubTreeEntry } from './github';
import {
  loadPending, loadRemote, loadStaged, savePending, saveRemote, saveStaged,
  type PendingCommit, type RemoteConfig,
} from './storage';
import { gitBlobSha, parseRepoInput, shortSha } from './utils';

export type GitFileStatus = 'added' | 'modified' | 'deleted' | 'ignored';

export interface GitFile {
  path: string;
  status: GitFileStatus;
  staged: boolean;
}

export interface PendingComparison extends GitHubComparison {
  remoteSha: string;
  pendingSha: string;
}

function isNonFastForward(error: unknown): boolean {
  return error instanceof GitHubError && error.kind === 'conflict'
    && /\b(?:not (?:a )?|non[-_ ]?)fast[-_ ]?forward\b/i.test(error.message);
}

export const GITIGNORE_TEMPLATES: Record<'node' | 'python' | 'php' | 'generic', string> = {
  node: [
    'node_modules/',
    'dist/',
    'build/',
    '.vite/',
    '.cache/',
    '.npm-cache/',
    'coverage/',
    '.DS_Store',
    '*.log',
    '.env',
    '.env.*',
    '!.env.example',
  ].join('\n') + '\n',
  python: [
    '__pycache__/',
    '*.py[cod]',
    '*.egg-info/',
    '.venv/',
    'venv/',
    '.pytest_cache/',
    '.mypy_cache/',
    '.ruff_cache/',
    'dist/',
    'build/',
    '.env',
    '.DS_Store',
  ].join('\n') + '\n',
  php: [
    'vendor/',
    '.phpunit.cache/',
    'var/cache/',
    'var/log/',
    'public/build/',
    '.env',
    '.env.local',
    '.DS_Store',
  ].join('\n') + '\n',
  generic: [
    '.DS_Store',
    'Thumbs.db',
    '*.log',
    '*.tmp',
    '.env',
    '.env.*',
    '!.env.example',
  ].join('\n') + '\n',
};

export class GitController {
  readonly client: GitHubClient;
  remote: RemoteConfig | null = null;
  repo: GitHubRepo | null = null;
  remoteHeadSha: string | undefined;
  headSha: string | undefined;
  headTreeSha: string | undefined;
  remoteTreeSha: string | undefined;
  files: GitFile[] = [];
  pending: PendingCommit[] = [];
  commits: GitHubCommit[] = [];
  user: GitHubUser | null = null;
  loaded = false;
  pushBlocked = false;
  private staged = new Set<string>();
  private baseTrees = new Map<string, Map<string, string>>();
  private statusQueue: Promise<void> = Promise.resolve();

  constructor(
    readonly project: ProjectSource,
    readonly token?: string,
    private readonly onProgress?: (message: string) => void,
  ) {
    this.client = new GitHubClient(token);
  }

  get hasRemote(): boolean {
    return Boolean(this.remote);
  }

  get branch(): string {
    return this.remote?.branch || this.project.branch || 'main';
  }

  get ahead(): number {
    return this.pending.length;
  }

  get stagedPaths(): string[] {
    return [...this.staged];
  }

  get stagedCount(): number {
    return this.files.filter((file) => this.staged.has(file.path) && file.status !== 'ignored').length;
  }

  get dirtyCount(): number {
    return this.files.filter((file) => file.status !== 'ignored').length;
  }

  get canPush(): boolean {
    return Boolean(this.remote && this.pending.length && this.token && !this.pushBlocked);
  }

  get canSwitchBranches(): boolean {
    const { project, remote } = this;
    return Boolean(project.kind === 'github' && remote && project.branch === remote.branch
      && project.owner?.toLowerCase() === remote.owner.toLowerCase()
      && project.repo?.toLowerCase() === remote.repo.toLowerCase());
  }

  get canCommit(): boolean {
    return Boolean(this.remote && this.token && this.stagedCount);
  }

  getAccount(): GitHubUser | null {
    return this.user;
  }

  async load(): Promise<void> {
    this.remote = this.resolveRemote();
    this.loaded = false;
    this.pushBlocked = false;
    this.baseTrees.clear();
    if (!this.remote) {
      this.files = [];
      this.pending = [];
      this.staged.clear();
      this.loaded = true;
      return;
    }
    this.repo = await this.client.getRepo(this.remote.owner, this.remote.repo);
    const branch = this.remote.branch || this.repo.default_branch || 'main';
    this.remote = { ...this.remote, branch };
    saveRemote(this.project.id, this.remote);
    this.pending = loadPending(this.remote.owner, this.remote.repo, branch);
    this.staged = new Set(loadStaged(this.remote.owner, this.remote.repo, branch));
    await this.fetchRemoteHead();
    if (this.pending.length) {
      const last = this.pending[this.pending.length - 1];
      this.headSha = last.sha;
      this.headTreeSha = last.treeSha;
    } else {
      this.headSha = this.remoteHeadSha;
      this.headTreeSha = this.remoteTreeSha;
    }
    if (this.token) {
      this.user = await this.client.getUser().catch(() => null);
    }
    await this.refreshStatus();
    this.loaded = true;
  }

  async refresh(): Promise<void> {
    if (!this.remote) return;
    await this.fetchRemoteHead();
    if (!this.pending.length) {
      this.headSha = this.remoteHeadSha;
      this.headTreeSha = this.remoteTreeSha;
    }
    await this.refreshStatus();
  }

  refreshStatus(): Promise<void> {
    const refresh = this.statusQueue.then(() => this.updateStatus());
    this.statusQueue = refresh.catch(() => undefined);
    return refresh;
  }

  private async updateStatus(): Promise<void> {
    if (!this.remote) {
      this.files = [];
      return;
    }
    this.baseTrees.clear();
    const matcher = await this.readIgnore();
    const base = await this.treeForBase(this.headTreeSha);
    const changed: GitFile[] = [];
    const unavailable = new Set<string>();
    const changedPaths = this.project.modifiedPaths?.();
    const removedPaths = this.project.removedPaths?.();
    const allPaths = new Set(this.project.files);

    for (const path of allPaths) {
      const baseSha = base.get(path);
      let status: GitFileStatus | null = null;
      if (path !== '.gitignore' && matcher?.ignores(path)) {
        status = 'ignored';
      } else if (changedPaths && !changedPaths.has(path)) {
        continue;
      } else if (!baseSha) {
        status = 'added';
      } else {
        try {
          const content = await this.project.readFile(path);
          const sha = await gitBlobSha(content);
          status = sha === baseSha ? null : 'modified';
        } catch {
          if (await this.isMissing(path).catch(() => false)) status = 'deleted';
          else unavailable.add(path);
        }
      }
      if (status) changed.push({ path, status, staged: this.staged.has(path) && status !== 'ignored' });
    }

    // The visible tree excludes files, and a read can fail for reasons other than deletion.
    const deletionCandidates = removedPaths ?? (this.project.fileExists ? base.keys() : []);
    for (const path of deletionCandidates) {
      if (!base.has(path) || allPaths.has(path) || (path !== '.gitignore' && matcher?.ignores(path))) continue;
      try {
        if (await this.isMissing(path)) changed.push({ path, status: 'deleted', staged: this.staged.has(path) });
      } catch {
        unavailable.add(path);
      }
    }

    changed.sort((a, b) => a.path.localeCompare(b.path));
    this.files = changed;
    const valid = new Set(changed.filter((file) => file.status !== 'ignored').map((file) => file.path));
    this.staged = new Set([...this.staged].filter((path) => valid.has(path) || unavailable.has(path)));
    this.saveStaged();
  }

  private async isMissing(path: string): Promise<boolean> {
    if (this.project.kind === 'github') return this.project.removedPaths?.().has(path) ?? false;
    return (await this.project.fileExists?.(path)) === false;
  }

  private resolveRemote(): RemoteConfig | null {
    const stored = loadRemote(this.project.id)
      ?? (this.project.legacyStorageId ? loadRemote(this.project.legacyStorageId) : null);
    if (stored) return stored;
    if (this.project.kind === 'github' && this.project.owner && this.project.repo) {
      return { owner: this.project.owner, repo: this.project.repo, branch: this.project.branch || 'main' };
    }
    return null;
  }

  private async fetchRemoteHead(): Promise<void> {
    if (!this.remote) return;
    const branch = await this.client.getBranch(this.remote.owner, this.remote.repo, this.remote.branch);
    if (!branch) {
      this.remoteHeadSha = undefined;
      this.remoteTreeSha = undefined;
      return;
    }
    const commit = await this.client.getCommit(this.remote.owner, this.remote.repo, branch.commit.sha);
    this.remoteHeadSha = branch.commit.sha;
    this.remoteTreeSha = commit.tree?.sha;
  }

  private async readIgnore(): Promise<ReturnType<typeof ignore> | null> {
    if (!this.project.files.includes('.gitignore')) return null;
    try {
      const content = await this.project.readFile('.gitignore');
      const matcher = ignore();
      matcher.add(content);
      return matcher;
    } catch (error) {
      if (await this.isMissing('.gitignore')) return null;
      throw error;
    }
  }

  private async treeForBase(sha: string | undefined): Promise<Map<string, string>> {
    if (!sha) return new Map();
    const cached = this.baseTrees.get(sha);
    if (cached) return cached;
    const tree = await this.client.getTree(this.remote!.owner, this.remote!.repo, sha);
    const map = new Map<string, string>();
    for (const entry of tree) {
      if (entry.type === 'blob') map.set(entry.path, entry.sha);
    }
    this.baseTrees.set(sha, map);
    return map;
  }

  stage(path: string): void {
    const file = this.files.find((item) => item.path === path);
    if (!file || file.status === 'ignored') return;
    this.staged.add(path);
    file.staged = true;
    this.saveStaged();
  }

  unstage(path: string): void {
    this.staged.delete(path);
    const file = this.files.find((item) => item.path === path);
    if (file) file.staged = false;
    this.saveStaged();
  }

  stageAll(): number {
    let count = 0;
    for (const file of this.files) {
      if (file.status === 'ignored' || this.staged.has(file.path)) continue;
      this.staged.add(file.path);
      file.staged = true;
      count++;
    }
    this.saveStaged();
    return count;
  }

  unstageAll(): number {
    const count = this.staged.size;
    this.staged.clear();
    for (const file of this.files) file.staged = false;
    this.saveStaged();
    return count;
  }

  async applyIgnore(): Promise<number> {
    const matcher = await this.readIgnore();
    if (!matcher) return 0;
    let count = 0;
    for (const path of [...this.staged]) {
      if (path !== '.gitignore' && matcher.ignores(path)) {
        this.staged.delete(path);
        count++;
      }
    }
    this.saveStaged();
    await this.refreshStatus();
    return count;
  }

  async createGitignore(template: keyof typeof GITIGNORE_TEMPLATES): Promise<boolean> {
    if (this.project.files.includes('.gitignore')) return false;
    if (!this.project.createFile) throw new Error(t('git.error.createFile'));
    await this.project.createFile('.gitignore', GITIGNORE_TEMPLATES[template]);
    await this.refreshStatus();
    this.stage('.gitignore');
    return true;
  }

  async ignoreFile(path: string): Promise<void> {
    let content = '';
    if (this.project.files.includes('.gitignore')) {
      content = await this.project.readFile('.gitignore');
    }
    const pattern = `/${path}`;
    if (!content.split(/\r?\n/).includes(pattern)) {
      const next = `${content.replace(/\s*$/, '')}${content.trim() ? '\n' : ''}${pattern}\n`;
      if (this.project.files.includes('.gitignore') && this.project.writeFile) {
        await this.project.writeFile('.gitignore', next);
      } else if (this.project.createFile) {
        await this.project.createFile('.gitignore', next);
      }
    }
    await this.refreshStatus();
    this.stage('.gitignore');
  }

  async getDiff(path: string, base: 'head' | 'remote' | string): Promise<{ original: string; modified: string }> {
    if (!this.remote) throw new Error(t('git.noRemoteCommit'));
    let working = '';
    if (this.project.files.includes(path)) {
      try {
        working = await this.project.readFile(path);
      } catch (error) {
        if (!(await this.isMissing(path))) throw error;
      }
    }
    const tree = await this.treeForBase(
      base === 'head' ? this.headTreeSha : base === 'remote' ? this.remoteTreeSha : base,
    );
    const sha = tree.get(path);
    const original = sha ? await this.client.getBlobText(this.remote.owner, this.remote.repo, sha) : '';
    return { original, modified: working };
  }

  async loadCommits(): Promise<GitHubCommit[]> {
    if (!this.remote) {
      this.commits = [];
      return [];
    }
    this.commits = await this.client.listCommits(this.remote.owner, this.remote.repo, this.branch);
    return this.commits;
  }

  async listBranches(): Promise<GitHubBranch[]> {
    if (!this.remote) throw new Error(t('git.noRemoteCommit'));
    return this.client.listBranches(this.remote.owner, this.remote.repo);
  }

  async createBranch(name: string): Promise<string> {
    if (!this.remote) throw new Error(t('git.noRemoteCommit'));
    if (!this.token) throw new Error(t('git.connectToCommit'));
    const branch = name.trim();
    if (!branch) throw new Error(t('git.branchNameRequired'));
    const source = await this.client.getBranch(this.remote.owner, this.remote.repo, this.branch);
    if (!source) throw new Error(t('git.branchNeedsCommit'));
    await this.client.createRef(this.remote.owner, this.remote.repo, branch, source.commit.sha);
    return branch;
  }

  async fetchAndComparePending(): Promise<PendingComparison | null> {
    await this.refresh();
    const pendingSha = this.pending.at(-1)?.sha;
    const remoteSha = this.remoteHeadSha;
    if (!this.remote || !pendingSha || !remoteSha) return null;
    const comparison = await this.client.compareCommits(this.remote.owner, this.remote.repo, remoteSha, pendingSha);
    if (this.pending.at(-1)?.sha === pendingSha) {
      const bootstrapSha = this.pending[0].bootstrapSha;
      this.pushBlocked = comparison.status === 'diverged' && remoteSha !== bootstrapSha;
      if (comparison.status === 'behind' || comparison.status === 'identical') {
        this.pending = [];
        this.savePending();
        this.headSha = remoteSha;
        this.headTreeSha = this.remoteTreeSha;
        await this.refreshStatus();
      }
    }
    return { ...comparison, remoteSha, pendingSha };
  }

  async publishPendingToBranch(name: string): Promise<{ branch: string; commit: PendingCommit }> {
    if (!this.remote) throw new Error(t('git.noRemoteCommit'));
    if (!this.token) throw new Error(t('git.connectToCommit'));
    const branch = name.trim();
    if (!branch) throw new Error(t('git.branchNameRequired'));
    const commit = this.pending.at(-1);
    if (!commit) throw new Error(t('git.nothingToPush'));
    if (branch === this.branch) throw new Error(t('git.error.refExists'));
    const { owner, repo } = this.remote;
    try {
      await this.client.createRef(owner, repo, branch, commit.sha);
    } catch (error) {
      if (!(error instanceof GitHubError) || (error.kind !== 'conflict' && error.kind !== 'network')) throw error;
      const existing = await this.client.getBranch(owner, repo, branch).catch(() => null);
      if (existing?.commit.sha !== commit.sha) throw error;
    }
    return { branch, commit };
  }

  async commit(message: string): Promise<PendingCommit> {
    if (!this.remote) throw new Error(t('git.noRemoteCommit'));
    if (!this.token) throw new Error(t('git.connectToCommit'));
    const text = message.trim();
    if (!text) throw new Error(t('git.messageRequired'));
    if (!this.stagedCount) throw new Error(t('git.stageToCommit'));

    // Git Data endpoints return 409 on a repository that has never had a commit.
    // The Contents API can create that first commit; afterwards a root commit can
    // replace it (force) while keeping the visible history to a single commit.
    let rootCommit = false;
    if (!this.remoteHeadSha && !this.pending.length) {
      // Re-check right before initializing: another client may have pushed.
      await this.fetchRemoteHead();
      if (this.remoteHeadSha) {
        this.headSha = this.remoteHeadSha;
        this.headTreeSha = this.remoteTreeSha;
        await this.refreshStatus();
      } else {
        await this.initializeEmptyRepository();
        rootCommit = true;
      }
    }

    const stagedFiles = this.files.filter((file) => this.staged.has(file.path) && file.status !== 'ignored');
    if (!stagedFiles.length) throw new Error(t('git.stageToCommit'));

    const user = this.user ?? await this.client.getUser();
    this.user = user;
    const author = {
      name: user.name || user.login,
      email: user.email || `${user.login}@users.noreply.github.com`,
      date: new Date().toISOString(),
    };
    const entries: { path: string; mode: '100644'; type: 'blob'; sha: string | null }[] = [];
    for (let index = 0; index < stagedFiles.length; index++) {
      const file = stagedFiles[index];
      this.onProgress?.(t('git.progress.upload', { done: index + 1, total: stagedFiles.length, path: file.path }));
      if (file.status === 'deleted') {
        if (!(await this.isMissing(file.path))) throw new Error(t('git.fileChanged', { path: file.path }));
        entries.push({ path: file.path, mode: '100644', type: 'blob', sha: null });
        continue;
      }
      const content = await this.project.readFile(file.path);
      const blobSha = await this.client.createBlob(this.remote.owner, this.remote.repo, content);
      entries.push({ path: file.path, mode: '100644', type: 'blob', sha: blobSha });
    }
    this.onProgress?.(t('git.progress.tree'));
    const treeSha = await this.client.createTree(
      this.remote.owner,
      this.remote.repo,
      entries,
      rootCommit ? undefined : this.headTreeSha,
    );
    this.onProgress?.(t('git.progress.commit'));
    const commit = await this.client.createCommit(this.remote.owner, this.remote.repo, {
      message: text,
      tree: treeSha,
      parents: rootCommit || !this.headSha ? [] : [this.headSha],
      author,
    });
    const pending: PendingCommit = {
      sha: commit.sha,
      treeSha,
      parent: rootCommit ? undefined : this.headSha,
      message: text,
      createdAt: Date.now(),
      files: stagedFiles.map((file) => ({ path: file.path, status: file.status === 'ignored' ? 'modified' : file.status })),
      ...(rootCommit ? { force: true, bootstrapSha: this.remoteHeadSha } : {}),
    };
    this.pending = [...this.pending, pending];
    this.headSha = commit.sha;
    this.headTreeSha = treeSha;
    for (const file of stagedFiles) this.staged.delete(file.path);
    this.savePending();
    this.baseTrees.clear();
    await this.refreshStatus();
    return pending;
  }

  async push(): Promise<PendingCommit> {
    if (!this.remote) throw new Error(t('git.noRemoteCommit'));
    if (!this.token) throw new Error(t('git.connectToCommit'));
    const latest = this.pending[this.pending.length - 1];
    if (!latest) throw new Error(t('git.nothingToPush'));
    if (this.pushBlocked) throw new Error(t('git.error.conflict'));
    this.onProgress?.(t('git.progress.push', { repo: `${this.remote.owner}/${this.remote.repo}` }));
    try {
      if (this.pending[0].force) {
        await this.pushInitialChain(latest, this.pending[0].bootstrapSha);
      } else if (this.remoteHeadSha) {
        await this.client.updateRef(this.remote.owner, this.remote.repo, this.remote.branch, latest.sha);
      } else {
        await this.client.createRef(this.remote.owner, this.remote.repo, this.remote.branch, latest.sha);
      }
    } catch (error) {
      if (isNonFastForward(error)) {
        this.pushBlocked = true;
      } else if (error instanceof GitHubError && error.kind === 'conflict' && await this.remoteHasDiverged(latest)) {
        this.pushBlocked = true;
        throw new GitHubError('Non-fast-forward: the remote and pending commits have diverged', error.status, 'conflict');
      }
      throw error;
    }
    this.remoteHeadSha = latest.sha;
    this.remoteTreeSha = latest.treeSha;
    this.headSha = latest.sha;
    this.headTreeSha = latest.treeSha;
    this.pending = [];
    this.savePending();
    this.baseTrees.clear();
    await this.refreshStatus();
    return latest;
  }

  private async remoteHasDiverged(latest: PendingCommit): Promise<boolean> {
    const { owner, repo, branch } = this.remote!;
    const first = this.pending[0];
    if (!first) return false;
    const remote = await this.client.getBranch(owner, repo, branch).catch(() => null);
    const remoteSha = remote?.commit.sha;
    if (!remoteSha || remoteSha === latest.sha || remoteSha === first.parent || remoteSha === first.bootstrapSha) return false;
    const comparison = await this.client.compareCommits(owner, repo, remoteSha, latest.sha).catch(() => null);
    return comparison?.status === 'diverged';
  }

  private async pushInitialChain(latest: PendingCommit, bootstrapSha: string | undefined): Promise<void> {
    const { owner, repo, branch } = this.remote!;
    const remote = await this.client.getBranch(owner, repo, branch);
    if (remote?.commit.sha === latest.sha) return;
    if (!bootstrapSha || remote?.commit.sha !== bootstrapSha) {
      throw new GitHubError('Non-fast-forward: the bootstrap branch has changed', 422, 'conflict');
    }
    try {
      await this.client.updateRef(owner, repo, branch, latest.sha, true);
    } catch (error) {
      if (!(error instanceof GitHubError) || error.kind !== 'conflict' || this.pending.length > 1) throw error;
      // A protected branch can still accept a descendant of its bootstrap commit.
      const user = this.user ?? await this.client.getUser();
      this.user = user;
      const fallback = await this.client.createCommit(owner, repo, {
        message: latest.message,
        tree: latest.treeSha,
        parents: [bootstrapSha],
        author: {
          name: user.name || user.login,
          email: user.email || `${user.login}@users.noreply.github.com`,
          date: new Date().toISOString(),
        },
      });
      latest.sha = fallback.sha;
      latest.parent = bootstrapSha;
      latest.force = false;
      latest.bootstrapSha = undefined;
      this.headSha = latest.sha;
      this.savePending();
      await this.client.updateRef(owner, repo, branch, latest.sha);
    }
  }

  private async initializeEmptyRepository(): Promise<void> {
    if (!this.remote) throw new Error(t('git.noRemoteCommit'));
    if (await this.client.hasBranches(this.remote.owner, this.remote.repo)) {
      throw new GitHubError('Selected branch was not found in the repository', 404, 'not-found');
    }
    this.onProgress?.(t('git.progress.init'));
    const result = await this.client.putFile(
      this.remote.owner,
      this.remote.repo,
      '.gitkeep',
      t('git.initializeRepository'),
      '\n',
      this.remote.branch,
    );
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.fetchRemoteHead();
      if (this.remoteHeadSha) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!this.remoteHeadSha || this.remoteHeadSha !== result.commit.sha) {
      throw new GitHubError('Repository changed while it was being initialized', 409, 'conflict');
    }
    const bootstrapTree = await this.client.getTree(this.remote.owner, this.remote.repo, this.remoteTreeSha!);
    if (bootstrapTree.some((entry) => entry.type === 'blob' && entry.path !== '.gitkeep')) {
      throw new GitHubError('Repository is no longer empty', 409, 'conflict');
    }
    this.headSha = this.remoteHeadSha;
    this.headTreeSha = this.remoteTreeSha;
    await this.refreshStatus();
  }

  async connectRemote(input: string, branch?: string): Promise<void> {
    let parsed: ReturnType<typeof parseRepoInput>;
    try {
      parsed = parseRepoInput(input);
    } catch {
      throw new Error(t('git.error.repoInvalid'));
    }
    this.remote = { owner: parsed.owner, repo: parsed.repo, branch: branch || parsed.branch || '' };
    saveRemote(this.project.id, this.remote);
    await this.load();
  }

  async publishNew(input: { name: string; description?: string; private: boolean; branch?: string; message?: string }): Promise<{ owner: string; repo: string; branch: string }> {
    if (!this.token) throw new Error(t('git.connectToCommit'));
    this.onProgress?.(t('git.progress.repo'));
    const repo = await this.client.createRepo({
      name: input.name,
      description: input.description,
      private: input.private,
    });
    this.remote = {
      owner: repo.owner.login,
      repo: repo.name,
      branch: input.branch || repo.default_branch || 'main',
    };
    saveRemote(this.project.id, this.remote);
    this.onProgress?.(t('git.progress.prepare'));
    await this.load();
    this.stageAll();
    if (this.stagedCount) {
      await this.commit(input.message || 'Initial commit');
      await this.push();
    }
    return { ...this.remote };
  }

  private savePending(): void {
    if (!this.remote) return;
    savePending(this.remote.owner, this.remote.repo, this.remote.branch, this.pending);
  }

  private saveStaged(): void {
    if (!this.remote) return;
    saveStaged(this.remote.owner, this.remote.repo, this.remote.branch, this.staged);
  }

  summary(): string {
    if (!this.remote) return 'No remote';
    return `${this.remote.owner}/${this.remote.repo} · ${this.branch} · ↑${this.pending.length}`;
  }

  describePending(commit: PendingCommit): string {
    return `${shortSha(commit.sha)} ${commit.message.split('\n')[0]}`;
  }

  errorMessage(error: unknown): string {
    if (error instanceof GitHubError) {
      if (error.kind === 'auth') return t('git.error.auth');
      if (error.kind === 'not-found') return t('git.error.notFound');
      if (error.kind === 'rate-limit') return t('git.error.rateLimit');
      if (error.kind === 'conflict') {
        if (/empty/i.test(error.message)) return t('git.error.emptyRepo');
        if (isNonFastForward(error)) return t('git.error.conflict');
        if (/already exists/i.test(error.message)) return t('git.error.refExists');
        return error.message;
      }
      if (error.kind === 'network') return t('git.error.network');
      return error.message;
    }
    return error instanceof Error ? error.message : String(error);
  }
}

export type { GitHubCommit, GitHubRepo, GitHubTreeEntry, GitHubUser, PendingCommit };
