import wasmUrl from '@astral-sh/ruff-wasm-web/ruff_wasm_bg.wasm?url';
import { initializeRuff } from './ruff-engine';
import { startSyntaxWorker } from './syntax-worker';

void startSyntaxWorker(() => initializeRuff(wasmUrl));
