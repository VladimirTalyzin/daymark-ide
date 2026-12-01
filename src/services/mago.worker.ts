import magoUrl from './mago-assets/mago_wasm_bg.wasm.gz?url';
import * as bindings from './mago-assets/mago_wasm_bg.js';
import { magoDiagnostics } from './mago-diagnostics';
import { startSyntaxWorker } from './syntax-worker';

void startSyntaxWorker(async () => {
  const response = await fetch(magoUrl);
  if (!response.ok) throw new Error(`Could not load Mago WASM (HTTP ${response.status})`);

  const bytes = await response.arrayBuffer();
  const [first, second] = new Uint8Array(bytes);
  const body = first === 0x1f && second === 0x8b
    ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    : bytes;
  const wasmResponse = new Response(body, { headers: { 'Content-Type': 'application/wasm' } });
  const { instance } = await WebAssembly.instantiateStreaming(wasmResponse, { './mago_wasm_bg.js': bindings });
  bindings.__wbg_set_wasm(instance.exports);
  (instance.exports.__wbindgen_start as () => void)();

  const ruleDescriptions = new Map(bindings.getRules().map(({ code, description }) => [code, description]));
  return (source) => magoDiagnostics(source, bindings.run(source, { phpVersion: '8.5' }), ruleDescriptions);
});
