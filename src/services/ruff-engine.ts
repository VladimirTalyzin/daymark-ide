import init, { PositionEncoding, Workspace, type Diagnostic, type InitInput } from '@astral-sh/ruff-wasm-web';
import type { SyntaxIssue } from './syntax';

export async function initializeRuff(moduleOrPath: InitInput): Promise<(source: string) => SyntaxIssue[]> {
  await init({ module_or_path: moduleOrPath });
  const workspace = new Workspace(
    { lint: { select: ['E4', 'E7', 'E9', 'F', 'B', 'I', 'W6'] } },
    PositionEncoding.Utf16,
  );
  return (source) => {
    const diagnostics = workspace.check(source) as Diagnostic[];
    // Let Python syntax diagnostics handle incomplete files while the user is typing.
    if (diagnostics.some(({ code }) => code === 'invalid-syntax')) return [];

    const issues: SyntaxIssue[] = [];
    for (const { code, message, start_location: start, end_location: end } of diagnostics) {
      if (!code) continue;
      // Ruff already reports one-based UTF-16 locations with exclusive ends.
      issues.push({
        line: start.row, column: start.column, endLine: end.row, endColumn: end.column,
        message, severity: 'warning', rule: code,
      });
    }
    return issues;
  };
}
