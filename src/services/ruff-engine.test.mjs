import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { initializeRuff } from './ruff-engine';

describe('browser Ruff', () => {
  let check;

  beforeAll(async () => {
    const resolve = createRequire(import.meta.url).resolve;
    check = await initializeRuff(await readFile(resolve('@astral-sh/ruff-wasm-web/ruff_wasm_bg.wasm')));
  });

  it('reports correctness and style rules with one-based UTF-16 ranges', () => {
    const source = 'import os\nprint("🚀"); print(foo)\n';
    expect(check(source)).toEqual(expect.arrayContaining([
      expect.objectContaining({ rule: 'F401', severity: 'warning', line: 1, column: 8, endColumn: 10 }),
      expect.objectContaining({ rule: 'E702', severity: 'warning', line: 2, column: 12, endColumn: 13 }),
      expect.objectContaining({ rule: 'F821', severity: 'warning', line: 2, column: 20, endColumn: 23 }),
    ]));
  });

  it('leaves invalid syntax to the syntax checker and reports no stale lint warnings', () => {
    expect(check('import os\ndef f(\n')).toEqual([]);
    expect(check('import os\n\nprint(os.name)\n')).toEqual([]);
  });

  it('flags mutable defaults and unsorted imports', () => {
    const source = 'import sys\nimport os\n\ndef build(items=[]):\n    return (items, os.name, sys.platform)\n';
    expect(check(source).map(({ rule }) => rule)).toEqual(expect.arrayContaining(['B006', 'I001']));
  });

  it('offers the Ruff import edit and extended rule details', () => {
    const source = '# 🚀\r\nimport sys\r\nimport os\r\n\r\nprint(os.name, sys.platform)\r\n';
    const issue = check(source).find(({ rule }) => rule === 'I001');
    expect(issue).toMatchObject({
      source: 'Ruff',
      details: [expect.stringContaining('sorts')],
      documentationUrl: 'https://docs.astral.sh/ruff/rules/unsorted-imports/',
      fixes: [{
        title: 'Organize imports',
        edits: [{ from: source.indexOf('import sys'), to: source.indexOf('print'), insert: 'import os\r\nimport sys\r\n\r\n' }],
      }],
    });
    const [{ from, to, insert }] = issue.fixes[0].edits;
    expect(check(source.slice(0, from) + insert + source.slice(to))).toEqual([]);
  });

  it('converts Ruff deletion ranges to UTF-16 offsets after a supplementary character', () => {
    const source = 'print("🚀");';
    expect(check(source).find(({ rule }) => rule === 'E703').fixes).toEqual([{
      title: 'Remove unnecessary semicolon',
      edits: [{ from: source.indexOf(';'), to: source.length, insert: '' }],
    }]);
  });

  it('keeps behavior-changing fixes and package import removal out of quick fixes', () => {
    const source = 'import os\n\ndef build(items=[]):\n    return items\n';
    const issues = check(source, 'project/module.py');
    expect(issues.find(({ rule }) => rule === 'B006')).toMatchObject({
      details: [expect.stringContaining('initialize within function')],
      fixes: undefined,
    });
    expect(issues.find(({ rule }) => rule === 'F401').fixes).toEqual([{
      title: 'Remove unused import: `os`',
      edits: [{ from: 0, to: source.indexOf('\n') + 1, insert: '' }],
    }]);
    for (const path of ['project/__init__.py', 'project\\__init__.pyi', undefined]) {
      expect(check(source, path).find(({ rule }) => rule === 'F401').fixes).toBeUndefined();
    }
  });
});
