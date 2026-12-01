import { checkTypeScriptProject, findTypeScriptDefinitions } from './project-typescript-engine';
import type { ProjectTypescriptRequest, ProjectTypescriptResponse } from './project-typescript';

function reply(message: ProjectTypescriptResponse): void {
  self.postMessage(message);
}

self.onmessage = ({ data }: MessageEvent<ProjectTypescriptRequest>) => {
  const { id, files } = data;
  try {
    if (data.type === 'check') {
      reply({ type: 'diagnostics', id, diagnostics: checkTypeScriptProject(files) });
    } else {
      reply({ type: 'definition', id, locations: findTypeScriptDefinitions(files, data.path, data.offset) });
    }
  } catch (error) {
    reply({ type: 'error', id, message: error instanceof Error ? error.message : String(error) });
  }
};

reply({ type: 'ready' });
