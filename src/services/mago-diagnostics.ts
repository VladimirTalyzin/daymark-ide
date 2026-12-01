import type { DiagnosticFix, SyntaxIssue } from './syntax';
import { magoInlineReturnFixes } from './mago-quick-fixes';

interface MagoAnnotation {
  kind: string;
  message?: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export interface MagoIssue {
  code?: string;
  source?: 'linter' | 'analyzer' | 'both';
  message: string;
  notes?: string[];
  help?: string;
  link?: string;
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

const MAGO_DOCS = 'https://mago.carthage.software/1.62.0/en/tools';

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

export function magoDiagnostics(
  source: string,
  issues: readonly MagoIssue[],
  ruleDescriptions: ReadonlyMap<string, string> = new Map(),
): MagoDiagnostic[] {
  if (issues.some((issue) => issue.code === 'parse')) return [];

  const lines = source.split('\n');
  const lineOffsets: number[] = [];
  let offset = 0;
  for (const line of lines) {
    lineOffsets.push(offset);
    offset += line.length + 1;
  }
  const position = (line: number, column: number) => lineOffsets[line - 1] + editorColumn(lines[line - 1], column) - 1;
  const inlineReturnFixes = issues.some((issue) => issue.code === 'inline-variable-return')
    ? magoInlineReturnFixes(source)
    : undefined;
  const diagnostics: MagoDiagnostic[] = [];
  for (const { code, message, annotations, notes = [], help, link, source: issueSource } of issues) {
    if (!code || !BROWSER_RULES.has(code)) continue;
    const range = annotations.find((annotation) => annotation.kind === 'primary') ?? annotations[0];
    if (!range) continue;
    const { startLine, startColumn, endLine, endColumn } = range;
    const startText = lines[startLine - 1];
    const endText = lines[endLine - 1];
    if (startText === undefined || endText === undefined) continue;
    const details = [...new Set([
      ruleDescriptions.get(code)?.trim(), ...annotations.map((annotation) => annotation.message), ...notes, help,
    ])].filter((detail): detail is string => !!detail && detail !== message);
    const documentationUrl = link || (ruleDescriptions.has(code)
      ? `${MAGO_DOCS}/linter/rules/#${encodeURIComponent(code)}`
      : issueSource === 'analyzer' ? `${MAGO_DOCS}/analyzer/overview/` : undefined);
    const returned = annotations.find((annotation) => annotation.kind === 'secondary');
    let fix: DiagnosticFix | undefined;
    if (code === 'inline-variable-return' && returned && lines[returned.startLine - 1] !== undefined
      && lines[returned.endLine - 1] !== undefined) {
      const key = [
        position(startLine, startColumn), position(endLine, endColumn),
        position(returned.startLine, returned.startColumn), position(returned.endLine, returned.endColumn),
      ].join(':');
      fix = inlineReturnFixes?.get(key);
    }
    diagnostics.push({
      line: startLine,
      column: editorColumn(startText, startColumn),
      endLine,
      endColumn: editorColumn(endText, endColumn),
      message,
      rule: code,
      severity: 'warning',
      source: 'Mago',
      ...(details.length ? { details } : {}),
      ...(documentationUrl ? { documentationUrl } : {}),
      ...(fix ? { fixes: [fix] } : {}),
    });
  }
  return diagnostics.sort((left, right) => left.line - right.line || left.column - right.column || left.rule.localeCompare(right.rule));
}
