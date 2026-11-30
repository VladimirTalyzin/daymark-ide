import { loadBrowserPython } from './pyodide';
import type { PythonResponse } from './python';

function send(message: PythonResponse): void {
  self.postMessage(message);
}

async function initialize(): Promise<void> {
  try {
    const runtime = await loadBrowserPython();
    runtime.setStdout({ batched: (text: string) => send({ type: 'output', kind: 'out', text }) });
    runtime.setStderr({ batched: (text: string) => send({ type: 'output', kind: 'err', text }) });
    let queue = Promise.resolve();
    self.addEventListener('message', ({ data }: MessageEvent<{ id: number; code: string }>) => {
      queue = queue.then(async () => {
        try {
          await runtime.runPythonAsync(data.code);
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

void initialize();
