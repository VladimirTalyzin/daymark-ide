import { extname } from '../dom';

const TYPESCRIPT_INPUTS = new Set(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'json', 'jsonc']);

export function isTypeScriptInput(path: string): boolean {
  return TYPESCRIPT_INPUTS.has(extname(path));
}
