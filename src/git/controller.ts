import ignore from 'ignore';
import type { ProjectSource } from '../types';
import { t } from '../i18n';
import { GitHubClient, GitHubError, type GitHubBranch, type GitHubCommit, type GitHubComparison, type GitHubRepo, type GitHubUser, type GitHubTreeEntry } from './github';
import {
  clearLegacyStaged, loadLegacyStaged, loadPending, loadRemote, savePending, saveRemote,
  type PendingCommit, type RemoteConfig,
} from './storage';
import { readStaging, updateStaging, type StagedFile } from './staging';
import { gitBlobSha, parseRepoInput, repoUrl, shortSha } from './utils';

type GitChange = 'added' | 'modified' | 'deleted';
export type GitFileStatus = GitChange | 'ignored';

export interface GitFile {
  path: string;
  status: GitFileStatus;
  staged: boolean;
}

export interface PendingComparison extends GitHubComparison {
  remoteSha: string;
  pendingSha: string;
}

function changeFrom(base: string | null | undefined, current: string | null): GitChange | null {
  if ((base ?? null) === current) return null;
  return current === null ? 'deleted' : base ? 'modified' : 'added';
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
  stagedFiles: (GitFile & { status: GitChange })[] = [];
  unstagedFiles: GitFile[] = [];
  legacyStagedPaths: string[] = [];
  pending: PendingCommit[] = [];
  commits: GitHubCommit[] = [];
  user: GitHubUser | null = null;
  loaded = false;
  pushBlocked = false;
  private staged = new Map<string, StagedFile>();
  private baseTrees = new Map<string, Map<string, string>>();
  private statusQueue: Promise<void> = Promise.resolve();
  private refQueue: Promise<unknown> = Promise.resolve();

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

  get stagedCount(): number {
    return this.stagedFiles.length;
  }

  get dirtyCount(): number {
    return new Set([...this.stagedFiles, ...this.unstagedFiles].map(({ path }) => path)).size;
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

  pullRequestUrl(branch = this.branch): string | undefined {
    const base = this.repo?.default_branch;
    if (!this.remote || !base || branch === base || (branch === this.branch && !this.remoteHeadSha)) return;
    const { owner, repo } = this.remote;
    return `${repoUrl(owner, repo)}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}?expand=1`;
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
      this.stagedFiles = [];
      this.unstagedFiles = [];
      this.legacyStagedPaths = [];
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
    const remote = this.remote;
    if (!remote) return;
    const pending = loadPending(remote.owner, remote.repo, remote.branch);
    if (pending.at(-1)?.sha !== this.pending.at(-1)?.sha) this.pushBlocked = false;
    this.pending = pending;
    await this.fetchRemoteHead();
    const latest = this.pending.at(-1);
    this.headSha = latest?.sha ?? this.remoteHeadSha;
    this.headTreeSha = latest?.treeSha ?? this.remoteTreeSha;
    await this.refreshStatus();
  }

  refreshStatus(): Promise<void> {
    const refresh = this.statusQueue.then(() => this.updateStatus());
    this.statusQueue = refresh.catch(() => undefined);
    return refresh;
  }

  private async updateStatus(): Promise<void> {
    if (!this.remote) return;
    this.baseTrees.clear();
    const { owner, repo, branch } = this.remote;
    this.staged = await readStaging(this.remote);
    this.legacyStagedPaths = loadLegacyStaged(owner, repo, branch).filter((path) => !this.staged.has(path));
    const matcher = await this.readIgnore();
    const base = await this.treeForBase(this.headTreeSha);
    const changed: GitFile[] = [];
    const staged: typeof this.stagedFiles = [];
    const unstaged: GitFile[] = [];
    const changedPaths = this.project.modifiedPaths?.();
    const removedPaths = this.project.removedPaths?.();
    const allPaths = new Set(this.project.files);
    const ignored = (path: string) => path !== '.gitignore' && matcher?.ignores(path);
    const record = (path: string, current: string | null) => {
      const baseSha = base.get(path);
      const snapshot = this.staged.get(path);
      const working = changeFrom(baseSha, current);
      const outsideStage = snapshot ? changeFrom(snapshot.sha, current) : working;
      if (working) changed.push({ path, status: working, staged: Boolean(snapshot) });
      if (outsideStage) unstaged.push({ path, status: outsideStage, staged: false });
    };

    for (const path of allPaths) {
      const baseSha = base.get(path);
      if (ignored(path)) {
        changed.push({ path, status: 'ignored', staged: false });
      } else if (changedPaths && !changedPaths.has(path)) {
        if (this.staged.has(path)) record(path, baseSha ?? null);
      } else if (!baseSha && !this.staged.has(path)) {
        const file: GitFile = { path, status: 'added', staged: false };
        changed.push(file);
        unstaged.push(file);
      } else {
        try {
          record(path, await gitBlobSha(await this.project.readFile(path)));
        } catch {
          if (await this.isMissing(path).catch(() => false)) record(path, null);
        }
      }
    }

    // The visible tree excludes files, and a read can fail for reasons other than deletion.
    const deletionCandidates = removedPaths ?? (this.project.fileExists ? new Set([...base.keys(), ...this.staged.keys()]) : []);
    for (const path of deletionCandidates) {
      if (allPaths.has(path) || ignored(path)) continue;
      if (await this.isMissing(path).catch(() => false)) record(path, null);
    }

    for (const [path, snapshot] of this.staged) {
      if (ignored(path)) continue;
      const status = changeFrom(base.get(path), snapshot.sha);
      if (status) staged.push({ path, status, staged: true });
    }

    const byPath = (a: GitFile, b: GitFile) => a.path.localeCompare(b.path);
    this.files = changed.sort(byPath);
    this.stagedFiles = staged.sort(byPath);
    this.unstagedFiles = unstaged.sort(byPath);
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

  async stage(path: string): Promise<void> {
    const file = this.unstagedFiles.find((item) => item.path === path);
    if (file) await this.stageFiles([file]);
  }

  async unstage(path: string): Promise<void> {
    const remote = this.remote;
    if (!remote) return;
    await updateStaging(remote, (files) => { files.delete(path); });
    clearLegacyStaged(remote, new Set([path]));
    await this.refreshStatus();
  }

  async stageAll(): Promise<number> {
    const pending = this.unstagedFiles;
    await this.stageFiles(pending);
    return pending.length;
  }

  private async stageFiles(changes: GitFile[]): Promise<void> {
    const remote = this.remote;
    if (!remote || !changes.length) return;
    const snapshots: StagedFile[] = [];
    for (const { path, status } of changes) {
      if (status === 'deleted' && !(await this.isMissing(path))) throw new Error(t('git.fileChanged', { path }));
      const content = status === 'deleted' ? null : await this.project.readFile(path);
      snapshots.push({ path, content, sha: content === null ? null : await gitBlobSha(content), id: crypto.randomUUID() });
    }
    const head = await this.treeForBase(this.headTreeSha);
    await updateStaging(remote, (files) => {
      for (const snapshot of snapshots) {
        if (changeFrom(head.get(snapshot.path), snapshot.sha)) files.set(snapshot.path, snapshot);
        else files.delete(snapshot.path);
      }
    });
    clearLegacyStaged(remote, new Set(snapshots.map(({ path }) => path)));
    await this.refreshStatus();
  }

  async unstageAll(): Promise<void> {
    const remote = this.remote;
    if (!remote) return;
    await updateStaging(remote, (files) => { files.clear(); });
    clearLegacyStaged(remote);
    await this.refreshStatus();
  }

  dismissLegacyStage(): void {
    if (!this.remote) return;
    clearLegacyStaged(this.remote);
    this.legacyStagedPaths = [];
  }

  async applyIgnore(): Promise<number> {
    const remote = this.remote;
    if (!remote) return 0;
    const matcher = await this.readIgnore();
    if (!matcher) return 0;
    const removed = new Set<string>();
    await updateStaging(remote, (files) => {
      for (const path of files.keys()) {
        if (path === '.gitignore' || !matcher.ignores(path)) continue;
        files.delete(path);
        removed.add(path);
      }
    });
    for (const path of this.legacyStagedPaths) {
      if (path !== '.gitignore' && matcher.ignores(path)) removed.add(path);
    }
    clearLegacyStaged(remote, removed);
    await this.refreshStatus();
    return removed.size;
  }

  async createGitignore(template: keyof typeof GITIGNORE_TEMPLATES): Promise<boolean> {
    if (this.project.files.includes('.gitignore')) return false;
    if (!this.project.createFile) throw new Error(t('git.error.createFile'));
    await this.project.createFile('.gitignore', GITIGNORE_TEMPLATES[template]);
    await this.refreshStatus();
    await this.stage('.gitignore');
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
    await this.stage('.gitignore');
  }

  hasStagedDiff(path: string): boolean {
    return this.stagedFiles.some((file) => file.path === path);
  }

  async getDiff(path: string, base: string): Promise<{ original: string; modified: string }> {
    if (!this.remote) throw new Error(t('git.noRemoteCommit'));
    const snapshot = this.staged.get(path);
    if ((base === 'staged' || base === 'working-staged') && !snapshot) throw new Error(t('git.stageToCommit'));
    if (base === 'working-staged') {
      return { original: snapshot!.content ?? '', modified: await this.readWorkingText(path) };
    }
    const tree = await this.treeForBase(
      base === 'head' || base === 'staged' ? this.headTreeSha : base === 'remote' ? this.remoteTreeSha : base,
    );
    const sha = tree.get(path);
    const original = sha ? await this.client.getBlobText(this.remote.owner, this.remote.repo, sha) : '';
    const modified = base === 'staged' ? snapshot!.content ?? '' : await this.readWorkingText(path);
    return { original, modified };
  }

  private async readWorkingText(path: string): Promise<string> {
    if (this.project.files.includes(path)) {
      try {
        return await this.project.readFile(path);
      } catch (error) {
        if (!(await this.isMissing(path))) throw error;
      }
    }
    return '';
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
    return this.withRefLock(() => this.comparePending());
  }

  private async comparePending(): Promise<PendingComparison | null> {
    await this.refresh();
    const pendingSha = this.pending.at(-1)?.sha;
    const remoteSha = this.remoteHeadSha;
    if (!this.remote || !pendingSha || !remoteSha) return null;
    const comparison = await this.client.compareCommits(this.remote.owner, this.remote.repo, remoteSha, pendingSha);
    if (this.pending.at(-1)?.sha === pendingSha) {
      const bootstrapSha = this.pending[0].bootstrapSha;
      this.pushBlocked = comparison.status === 'diverged' && remoteSha !== bootstrapSha;
      if (comparison.status === 'behind' || comparison.status === 'identical') {
        this.savePending([]);
        this.pending = [];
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
    const text = message.trim();
    if (!text) throw new Error(t('git.messageRequired'));
    return this.withRefLock((remote) => this.commitStaged(remote, text));
  }

  private async commitStaged(remote: RemoteConfig, text: string): Promise<PendingCommit> {
    const reviewed = new Set(this.stagedFiles.map(({ path }) => this.staged.get(path)?.id));
    await this.refreshStatus();
    if (this.stagedFiles.length !== reviewed.size
      || this.stagedFiles.some(({ path }) => !reviewed.has(this.staged.get(path)?.id))) {
      throw new Error(t('git.reviewStage'));
    }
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

    const stagedFiles = this.stagedFiles.map(({ path, status }) => ({ ...this.staged.get(path)!, status }));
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
      if (file.content === null) {
        entries.push({ path: file.path, mode: '100644', type: 'blob', sha: null });
        continue;
      }
      const blobSha = await this.client.createBlob(remote.owner, remote.repo, file.content);
      entries.push({ path: file.path, mode: '100644', type: 'blob', sha: blobSha });
    }
    this.onProgress?.(t('git.progress.tree'));
    const treeSha = await this.client.createTree(
      remote.owner,
      remote.repo,
      entries,
      rootCommit ? undefined : this.headTreeSha,
    );
    this.onProgress?.(t('git.progress.commit'));
    const commit = await this.client.createCommit(remote.owner, remote.repo, {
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
      files: stagedFiles.map(({ path, status }) => ({ path, status })),
      ...(rootCommit ? { force: true, bootstrapSha: this.remoteHeadSha } : {}),
    };
    const next = [...this.pending, pending];
    savePending(remote.owner, remote.repo, remote.branch, next);
    this.pending = next;
    this.headSha = commit.sha;
    this.headTreeSha = treeSha;
    await updateStaging(remote, (files) => {
      for (const { path, id } of stagedFiles) {
        if (files.get(path)?.id === id) files.delete(path);
      }
    });
    this.baseTrees.clear();
    await this.refreshStatus();
    return pending;
  }

  async push(): Promise<PendingCommit> {
    return this.withRefLock((remote) => this.pushPending(remote));
  }

  private async pushPending(remote: RemoteConfig): Promise<PendingCommit> {
    const latest = this.pending[this.pending.length - 1];
    if (!latest) throw new Error(t('git.nothingToPush'));
    if (this.pushBlocked) throw new Error(t('git.error.conflict'));
    this.onProgress?.(t('git.progress.push', { repo: `${remote.owner}/${remote.repo}` }));
    try {
      if (this.pending[0].force) {
        await this.pushInitialChain(latest, this.pending[0].bootstrapSha);
      } else if (this.remoteHeadSha) {
        await this.client.updateRef(remote.owner, remote.repo, remote.branch, latest.sha);
      } else {
        await this.client.createRef(remote.owner, remote.repo, remote.branch, latest.sha);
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
    savePending(remote.owner, remote.repo, remote.branch, []);
    this.pending = [];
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
    await this.stageAll();
    if (this.stagedCount) {
      await this.commit(input.message || 'Initial commit');
      await this.push();
    }
    return { ...this.remote };
  }

  private savePending(pending = this.pending): void {
    if (!this.remote) return;
    savePending(this.remote.owner, this.remote.repo, this.remote.branch, pending);
  }

  private async withRefLock<T>(task: (remote: RemoteConfig) => Promise<T>): Promise<T> {
    const remote = this.remote;
    if (!remote) throw new Error(t('git.noRemoteCommit'));
    if (!this.token) throw new Error(t('git.connectToCommit'));
    const { owner, repo, branch } = remote;
    const run = async () => {
      if (remote !== this.remote) throw new Error(t('git.reviewStage'));
      const pending = loadPending(owner, repo, branch);
      if (pending.at(-1)?.sha !== this.pending.at(-1)?.sha) {
        await this.refresh();
        throw new Error(t('git.reviewStage'));
      }
      return task(remote);
    };
    if (typeof navigator !== 'undefined' && navigator.locks) {
      return navigator.locks.request(`daymark.git.ref.${owner.toLowerCase()}/${repo.toLowerCase()}@${branch}`, run);
    }
    const result = this.refQueue.then(run);
    this.refQueue = result.catch(() => undefined);
    return result;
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
