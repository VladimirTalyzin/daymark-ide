export interface RepoRef {
  owner: string;
  repo: string;
  branch?: string;
}

export function parseRepoInput(input: string): RepoRef {
  let value = input.trim();
  if (!value) throw new Error('Repository is required');
  value = value
    .replace(/^git@github\.com:/i, '')
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  const parts = value.split('/').filter(Boolean);
  if (parts.length < 2) throw new Error('Use owner/repo or a GitHub URL');
  let branch: string | undefined;
  if (parts[2] === 'tree' && parts[3]) branch = parts.slice(3).join('/');
  return { owner: parts[0], repo: parts[1], branch };
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

export function repoUrl(owner: string, repo: string): string {
  return `https://github.com/${owner}/${repo}`;
}

export function sanitizeRepoName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}

/** Git object id for a text blob: SHA-1("blob <byteLength>\\0" + bytes). */
export async function gitBlobSha(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content);
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const data = new Uint8Array(header.length + bytes.length);
  data.set(header, 0);
  data.set(bytes, header.length);
  const digest = await crypto.subtle.digest('SHA-1', data);
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export function decodeBase64Text(value: string): string {
  const binary = atob(value.replace(/\n/g, ''));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}
