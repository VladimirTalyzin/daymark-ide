const PYODIDE_CDN = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';

interface OutputHandlers {
  batched: (text: string) => void;
}

export interface PyodideRuntime {
  version: string;
  runPython(source: string): unknown;
  runPythonAsync(source: string): Promise<unknown>;
  setStdout(handlers: OutputHandlers): void;
  setStderr(handlers: OutputHandlers): void;
}

export async function loadBrowserPython(): Promise<PyodideRuntime> {
  const module = await import(/* @vite-ignore */ `${PYODIDE_CDN}pyodide.mjs`);
  return module.loadPyodide({ indexURL: PYODIDE_CDN });
}
