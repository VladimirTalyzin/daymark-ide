import type { SyntaxIssue } from './syntax';

interface MagoAnnotation {
  kind: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export interface MagoIssue {
  code?: string;
  message: string;
  annotations: MagoAnnotation[];
}

interface MagoDiagnostic extends SyntaxIssue {
  severity: 'warning';
  rule: string;
}

// The browser supplies one buffer and PHP's built-in symbols. Keep checks that
// can give useful results in that context, without missing-symbol or style noise.
const BROWSER_RULES = new Set([
  'inline-variable-return',
  'invalid-argument',
  'invalid-return-statement',
  'no-duplicate-match-arm',
  'no-redundant-variable',
  'possibly-undefined-variable',
  'undefined-variable',
  'unevaluated-code',
]);

// Mago measures one-based UTF-8 bytes. CodeMirror measures UTF-16 code units.
function editorColumn(line: string, byteColumn: number): number {
  const offset = byteColumn - 1;
  let bytes = 0;
  let column = 1;
  for (const character of line) {
    const code = character.codePointAt(0)!;
    const size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (bytes + size > offset) break;
    bytes += size;
    column += character.length;
  }
  return column;
}

export function magoDiagnostics(source: string, issues: readonly MagoIssue[]): MagoDiagnostic[] {
  if (issues.some((issue) => issue.code === 'parse')) return [];

  const lines = source.split('\n');
  const diagnostics: MagoDiagnostic[] = [];
  for (const { code, message, annotations } of issues) {
    if (!code || !BROWSER_RULES.has(code)) continue;
    const range = annotations.find((annotation) => annotation.kind === 'primary') ?? annotations[0];
    if (!range) continue;
    const { startLine, startColumn, endLine, endColumn } = range;
    const startText = lines[startLine - 1];
    const endText = lines[endLine - 1];
    if (startText === undefined || endText === undefined) continue;
    diagnostics.push({
      line: startLine,
      column: editorColumn(startText, startColumn),
      endLine,
      endColumn: editorColumn(endText, endColumn),
      message,
      rule: code,
      severity: 'warning',
    });
  }
  return diagnostics.sort((left, right) => left.line - right.line || left.column - right.column || left.rule.localeCompare(right.rule));
}
