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
});
