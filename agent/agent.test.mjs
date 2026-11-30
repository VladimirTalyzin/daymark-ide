import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LocalAgentClient } from '../src/services/agent.ts';
import { startAgent } from './index.mjs';
import { analyzerDiagnostics } from './tools.mjs';

describe('local agent', () => {
  let workspace;
  let agent;
  let client;

  beforeAll(async () => {
    workspace = await mkdtemp(path.join(os.tmpdir(), 'daymark-agent '));
    await mkdir(path.join(workspace, 'src'));
    await mkdir(path.join(workspace, 'node_modules'));
    await writeFile(path.join(workspace, 'package.json'), JSON.stringify({ scripts: { test: 'node probe.mjs' } }));
    await writeFile(path.join(workspace, 'src', 'example.ts'), '😺 Find.this\r\nfind.this\n');
    await writeFile(path.join(workspace, 'node_modules', 'ignored.txt'), 'Find.this\n');
    await writeFile(path.join(workspace, '.gitignore'), 'ignored.txt\n');
    await writeFile(path.join(workspace, 'ignored.txt'), 'Find.this\n');
    await writeFile(path.join(workspace, '.env'), 'Find.this\n');
    await writeFile(path.join(workspace, '.env.local'), 'Find.this\n');
    await writeFile(path.join(workspace, '.env.example'), 'Example.value\n');
    agent = await startAgent({ workspace, port: 0 });
    client = new LocalAgentClient(agent.token, agent.url);
  });

  afterAll(async () => {
    if (agent) {
      agent.server.closeAllConnections();
      await new Promise(resolve => agent.server.close(resolve));
    }
    if (workspace) {
      const target = await realpath(workspace);
      if (path.dirname(target) === await realpath(os.tmpdir()) && path.basename(target).startsWith('daymark-agent ')) {
        await rm(target, { recursive: true, force: true });
      }
    }
  });

  it('requires the printed token and authorizes only the configured IDE origin', async () => {
    const invalid = new LocalAgentClient('invalid', agent.url);
    await expect(invalid.describe()).rejects.toThrow('token');
    const response = await fetch(`${agent.url}/workspace`, {
      headers: { Origin: 'http://example.org', Authorization: `Bearer ${agent.token}` },
    });
    expect(response.status).toBe(403);
    expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false);
    const preflight = await fetch(`${agent.url}/workspace`, {
      method: 'OPTIONS', headers: { Origin: agent.origin, 'Access-Control-Request-Private-Network': 'true' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(agent.origin);
    const info = await client.describe();
    expect(info.name).toBe(path.basename(workspace));
    expect(info.path).toBe(agent.directory);
    expect(info.tools.tests).toBe(true);
    await expect(client.run('arbitrary shell', () => {})).rejects.toThrow('Unknown project tool');
  });

  it('finds literal text with one-based editor columns and honors ignore rules', async () => {
    expect(await client.search('Find.this')).toEqual({
      matches: [{ path: 'src/example.ts', line: 1, column: 4, text: '😺 Find.this' }],
      truncated: false,
    });
    expect((await client.search('find.this')).matches).toHaveLength(2);
    expect((await client.search('Example.value')).matches.map(match => match.path)).toEqual(['.env.example']);
    await expect(client.search('multiple\nlines')).rejects.toThrow('single-line');
  });

  it('finds project content without ripgrep when it is unavailable', async () => {
    vi.stubEnv('PATH', '');
    try {
      expect((await client.search(' Find.this')).matches).toEqual([
        { path: 'src/example.ts', line: 1, column: 3, text: '😺 Find.this' },
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('streams output ahead of the exit code and links test errors to workspace paths', async () => {
    await writeFile(path.join(workspace, 'probe.mjs'), [
      'console.log("first line");',
      'await new Promise(resolve => setTimeout(resolve, 400));',
      'console.error("src/example.ts(1,3): error TS1234 A failing test");',
      'process.exitCode = 7;',
    ].join('\n'));
    let finish = false;
    let onFirst;
    const first = new Promise(resolve => { onFirst = resolve; });
    const ran = client.run('tests', output => {
      if (output.text === 'first line') onFirst(output);
    }).finally(() => { finish = true; });
    expect(await Promise.race([first, ran])).toEqual({ kind: 'out', text: 'first line' });
    expect(finish).toBe(false);
    expect(await ran).toEqual({
      exitCode: 7,
      diagnostics: [{ path: 'src/example.ts', line: 1, column: 3, message: 'TS1234 A failing test', severity: 'error' }],
    });
  });

  it('stops the test process tree when the browser aborts', { timeout: 12000 }, async () => {
    await writeFile(path.join(workspace, 'probe.mjs'), [
      'import { writeFile } from "node:fs/promises";',
      'console.log("started");',
      'await new Promise(resolve => setTimeout(resolve, 4000));',
      'await writeFile("after-abort.txt", "unexpected");',
    ].join('\n'));
    const operation = new AbortController();
    await expect(client.run('tests', event => {
      if (event.text === 'started') operation.abort();
    }, operation.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await new Promise(resolve => setTimeout(resolve, 4050));
    await expect(readFile(path.join(workspace, 'after-abort.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('maps analyzer diagnostics and keeps external locations outside the workspace', () => {
    const ruff = analyzerDiagnostics(workspace, 'ruff', JSON.stringify([
      { filename: path.join(workspace, 'src', 'app.py'), location: { row: 2, column: 3 }, code: 'F401', message: 'Unused import' },
      { filename: path.join(workspace, '..', 'private.py'), location: { row: 1, column: 1 }, message: 'External file' },
    ]));
    expect(ruff.diagnostics).toEqual([{ path: 'src/app.py', line: 2, column: 3, message: 'F401 Unused import', severity: 'warning' }]);
    const phpstan = analyzerDiagnostics(workspace, 'phpstan', `#!/usr/bin/env php\n${JSON.stringify({
      errors: ['Global issue'],
      files: { [path.join(workspace, 'src', 'app.php')]: { messages: [{ line: 3, identifier: 'foo.bar', message: 'Wrong type' }] } },
    })}`);
    expect(phpstan).toEqual({
      errors: ['Global issue'],
      diagnostics: [{ path: 'src/app.php', line: 3, column: 1, message: 'foo.bar Wrong type', severity: 'error' }],
    });
  });
});
