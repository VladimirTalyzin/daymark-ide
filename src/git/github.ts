import { bytesToBase64, decodeBase64Text } from './utils';

const API = 'https://api.github.com';

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly kind: 'auth' | 'not-found' | 'conflict' | 'rate-limit' | 'network' | 'other' = 'other',
  ) {
    super(message);
    this.name = 'GitHubError';
  }
}

export interface GitHubUser {
  login: string;
  name?: string | null;
  email?: string | null;
  avatar_url?: string | null;
}

export interface GitHubRepo {
  name: string;
  full_name: string;
  owner: { login: string };
  default_branch: string;
  private: boolean;
  description?: string | null;
}

export interface GitHubRef {
  ref: string;
  object: { sha: string; type: string };
}

export interface GitHubTreeEntry {
  path: string;
  mode: string;
  type: 'blob' | 'tree' | 'commit';
  sha: string;
  size?: number;
}

export interface GitHubCommit {
  sha: string;
  message: string;
  author: { name: string; email: string; date: string } | null;
  committer: { name: string; email: string; date: string } | null;
  tree?: { sha: string };
}

export interface GitHubBranch {
  name: string;
  commit: GitHubCommit;
}

export interface GitHubComparison {
  status: 'ahead' | 'behind' | 'diverged' | 'identical';
  ahead_by: number;
  behind_by: number;
}

export interface TreeChange {
  path: string;
  mode?: '100644';
  type?: 'blob';
  sha?: string | null;
}

export class GitHubClient {
  constructor(private readonly token?: string) {}

  get hasToken(): boolean {
    return Boolean(this.token);
  }

  private headers(extra: Record<string, string> = {}): HeadersInit {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...extra,
    };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    return headers;
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${API}${path}`, {
        ...init,
        headers: this.headers(init.headers as Record<string, string> | undefined),
      });
    } catch (error) {
      throw new GitHubError(error instanceof Error ? error.message : 'Network error', 0, 'network');
    }
    if (!response.ok) throw await this.error(response);
    if (response.status === 204) return undefined as T;
    return await response.json() as T;
  }

  private async error(response: Response): Promise<GitHubError> {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const data = await response.json() as { message?: string; errors?: (string | { code?: string; message?: string })[] };
      if (typeof data.message === 'string') detail = data.message;
      if (Array.isArray(data.errors)) {
        const details = data.errors.map((item) => typeof item === 'string' ? item : item?.message || item?.code).filter(Boolean);
        if (details.length) detail = `${detail}. ${details.join('. ')}`;
      }
    } catch { /* ignore */ }
    const lower = detail.toLowerCase();
    if (response.status === 401) return new GitHubError('GitHub token is invalid or expired', 401, 'auth');
    if (response.status === 403 && lower.includes('rate limit')) return new GitHubError('GitHub API rate limit exceeded', 403, 'rate-limit');
    if (response.status === 403) return new GitHubError(`GitHub denied the request: ${detail}`, 403, 'auth');
    if (response.status === 404) return new GitHubError('Repository, branch or commit was not found', 404, 'not-found');
    if (response.status === 409 || response.status === 422) return new GitHubError(detail, response.status, 'conflict');
    return new GitHubError(`GitHub: ${detail}`, response.status, 'other');
  }

  getUser(): Promise<GitHubUser> {
    return this.request<GitHubUser>('/user');
  }

  getRepo(owner: string, repo: string): Promise<GitHubRepo> {
    return this.request<GitHubRepo>(`/repos/${owner}/${repo}`);
  }

  async getBranch(owner: string, repo: string, branch: string): Promise<GitHubBranch | null> {
    try {
      return await this.request<GitHubBranch>(`/repos/${owner}/${repo}/branches/${encodeURIComponent(branch)}`);
    } catch (error) {
      if (error instanceof GitHubError && error.kind === 'not-found') return null;
      throw error;
    }
  }

  async listBranches(owner: string, repo: string): Promise<GitHubBranch[]> {
    const branches: GitHubBranch[] = [];
    const pageSize = 100;
    for (let page = 1; ; page++) {
      const batch = await this.request<GitHubBranch[]>(`/repos/${owner}/${repo}/branches?per_page=${pageSize}&page=${page}`);
      branches.push(...batch);
      if (batch.length < pageSize) return branches;
    }
  }

  async hasBranches(owner: string, repo: string): Promise<boolean> {
    const branches = await this.request<GitHubBranch[]>(`/repos/${owner}/${repo}/branches?per_page=1`);
    return branches.length > 0;
  }

  compareCommits(owner: string, repo: string, base: string, head: string): Promise<GitHubComparison> {
    return this.request<GitHubComparison>(`/repos/${owner}/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}?per_page=1`);
  }

  getCommit(owner: string, repo: string, sha: string): Promise<GitHubCommit> {
    return this.request<GitHubCommit>(`/repos/${owner}/${repo}/git/commits/${sha}`);
  }

  async getTree(owner: string, repo: string, sha: string): Promise<GitHubTreeEntry[]> {
    const data = await this.request<{ tree: GitHubTreeEntry[]; truncated: boolean }>(
      `/repos/${owner}/${repo}/git/trees/${sha}?recursive=1`,
    );
    return data.tree;
  }

  async listCommits(owner: string, repo: string, branch: string, limit = 30): Promise<GitHubCommit[]> {
    const data = await this.request<{
      sha: string;
      commit: { message: string; author: GitHubCommit['author']; committer: GitHubCommit['committer']; tree?: { sha: string } };
    }[]>(
      `/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=${limit}`,
    );
    return data.map((item) => ({
      sha: item.sha,
      message: item.commit.message,
      author: item.commit.author,
      committer: item.commit.committer,
      tree: item.commit.tree,
    }));
  }

  async getBlobText(owner: string, repo: string, sha: string): Promise<string> {
    const data = await this.request<{ content: string; encoding: string }>(
      `/repos/${owner}/${repo}/git/blobs/${sha}`,
    );
    return decodeBase64Text(data.content);
  }

  async createBlob(owner: string, repo: string, content: string): Promise<string> {
    const data = await this.request<{ sha: string }>(`/repos/${owner}/${repo}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify({ content: bytesToBase64(new TextEncoder().encode(content)), encoding: 'base64' }),
    });
    return data.sha;
  }

  async createTree(owner: string, repo: string, tree: TreeChange[], baseTree?: string): Promise<string> {
    const data = await this.request<{ sha: string }>(`/repos/${owner}/${repo}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({ tree, ...(baseTree ? { base_tree: baseTree } : {}) }),
    });
    return data.sha;
  }

  async createCommit(
    owner: string,
    repo: string,
    input: { message: string; tree: string; parents: string[]; author: { name: string; email: string; date: string } },
  ): Promise<GitHubCommit> {
    return await this.request<GitHubCommit>(`/repos/${owner}/${repo}/git/commits`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async updateRef(owner: string, repo: string, branch: string, sha: string, force = false): Promise<void> {
    await this.request(`/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
      method: 'PATCH',
      body: JSON.stringify({ sha, force }),
    });
  }

  async createRef(owner: string, repo: string, branch: string, sha: string): Promise<void> {
    await this.request(`/repos/${owner}/${repo}/git/refs`, {
      method: 'POST',
      body: JSON.stringify({ ref: `refs/heads/${branch}`, sha }),
    });
  }

  /**
   * The Contents API is the only GitHub REST API that can create the very first
   * commit in an empty repository. Git Data endpoints return 409 until a ref exists.
   */
  async putFile(
    owner: string,
    repo: string,
    path: string,
    message: string,
    content: string,
    branch?: string,
  ): Promise<{ commit: { sha: string } }> {
    const encoded = path.split('/').map((part) => encodeURIComponent(part)).join('/');
    return await this.request<{ commit: { sha: string } }>(`/repos/${owner}/${repo}/contents/${encoded}`, {
      method: 'PUT',
      body: JSON.stringify({
        message,
        content: bytesToBase64(new TextEncoder().encode(content)),
        ...(branch ? { branch } : {}),
      }),
    });
  }

  async createRepo(input: { name: string; description?: string; private: boolean }): Promise<GitHubRepo> {
    return await this.request<GitHubRepo>('/user/repos', {
      method: 'POST',
      body: JSON.stringify({ ...input, auto_init: false }),
    });
  }
}
