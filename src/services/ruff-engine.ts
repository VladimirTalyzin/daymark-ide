import init, { PositionEncoding, Workspace, type Diagnostic, type InitInput } from '@astral-sh/ruff-wasm-web';
import type { DiagnosticEdit, DiagnosticFix, SyntaxIssue } from './syntax';

const rulesUrl = 'https://docs.astral.sh/ruff/rules/';

// Ruff WASM 0.17.6 exposes edits without their native applicability. Offer rules
// whose fixes in this version are safe in the editor's file context.
const safeFixRules = new Set(['E703', 'E713', 'E714', 'I001', 'W605']);

function canApplyFix(code: string, path?: string): boolean {
  if (code !== 'F401') return safeFixRules.has(code);
  // WASM checks a synthetic filename, so it cannot make F401's package-initializer distinction.
  const name = path?.split(/[\\/]/).at(-1)?.toLowerCase();
  return !!name && !/^__init__\.(?:py|pyi|pyw)$/.test(name);
}

type Location = Diagnostic['start_location'];

function sourceOffsets(source: string): (location: Location) => number | undefined {
  const starts = [0];
  const ends: number[] = [];
  for (const match of source.matchAll(/\r\n?|\n/g)) {
    ends.push(match.index);
    starts.push(match.index + match[0].length);
  }
  ends.push(source.length);

  return ({ row, column }) => {
    const start = starts[row - 1];
    const end = ends[row - 1];
    if (start === undefined || end === undefined || column < 1 || start + column - 1 > end) return;
    return start + column - 1;
  };
}

function toFix(
  code: string,
  fix: NonNullable<Diagnostic['fix']>,
  offsetAt: ReturnType<typeof sourceOffsets>,
): DiagnosticFix | undefined {
  const edits: DiagnosticEdit[] = [];
  for (const { location, end_location, content } of fix.edits) {
    const from = offsetAt(location);
    const to = offsetAt(end_location);
    if (from === undefined || to === undefined || from > to) return;
    edits.push({ from, to, insert: content ?? '' });
  }
  if (edits.length === 0) return;
  return { title: fix.message ?? `Apply ${code} fix`, edits };
}

export async function initializeRuff(moduleOrPath: InitInput): Promise<(source: string, path?: string) => SyntaxIssue[]> {
  await init({ module_or_path: moduleOrPath });
  const workspace = new Workspace(
    { lint: { select: ['E4', 'E7', 'E9', 'F', 'B', 'I', 'W6'] } },
    PositionEncoding.Utf16,
  );
  return (source, path) => {
    const diagnostics = workspace.check(source) as Diagnostic[];
    // Let Python syntax diagnostics handle incomplete files while the user is typing.
    if (diagnostics.some(({ code }) => code === 'invalid-syntax')) return [];

    let offsetAt: ReturnType<typeof sourceOffsets> | undefined;
    const issues: SyntaxIssue[] = [];
    for (const { code, message, start_location: start, end_location: end, annotations, subDiagnostics, fix } of diagnostics) {
      if (!code) continue;
      const action = fix && canApplyFix(code, path) ? toFix(code, fix, offsetAt ??= sourceOffsets(source)) : undefined;
      const detailMessages = [
        ...(code === 'I001' ? ['Ruff groups imports by origin, sorts them, and removes duplicates according to its isort settings.'] : []),
        ...annotations.map((annotation) => annotation.message),
        ...subDiagnostics.map((diagnostic) => diagnostic.message),
        fix?.message,
      ];
      const details = [...new Set(detailMessages.filter(
        (detail): detail is string => !!detail && detail !== message && detail !== action?.title,
      ))];
      const documentationUrl = code === 'I001' ? `${rulesUrl}unsorted-imports/`
        : /^[A-Z]+\d+$/.test(code) ? `${rulesUrl}#${code}` : rulesUrl;
      // Ruff already reports one-based UTF-16 locations with exclusive ends.
      issues.push({
        line: start.row, column: start.column, endLine: end.row, endColumn: end.column,
        message, severity: 'warning', source: 'Ruff', rule: code, documentationUrl,
        details: details.length ? details : undefined, fixes: action ? [action] : undefined,
      });
    }
    return issues;
  };
}
