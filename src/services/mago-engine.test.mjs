import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import * as bindings from './mago-assets/mago_wasm_bg.js';
import { magoDiagnostics } from './mago-diagnostics';

describe('Mago 1.62.0 WASM diagnostic details and edits', () => {
  let check;
  beforeAll(async () => {
    const wasm = gunzipSync(await readFile(new URL('./mago-assets/mago_wasm_bg.wasm.gz', import.meta.url)));
    const { instance } = await WebAssembly.instantiate(wasm, { './mago_wasm_bg.js': bindings });
    bindings.__wbg_set_wasm(instance.exports);
    instance.exports.__wbindgen_start();
    const descriptions = new Map(bindings.getRules().map(({ code, description }) => [code, description]));
    check = (source) => magoDiagnostics(source, bindings.run(source, { phpVersion: '8.5' }), descriptions);
  });

  it('can inline a simple variable return using exact UTF-16 ranges', () => {
    const source = '<?php\r\nfunction foo(): string { /* 🌾 */ $result = ("🌾");\r\n  return $result;\r\n}';
    const issue = check(source).find(({ rule }) => rule === 'inline-variable-return');
    expect(issue).toMatchObject({
      source: 'Mago',
      details: expect.arrayContaining([
        expect.stringContaining('Detects unnecessary variable assignments'),
        'The variable is only used here',
        expect.stringContaining('Return the expression directly:'),
      ]),
      documentationUrl: 'https://mago.carthage.software/1.62.0/en/tools/linter/rules/#inline-variable-return',
      fixes: [{
        title: 'Return the expression directly',
        edits: [{ from: source.indexOf('$result'), to: source.lastIndexOf(';') + 1, insert: 'return ("🌾");' }],
      }],
    });
    const [{ from, to, insert }] = issue.fixes[0].edits;
    const updated = source.slice(0, from) + insert + source.slice(to);
    expect(check(updated).some(({ rule }) => rule === 'inline-variable-return')).toBe(false);
  });

  it.each([
    '<?php function f(int &$input) { $input = 42; return $input; }',
    '<?php function f() { $result = compute(); /* Preserve this. */ return $result; }',
  ])('keeps recommendations for edits that may affect references or remove comments', (source) => {
    const issue = check(source).find(({ rule }) => rule === 'inline-variable-return');
    expect(issue.details).toContainEqual(expect.stringContaining('Return the expression directly:'));
    expect(issue.fixes).toBeUndefined();
  });
});
