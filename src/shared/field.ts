import { randomBytes } from "node:crypto";

export const P = (1n << 61n) - 1n;

export function mod(a: bigint): bigint {
  const r = a % P;
  return r < 0n ? r + P : r;
}

export function add(a: bigint, b: bigint): bigint {
  return mod(a + b);
}

export function sub(a: bigint, b: bigint): bigint {
  return mod(a - b);
}

export function mul(a: bigint, b: bigint): bigint {
  return mod(a * b);
}

export function random(): bigint {
  for (;;) {
    const v = randomBytes(8).readBigUInt64BE() & ((1n << 61n) - 1n);
    if (v < P) return v;
  }
}

export function randomNonZero(): bigint {
  for (;;) {
    const v = random();
    if (v !== 0n) return v;
  }
}

export const toHex = (v: bigint): string => v.toString(16);
export const fromHex = (s: string): bigint => mod(BigInt("0x" + s));
