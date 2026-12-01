import type { SyntaxIssue, SyntaxRequest, SyntaxResponse } from './syntax';

type Check = (source: string, path?: string) => SyntaxIssue[];

interface SyntaxWorkerScope {
  onmessage: (event: MessageEvent<SyntaxRequest>) => void;
  postMessage: (data: SyntaxResponse) => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function startSyntaxWorker(initialize: () => Check | Promise<Check>): Promise<void> {
  const scope = self as unknown as SyntaxWorkerScope;
  try {
    const check = await initialize();
    scope.onmessage = ({ data: { id, source, path } }) => {
      try {
        scope.postMessage({ type: 'result', id, issues: check(source, path) });
      } catch (error) {
        scope.postMessage({ type: 'check-error', id, message: errorMessage(error) });
      }
    };
    scope.postMessage({ type: 'ready' });
  } catch (error) {
    scope.postMessage({ type: 'startup-error', message: errorMessage(error) });
  }
}
