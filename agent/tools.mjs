import { access, readFile, readdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';

const windows = process.platform === 'win32';
const executable = name => windows ? `${name}.exe` : name;
const venvBin = windows ? 'Scripts' : 'bin';

async function exists(file, mode = constants.F_OK) {
  try {
    await access(file, mode);
    return true;
  } catch {
    return false;
  }
}

async function onPath(name) {
  for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!directory) continue;
    const candidate = path.resolve(directory.replace(/^"|"$/g, ''), name);
    if (await exists(candidate, constants.X_OK)) return candidate;
  }
  return null;
}

async function manifest(root, name) {
  try {
    return JSON.parse(await readFile(path.join(root, name), 'utf8'));
  } catch {
    return null;
  }
}

async function environmentTool(root, name) {
  for (const environment of ['.venv', 'venv']) {
    const candidate = path.join(root, environment, venvBin, executable(name));
    if (await exists(candidate, constants.X_OK)) return candidate;
  }
  return onPath(executable(name));
}

async function npmTest() {
  if (!windows) {
    const npm = await onPath('npm');
    if (npm) return { command: npm, args: ['test'] };
    return null;
  }

  const npmConfig = process.env.npm_execpath;
  const npm = await onPath('npm.cmd');
  const candidates = [
    npmConfig && /[\\/]npm-cli\.js$/i.test(npmConfig) ? npmConfig : null,
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    npm && path.join(path.dirname(npm), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  for (const candidate of candidates) {
    if (candidate && await exists(candidate)) return { command: process.execPath, args: [candidate, 'test'] };
  }
  return null;
}

async function composerTest(php) {
  const composer = await onPath(windows ? 'composer.bat' : 'composer');
  if (!composer) return null;
  if (!windows) return { command: composer, args: ['run-script', 'test', '--no-interaction'] };
  const phar = path.join(path.dirname(composer), 'composer.phar');
  return await exists(phar) ? { command: php, args: [phar, 'run-script', 'test', '--no-interaction'] } : null;
}

async function hasPythonTests(root) {
  const rootNames = await readdir(root);
  const tests = await readdir(path.join(root, 'tests')).catch(() => []);
  if ([...rootNames, ...tests].some(name => name.startsWith('test_') && name.endsWith('.py') || name.endsWith('_test.py'))) return true;
  if (rootNames.includes('pytest.ini')) return true;
  const configs = [['pyproject.toml', /\[tool\.pytest(?:\.ini_options)?\]/], ['setup.cfg', /\[tool:pytest\]/], ['tox.ini', /\[pytest\]/]];
  for (const [file, section] of configs) {
    if (rootNames.includes(file) && section.test(await readFile(path.join(root, file), 'utf8').catch(() => ''))) return true;
  }
  return false;
}

async function discoverTests(root, php) {
  const packageJson = await manifest(root, 'package.json');
  const script = packageJson?.scripts?.test;
  if (typeof script === 'string' && script.trim() && !script.includes('Error: no test specified')) {
    const npm = await npmTest();
    if (npm) return npm;
  }

  if (await hasPythonTests(root)) {
    const python = await environmentTool(root, 'python') || (!windows && await onPath('python3'));
    if (python) return { command: python, args: ['-u', '-m', 'pytest'] };
    const launcher = windows && await onPath('py.exe');
    if (launcher) return { command: launcher, args: ['-3', '-u', '-m', 'pytest'] };
  }

  if (php) {
    const composer = await manifest(root, 'composer.json');
    if (composer?.scripts?.test) {
      const test = await composerTest(php);
      if (test) return test;
    }
    const phpunit = path.join(root, 'vendor', 'bin', 'phpunit');
    if (await exists(phpunit)) return { command: php, args: [phpunit, '--colors=never'] };
  }
  return null;
}

export async function discoverTools(root) {
  const [php, ruff] = await Promise.all([onPath(executable('php')), environmentTool(root, 'ruff')]);
  const phpstan = path.join(root, 'vendor', 'bin', 'phpstan');
  const tools = {
    tests: await discoverTests(root, php),
    ruff: ruff ? { command: ruff, args: ['check', '--no-fix', '--no-fix-only', '--output-format=json', '.'] } : null,
    phpstan: null,
  };
  if (php && await exists(phpstan)) {
    const args = [phpstan, 'analyse', '--error-format=json', '--no-progress'];
    const entries = await readdir(root);
    const config = entries.some(name => ['phpstan.neon', 'phpstan.neon.dist', 'phpstan.dist.neon'].includes(name));
    if (!config) args.push(['src', 'app', 'lib'].find(name => entries.includes(name)) ?? '.');
    tools.phpstan = { command: php, args };
  }
  return tools;
}

export function relativeWorkspacePath(root, file) {
  if (typeof file !== 'string' || !file) return null;
  const relative = path.relative(root, path.resolve(root, file));
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return relative.split(path.sep).join('/');
}

function diagnostic(root, file, line, column, message, severity) {
  const relative = relativeWorkspacePath(root, file);
  if (!relative || !Number.isSafeInteger(line) || line < 1 || !message) return null;
  return { path: relative, line, column: Number.isSafeInteger(column) && column >= 1 ? column : 1, message, severity };
}

export function analyzerDiagnostics(root, tool, stdout) {
  const body = JSON.parse(stdout.trim().replace(/^#![^\r\n]*\r?\n/, ''));
  let diagnostics;
  const errors = [];
  if (tool === 'ruff') {
    diagnostics = body.map(item => diagnostic(root, item.filename, item.location?.row, item.location?.column,
      `${item.code ? `${item.code} ` : ''}${item.message}`, item.code === 'invalid-syntax' ? 'error' : 'warning'));
  } else {
    diagnostics = Object.entries(body.files ?? {}).flatMap(([file, entry]) => entry.messages.map(item =>
      diagnostic(root, file, item.line, 1, `${item.identifier ? `${item.identifier} ` : ''}${item.message}`, 'error')));
    errors.push(...(body.errors ?? []));
  }
  return { diagnostics: diagnostics.filter(Boolean).slice(0, 1000), errors };
}

export function testDiagnostic(root, raw) {
  const text = raw.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').trim();
  const tsc = text.match(/^(.+)\((\d+),\s*(\d+)\):\s*(error|warning)\s+(.+)$/);
  if (tsc) return diagnostic(root, tsc[1], Number(tsc[2]), Number(tsc[3]), tsc[5], tsc[4]);
  const python = text.match(/^File "(.+)", line (\d+)(?:, in (.+))?/);
  if (python) return diagnostic(root, python[1], Number(python[2]), 1, python[3] ? `Test traceback in ${python[3]}` : 'Test traceback', 'error');
  const file = text.replace(/^(?:[❯>]|at)\s+/, '').match(/^((?:[A-Za-z]:)?[^:\r\n]+?\.[\w]+):(\d+)(?::(\d+))?(?::\s*(.+))?$/);
  if (file) return diagnostic(root, file[1], Number(file[2]), Number(file[3]), file[4] || 'Test failure', 'error');
  return null;
}
