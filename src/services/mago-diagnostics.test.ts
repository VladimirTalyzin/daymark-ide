import { describe, expect, it } from 'vitest';
import { magoDiagnostics, type MagoIssue } from './mago-diagnostics';

const source = '<?php\necho "Привет 🌾"; echo $неопределено;';
const line = source.split('\n')[1];
const start = line.indexOf('$');
const end = line.indexOf(';', start);
const byteColumn = (offset: number) => new TextEncoder().encode(line.slice(0, offset)).length + 1;

function finding(code: string): MagoIssue {
  return {
    code,
    message: 'A problem was found',
    annotations: [
      { kind: 'secondary', startLine: 1, startColumn: 1, endLine: 1, endColumn: 6 },
      { kind: 'primary', startLine: 2, startColumn: byteColumn(start), endLine: 2, endColumn: byteColumn(end) },
    ],
  };
}

describe('Mago browser diagnostics', () => {
  it('uses the primary range and converts one-based UTF-8 byte columns to UTF-16', () => {
    expect(magoDiagnostics(source, [finding('undefined-variable')])).toEqual([{
      line: 2,
      column: start + 1,
      endLine: 2,
      endColumn: end + 1,
      message: 'A problem was found',
      rule: 'undefined-variable',
      severity: 'warning',
      source: 'Mago',
    }]);
  });

  it('filters missing project symbols and leaves syntax errors to the syntax checker', () => {
    expect(magoDiagnostics(source, [finding('non-existent-class'), finding('missing-docs')])).toEqual([]);
    expect(magoDiagnostics(source, [finding('undefined-variable'), finding('parse')])).toEqual([]);
  });
});
