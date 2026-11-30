export const LOCAL_AGENT_URL = 'http://127.0.0.1:7331';

export type AgentTool = 'tests' | 'ruff' | 'phpstan';

export interface AgentWorkspace {
  name: string;
  path: string;
  tools: Record<AgentTool, boolean>;
}

export interface AgentSearchMatch {
  path: string;
  line: number;
  column: number;
  text: string;
}

export interface AgentSearchResult {
  matches: AgentSearchMatch[];
  truncated: boolean;
}

export interface AgentDiagnostic {
  path: string;
  line: number;
  column: number;
  message: string;
  severity: 'error' | 'warning';
}

export interface AgentOutput {
  kind: 'out' | 'err';
  text: string;
}

export interface AgentRunResult {
  exitCode: number | null;
  diagnostics: AgentDiagnostic[];
}

type RunEvent =
  | ({ type: 'output' } & AgentOutput)
  | ({ type: 'result' } & AgentRunResult)
  | { type: 'error'; message: string };

export class LocalAgentClient {
  private readonly origin: string;

  constructor(private readonly token: string, baseUrl = LOCAL_AGENT_URL) {
    const url = new URL(baseUrl);
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new TypeError('The local agent address must be an HTTP loopback origin.');
    }
    this.origin = url.origin;
  }

  async describe(signal?: AbortSignal): Promise<AgentWorkspace> {
    const response = await this.request('/workspace', signal);
    return response.json() as Promise<AgentWorkspace>;
  }

  async search(query: string, signal?: AbortSignal): Promise<AgentSearchResult> {
    const response = await this.request('/search', signal, { query });
    return response.json() as Promise<AgentSearchResult>;
  }

  async run(tool: AgentTool, onOutput: (output: AgentOutput) => void, signal?: AbortSignal): Promise<AgentRunResult> {
    const response = await this.request('/run', signal, { tool });
    if (!response.body) throw new Error('The local agent returned an empty run stream.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let result: AgentRunResult | undefined;

    const readEvent = (line: string) => {
      if (!line.trim()) return;
      const event = JSON.parse(line) as RunEvent;
      if (event.type === 'error') throw new Error(event.message);
      if (event.type === 'output') onOutput({ kind: event.kind, text: event.text });
      if (event.type === 'result') result = { exitCode: event.exitCode, diagnostics: event.diagnostics };
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        const lines = pending.split('\n');
        pending = lines.pop() ?? '';
        for (const line of lines) readEvent(line);
      }
      readEvent(pending + decoder.decode());
      if (!result) throw new Error('The local agent disconnected before returning a result.');
      return result;
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
  }

  private async request(path: string, signal?: AbortSignal, body?: object): Promise<Response> {
    const response = await fetch(`${this.origin}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${this.token.trim()}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal,
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(detail?.error || `Local agent returned HTTP ${response.status}.`);
    }
    return response;
  }
}
