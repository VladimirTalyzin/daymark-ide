import type { MagoIssue } from '../mago-diagnostics';

export function __wbg_set_wasm(exports: WebAssembly.Exports): void;
export function getRules(): Array<{ code: string; description: string }>;
export function run(code: string, settings: { phpVersion: string }): MagoIssue[];
