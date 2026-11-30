import { spawn } from 'node:child_process';
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { relativeWorkspacePath } from './tools.mjs';

const maxResults = 250;
const maxSize = 2 * 1024 * 1024;
const omittedDirs = new Set([
  '.git', '.cache', '.idea', '.next', '.nuxt', '.ruff_cache', '.venv',
  '__pycache__', 'build', 'coverage', 'dist', 'node_modules', 'target', 'vendor', 'venv',
]);
const snippetLength = 280;

function privateEnvironmentFile(file) {
  const name = path.basename(file).toLowerCase();
  return name !== '.env.example' && (name === '.env' || name.startsWith('.env.'));
}

function addMatch(matches, file, line, column, text) {
  if (matches.length >= maxResults) return true;
  const excerptStart = text.length > snippetLength ? Math.max(0, column - 45) : 0;
  const snippet = text.slice(excerptStart, excerptStart + snippetLength);
  matches.push({
    path: file, line, column,
    text: `${excerptStart ? '…' : ''}${snippet}${excerptStart + snippetLength < text.length ? '…' : ''}`,
  });
  return false;
}

async function ripgrep(root, query, signal) {
  const exclusions = [...omittedDirs].flatMap(name => ['--glob', `!**/${name}/**`]);
  const process = spawn('rg', [
    '--no-config', '--json', '--fixed-strings', '--smart-case', '--hidden', '--no-require-git',
    '--no-follow', '--max-filesize', '2M', '--glob', '!**/.env', ...exclusions, '--', query, '.',
  ], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal });
  const completed = new Promise(resolve => {
    let error;
    process.on('error', cause => { error = cause; });
    process.once('close', code => resolve({ code, error }));
  });
  process.stderr.resume();
  const lines = createInterface({ input: process.stdout, crlfDelay: Infinity });
  const matches = [];
  let truncated = false;
  let readAll = false;
  try {
    for await (const line of lines) {
      signal.throwIfAborted();
      const item = JSON.parse(line);
      const data = item.data;
      if (item.type !== 'match' || typeof data.path.text !== 'string' || typeof data.lines.text !== 'string') continue;
      const file = relativeWorkspacePath(root, data.path.text);
      if (!file || privateEnvironmentFile(file)) continue;
      const text = data.lines.text.replace(/\r?\n$/, '');
      const bytes = Buffer.from(text);
      for (const occurrence of data.submatches) {
        const column = bytes.subarray(0, occurrence.start).toString('utf8').length + 1;
        if (addMatch(matches, file, data.line_number, column, text)) { truncated = true; break; }
      }
      if (truncated) break;
    }
    readAll = !truncated;
  } finally {
    lines.close();
    if (!readAll && process.exitCode === null && process.signalCode === null) process.kill();
  }
  const { code, error } = await completed;
  signal.throwIfAborted();
  if (error?.code === 'ENOENT') return null;
  if (error) throw error;
  return { matches, truncated: truncated || code === 2 };
}

async function ignoreRules(directory, name, makeIgnore, signal) {
  if (!makeIgnore) return null;
  const file = path.join(directory, name);
  const stat = await lstat(file).catch(() => null);
  if (!stat?.isFile() || stat.size > maxSize) return null;
  const rules = await readFile(file, { encoding: 'utf8', signal }).catch(() => '');
  return rules ? makeIgnore().add(rules) : null;
}

function ignored(rules, file) {
  let excluded = false;
  for (const { prefix, matcher } of rules) {
    const status = matcher.test(file.slice(prefix.length));
    if (status.ignored || status.unignored) excluded = status.ignored;
  }
  return excluded;
}

async function scan(root, query, signal) {
  const makeIgnore = (await import('ignore').catch(() => null))?.default;
  const expression = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), /\p{Lu}/u.test(query) ? 'gu' : 'giu');
  const matches = [];
  let truncated = false;

  async function walk(directory, prefix, inherited) {
    signal.throwIfAborted();
    const matcher = await ignoreRules(directory, '.gitignore', makeIgnore, signal);
    const rules = matcher ? [...inherited, { prefix, matcher }] : inherited;
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      signal.throwIfAborted();
      const file = `${prefix}${entry.name}`;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!omittedDirs.has(entry.name) && !ignored(rules, `${file}/`)) await walk(absolute, `${file}/`, rules);
      } else if (entry.isFile() && !ignored(rules, file)) {
        if (privateEnvironmentFile(entry.name)) continue;
        const stat = await lstat(absolute).catch(() => null);
        if (!stat?.isFile() || stat.size > maxSize) continue;
        const bytes = await readFile(absolute, { signal }).catch(() => null);
        if (!bytes || bytes.includes(0)) continue;
        const lines = bytes.toString('utf8').split(/\r?\n/);
        for (const [i, text] of lines.entries()) {
          for (const match of text.matchAll(expression)) {
            if (addMatch(matches, file, i + 1, match.index + 1, text)) { truncated = true; break; }
          }
          if (truncated) break;
        }
      }
      if (truncated) return;
    }
  }

  await walk(root, '', []);
  signal.throwIfAborted();
  return { matches, truncated };
}

export async function searchWorkspace(root, query, signal) {
  return (await ripgrep(root, query, signal)) ?? scan(root, query, signal);
}
