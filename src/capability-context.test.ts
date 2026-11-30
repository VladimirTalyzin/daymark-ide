import { describe, expect, it } from 'vitest';
import { sortCapabilities, syntaxLanguageFor } from './capability-context';

const ids = [
  'python', 'php', 'jupyter', 'agent-local', 'agent-remote', 'github',
  'python-syntax', 'php-syntax', 'javascript-syntax', 'typescript-syntax', 'typescript-project', 'ruff', 'mago',
];
const capabilities = ids.map((id) => ({ id }));

function order(activePath: string | null, project: Parameters<typeof sortCapabilities>[2]) {
  return sortCapabilities(capabilities, activePath, project).map(({ id }) => id);
}

describe('capability order', () => {
  it('prioritizes the active PHP template over a Python project', () => {
    expect(order('templates/page.PHTML', { kind: 'local', files: ['pyproject.toml', 'main.py'] }).slice(0, 6))
      .toEqual(['php-syntax', 'mago', 'php', 'python-syntax', 'ruff', 'python']);
    expect(syntaxLanguageFor('templates/page.PHTML')).toBe('php');
  });

  it('prioritizes root manifests over example files when the active file is neutral', () => {
    const examples = Array.from({ length: 20 }, (_, index) => `examples/${index}.py`);
    expect(order('README.md', { kind: 'github', files: ['composer.json', ...examples] })[0])
      .toBe('php-syntax');
  });

  it.each([
    ['component.jsx', 'javascript'], ['a.mjs', 'javascript'], ['b.cjs', 'javascript'],
    ['component.tsx', 'typescript'], ['a.mts', 'typescript'], ['b.cts', 'typescript'],
  ])('prioritizes %s over project evidence', (path, language) => {
    expect(syntaxLanguageFor(path)).toBe(language);
    expect(order(path, { kind: 'local', files: ['composer.json'] })[0]).toBe(`${language}-syntax`);
  });

  it('prefers explicit TypeScript configuration to JavaScript package and source evidence', () => {
    const files = ['tsconfig.app.json', 'package.json', 'vite.config.mjs', 'index.js', 'server.js'];
    expect(order('package.json', { kind: 'github', files }).slice(0, 3))
      .toEqual(['typescript-syntax', 'typescript-project', 'javascript-syntax']);
    expect(syntaxLanguageFor('tsconfig.app.json')).toBeNull();
    expect(order('packages/web/tsconfig.json', { kind: 'local', files: ['composer.json'] }).slice(0, 2))
      .toEqual(['typescript-syntax', 'typescript-project']);
    expect(order('src/main.ts', { kind: 'local', files: ['composer.json'] }).slice(0, 2))
      .toEqual(['typescript-syntax', 'typescript-project']);
  });

  it('detects JavaScript package.json and ignores generated JavaScript when ranking sources', () => {
    expect(order(null, { kind: 'local', files: ['package.json'] })[0]).toBe('javascript-syntax');
    const files = ['src/index.ts', 'dist/index.js', 'build/api.js', 'dist/package.json'];
    expect(order('README.md', { kind: 'local', files })[0]).toBe('typescript-syntax');
  });

  it('recognizes notebooks and keeps syntax checking tied to source files', () => {
    expect(order('analysis.ipynb', null).slice(0, 2)).toEqual(['jupyter', 'python']);
    expect(syntaxLanguageFor('analysis.ipynb')).toBeNull();
    expect(syntaxLanguageFor('module.pyi')).toBe('python');
    expect(order('module.pyi', null).slice(0, 3)).toEqual(['python-syntax', 'ruff', 'python']);
  });

  it('ignores dependency paths and uses the source type without language evidence', () => {
    const files = ['README.md', 'vendor/library/index.php', 'vendor/library/composer.json', '.venv/module.py'];
    expect(order(null, { kind: 'github', files })[0]).toBe('github');
    expect(order(null, { kind: 'local', files })[0]).toBe('agent-local');
  });

  it('preserves the default order when no context is available', () => {
    expect(order(null, null)).toEqual(ids);
  });
});
