# Mago 1.62.0 WebAssembly

The upstream [Mago 1.62.0 WASM release archive](https://github.com/carthage-software/mago/releases/download/1.62.0/mago-1.62.0-wasm.tar.gz) contains `mago_wasm_bg.js` and `mago_wasm_bg.wasm`. The JavaScript binding is copied as published. The binary is stored as gzip and decompressed by the analysis worker when enabled. The local TypeScript declaration describes the two binding functions that Daymark uses.

| File | SHA-256 |
| --- | --- |
| Release archive | `d2240f5ad3f94f1f909279f031f57a7673524c9fa8eab4fcb2dcb0152ec20d78` |
| `mago_wasm_bg.js` | `79c52cf06b696c080553afa13d3d3603b5e49630dd5b21ee1e681d5a953d7595` |
| `mago_wasm_bg.wasm` | `3e882796cf3f07c7d4e9f584beb88f7aaa8dff0572aeca22dabe467e2a77b542` |
| `mago_wasm_bg.wasm.gz` | `8c9830b8dab4e3a25ac93c525da1bd9bdffe0467442b4c0256b1e234af73b935` |

To reproduce the checked-in gzip, verify and extract the upstream archive, then run `node -e "const fs = require('node:fs'); const zlib = require('node:zlib'); fs.writeFileSync('mago_wasm_bg.wasm.gz', zlib.gzipSync(fs.readFileSync('mago_wasm_bg.wasm'), { level: 9 }));"` using Node.js 22.20.0. The unpacked WASM digest identifies the module independently of compression.

Mago is available under the [MIT License](../../../public/licenses/mago-1.62.0/LICENSE-MIT) or [Apache License 2.0](../../../public/licenses/mago-1.62.0/LICENSE-APACHE). The [upstream release workflow](https://github.com/carthage-software/mago/blob/1.62.0/.github/workflows/cd.yml) produces the WASM archive and its build attestation.
