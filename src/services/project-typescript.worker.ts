import { checkTypeScriptProject } from './project-typescript-engine';
import type { ProjectTypescriptRequest, ProjectTypescriptResponse } from './project-typescript';

function reply(message: ProjectTypescriptResponse): void {
  self.postMessage(message);
}

self.onmessage = ({ data: { id, files } }: MessageEvent<ProjectTypescriptRequest>) => {
  try {
    reply({ type: 'result', id, diagnostics: checkTypeScriptProject(files) });
  } catch (error) {
    reply({ type: 'error', id, message: error instanceof Error ? error.message : String(error) });
  }
};

reply({ type: 'ready' });
