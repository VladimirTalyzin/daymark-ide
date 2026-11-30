import { loadBrowserPython } from './pyodide';
import type { PythonRequest, PythonResponse } from './python';

function send(message: PythonResponse): void {
  self.postMessage(message);
}

async function initialize(): Promise<void> {
  try {
    const runtime = await loadBrowserPython();
    runtime.setStdout({ batched: (text: string) => send({ type: 'output', kind: 'out', text }) });
    runtime.setStderr({ batched: (text: string) => send({ type: 'output', kind: 'err', text }) });
    let queue = Promise.resolve();
    self.addEventListener('message', ({ data }: MessageEvent<PythonRequest>) => {
      queue = queue.then(async () => {
        try {
          const code = data.path === undefined ? data.code : fileExecution(data.code, data.path);
          await runtime.runPythonAsync(code);
          send({ type: 'result', id: data.id });
        } catch (error) {
          send({ type: 'result', id: data.id, error: String(error) });
        }
      });
    });
    const version = runtime.runPython('import sys\nsys.version.split()[0]');
    send({ type: 'ready', version: String(version ?? runtime.version) });
  } catch (error) {
    send({ type: 'init-error', message: String(error) });
  }
}

function fileExecution(source: string, path: string): string {
  const code = JSON.stringify(source);
  const filename = JSON.stringify(path);
  return `def __daymark_run_file(source, filename):
    import sys
    from types import ModuleType
    main = ModuleType('__main__')
    main.__file__ = filename
    previous_main = sys.modules.get('__main__')
    previous_argv = sys.argv
    sys.modules['__main__'] = main
    sys.argv = [filename]
    try:
        exec(compile(source, filename, 'exec'), main.__dict__)
    except SystemExit as error:
        if error.code not in (0, None):
            raise
    finally:
        sys.argv = previous_argv
        if previous_main is None:
            sys.modules.pop('__main__', None)
        else:
            sys.modules['__main__'] = previous_main

try:
    __daymark_run_file(${code}, ${filename})
finally:
    del __daymark_run_file`;
}

void initialize();
