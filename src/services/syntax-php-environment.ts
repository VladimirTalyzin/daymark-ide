// php-parser reads process.arch to select PHP's integer literal range.
// Provide the 64-bit range in this worker without adding a Node polyfill to Daymark.
const scope = globalThis as typeof globalThis & { process?: { arch: string } };
scope.process ??= { arch: 'x64' };

export {};
