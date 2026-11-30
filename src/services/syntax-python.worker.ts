import { loadBrowserPython } from './pyodide';
import { startSyntaxWorker } from './syntax-worker';

interface PythonSyntaxError {
  line: number | null;
  column: number | null;
  endLine: number | null;
  endColumn: number | null;
  message: string;
}

const COMPILE_FOR_SYNTAX = `
import json
import warnings

def check_syntax(source):
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", SyntaxWarning)
            compile(source, "<editor>", "exec", dont_inherit=True)
    except SyntaxError as error:
        return json.dumps({
            "line": error.lineno,
            "column": error.offset,
            "endLine": error.end_lineno,
            "endColumn": error.end_offset,
            "message": error.msg,
        })
    return None

check_syntax
`;

function utf16Column(line: string, column: number): number {
  return Array.from(line).slice(0, Math.max(0, column - 1)).join('').length + 1;
}

void startSyntaxWorker(async () => {
  const runtime = await loadBrowserPython();
  const compile = runtime.runPython(COMPILE_FOR_SYNTAX) as (source: string) => string | undefined;
  return (source) => {
    const result = compile(source);
    if (!result) return [];

    const error = JSON.parse(result) as PythonSyntaxError;
    const lines = source.split('\n');
    const line = error.line ?? 1;
    const column = utf16Column(lines[line - 1] ?? '', error.column ?? 1);
    const endLine = error.endLine ?? line;
    const endColumn = error.endColumn != null && error.endColumn > 0
      ? utf16Column(lines[endLine - 1] ?? '', error.endColumn)
      : undefined;
    return [{ line, column, endLine, endColumn, message: error.message }];
  };
});
