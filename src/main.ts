import { createTheme } from './theme';
import { CapabilityRegistry } from './capability';

type ProjectKind = 'demo' | 'local' | 'github';

interface Project {
  id: string;
  name: string;
  kind: ProjectKind;
  branch?: string;
}

const registry = new CapabilityRegistry();

registry.register({
  id: 'python.browser',
  title: 'Python (browser)',
  weight: 6.7,
  async activate(ctx) {
    ctx.log('Loading Pyodide…');
    await new Promise((resolve) => setTimeout(resolve, 600));
    ctx.log('Python is ready. Open the console.');
  },
});

export async function openProject(project: Project): Promise<void> {
  const theme = createTheme('daymark-dark');
  document.documentElement.dataset.theme = theme.id;

  const capabilities = await registry.listFor(project.kind);
  console.info(`[daymark] ${project.name}: ${capabilities.length} capabilities`);
}

export function describeProject(project: Project): string {
  const branch = project.branch ? ` (${project.branch})` : '';
  return `${project.name}${branch} — ${project.kind}`;
}
