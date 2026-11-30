import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { searchWorkspace } from './search.mjs';
import { analyzerDiagnostics, discoverTools, testDiagnostic } from './tools.mjs';

const host = '127.0.0.1';
const defaultOrigin = 'http://localhost:4173';
const maxConsole = 2 * 1024 * 1024;
const maxAnalysis = 8 * 1024 * 1024;
const windows = process.platform === 'win32';
const toolNames = ['tests', 'ruff', 'phpstan'];

function reply(response, status, value) {
  if (response.destroyed) return;
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function payload(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= 4096) chunks.push(chunk);
  }
  if (size > 4096) return null;
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { return null; }
}

function stopChild(child) {
  if (!child.pid) return;
  if (windows) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    const stopper = spawn(taskkill, ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
    stopper.once('error', () => child.kill());
    stopper.once('exit', code => { if (code !== 0) child.kill(); });
    return;
  }
  try { process.kill(-child.pid, 'SIGTERM'); } catch { return; }
  setTimeout(() => {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* the group has exited */ }
  }, 1500).unref();
}

function outputLines(stream, emit) {
  let pending = '';
  stream.setEncoding('utf8');
  stream.on('data', chunk => {
    const lines = (pending + chunk).split(/\r?\n/);
    pending = lines.pop() ?? '';
    for (const line of lines) emit(line);
    if (pending.length > 16384) {
      emit(pending);
      pending = '';
    }
  });
  stream.on('end', () => { if (pending) emit(pending); });
}

async function runTool(tool, command, workspace, response, signal) {
  signal.throwIfAborted();
  const child = spawn(command.command, command.args, {
    cwd: workspace,
    windowsHide: true,
    detached: !windows,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CI: process.env.CI || 'true', NO_COLOR: '1' },
  });
  const completed = new Promise(resolve => {
    let error;
    child.once('error', cause => { error = cause; });
    child.once('close', exitCode => resolve({ exitCode, error }));
  });
  signal.addEventListener('abort', () => stopChild(child), { once: true });
  response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
  response.flushHeaders();
  const event = value => { if (!response.destroyed) response.write(`${JSON.stringify(value)}\n`); };
  let outputSize = 0;
  let resultSize = 0;
  let stdout = '';
  let diagnostics = [];
  const locations = new Set();

  function output(kind, line) {
    if (outputSize >= maxConsole || signal.aborted) return;
    outputSize += Buffer.byteLength(line) + 1;
    event({ type: 'output', kind, text: line });
    if (outputSize >= maxConsole) event({ type: 'output', kind: 'err', text: 'Additional console output was omitted.' });
    if (tool !== 'tests' || diagnostics.length >= 1000) return;
    const item = testDiagnostic(workspace, line);
    if (!item) return;
    const location = `${item.path}:${item.line}:${item.column}`;
    if (locations.has(location)) return;
    locations.add(location);
    diagnostics.push(item);
  }

  outputLines(child.stderr, line => output('err', line));
  if (tool === 'tests') {
    outputLines(child.stdout, line => output('out', line));
  } else {
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      resultSize += Buffer.byteLength(chunk);
      if (resultSize <= maxAnalysis) stdout += chunk;
    });
  }

  const { exitCode, error } = await completed;
  if (signal.aborted || response.destroyed) return;
  if (error) {
    event({ type: 'error', message: `Could not start the tool: ${error.message}` });
  } else {
    if (tool !== 'tests' && resultSize > maxAnalysis) {
      event({ type: 'output', kind: 'err', text: 'Analyzer output was too large to display.' });
    } else if (tool !== 'tests' && stdout.trim()) {
      try {
        const analysis = analyzerDiagnostics(workspace, tool, stdout);
        diagnostics = analysis.diagnostics;
        for (const message of analysis.errors) output('err', message);
      } catch {
        output('err', stdout.trim().slice(0, 4096));
      }
    }
    event({ type: 'result', exitCode, diagnostics });
  }
  response.end();
}

export async function startAgent({ workspace, port = 7331, origin = defaultOrigin }) {
  const directory = await realpath(workspace);
  if (!(await stat(directory)).isDirectory()) throw new Error('The workspace must be a directory.');
  const ide = new URL(origin);
  if (!['http:', 'https:'].includes(ide.protocol) || ide.origin !== origin) {
    throw new Error('Use an HTTP or HTTPS origin without a trailing slash for --origin.');
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid port.');
  const token = randomBytes(32).toString('base64url');
  const authorization = Buffer.from(`Bearer ${token}`);
  let activeRun = false;

  async function handle(request, response) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const requestOrigin = request.headers.origin;
    const listenPort = server.address().port;
    if (request.headers.host !== `${host}:${listenPort}` && request.headers.host !== `localhost:${listenPort}`) {
      return reply(response, 403, { error: 'Use a loopback address to reach the local agent.' });
    }
    if (requestOrigin && requestOrigin !== origin) return reply(response, 403, { error: 'IDE origin not allowed.' });
    if (requestOrigin) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
    }
    if (request.method === 'OPTIONS' && requestOrigin) {
      response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      if (request.headers['access-control-request-private-network'] === 'true') {
        response.setHeader('Access-Control-Allow-Private-Network', 'true');
      }
      response.writeHead(204);
      return response.end();
    }
    if (request.method === 'GET' && request.url === '/health') return reply(response, 200, { status: 'ok' });
    const supplied = Buffer.from(request.headers.authorization ?? '');
    if (supplied.length !== authorization.length || !timingSafeEqual(supplied, authorization)) {
      return reply(response, 401, { error: 'Enter the current token printed by the local agent.' });
    }
    if (request.method === 'GET' && request.url === '/workspace') {
      const discovered = await discoverTools(directory);
      const tools = Object.fromEntries(toolNames.map(name => [name, Boolean(discovered[name])]));
      return reply(response, 200, { name: path.basename(directory) || directory, path: directory, tools });
    }
    if (request.method !== 'POST' || !['/search', '/run'].includes(request.url)) {
      return reply(response, 404, { error: 'Unknown local agent endpoint.' });
    }

    const operation = new AbortController();
    response.once('close', () => { if (!response.writableEnded) operation.abort(); });
    const body = await payload(request);
    if (operation.signal.aborted) return;
    if (request.url === '/search') {
      const query = typeof body?.query === 'string' ? body.query : '';
      if (!query.trim() || query.length > 256 || /[\r\n\0]/.test(query)) {
        return reply(response, 400, { error: 'Enter a single-line query of up to 256 characters.' });
      }
      return reply(response, 200, await searchWorkspace(directory, query, operation.signal));
    }

    const { tool } = body ?? {};
    if (!toolNames.includes(tool)) return reply(response, 400, { error: 'Unknown project tool.' });
    if (activeRun) return reply(response, 409, { error: 'A project tool is already running.' });
    activeRun = true;
    try {
      const command = (await discoverTools(directory))[tool];
      if (!command) return reply(response, 422, { error: 'This tool is unavailable in the selected workspace.' });
      await runTool(tool, command, directory, response, operation.signal);
    } finally {
      activeRun = false;
    }
  }

  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (request, response) => {
    handle(request, response).catch(error => {
      if (response.destroyed) return;
      if (response.headersSent) response.destroy(error);
      else reply(response, 500, { error: error.message || 'The local agent could not finish the request.' });
    });
  });
  server.listen(port, host);
  await once(server, 'listening');
  const url = `http://${host}:${server.address().port}`;
  return { server, url, token, directory, origin };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('node agent/index.mjs --workspace <folder> [--port 7331] [--origin http://localhost:4173]');
    return;
  }
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].slice(2);
    if (!['workspace', 'port', 'origin'].includes(key) || args[i] !== `--${key}` || !args[i + 1]) {
      throw new Error('Use --workspace <folder> and optionally --port <number> or --origin <IDE origin>.');
    }
    options[key] = key === 'port' ? Number(args[i + 1]) : args[i + 1];
  }
  if (!options.workspace) throw new Error('Select one workspace with --workspace <folder>.');
  const agent = await startAgent(options);
  console.log(`Daymark local agent: ${agent.url}\nWorkspace: ${agent.directory}\nIDE origin: ${agent.origin}\nToken: ${agent.token}`);
  const stop = () => {
    agent.server.close();
    agent.server.closeAllConnections();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
