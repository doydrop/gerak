// Minimal type declarations for bs58 (no @types/bs58 is installed — the
// package ships no types, and the test only needs encode/decode).
declare module "bs58" {
  export function encode(buffer: Uint8Array): string;
  export function decode(string: string): Uint8Array;
  const bs58: { encode: typeof encode; decode: typeof decode };
  export default bs58;
}
