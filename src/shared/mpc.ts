import { add, mul, sub, random, randomNonZero, toHex, fromHex } from "./field.ts";

/** Split each value into `n` additive shares. Returns shares[party][index]. */
export function share(values: bigint[], n: number): bigint[][] {
  const out: bigint[][] = Array.from({ length: n }, () => []);
  for (const v of values) {
    let rest = v;
    for (let p = 1; p < n; p++) {
      const r = random();
      out[p].push(r);
      rest = sub(rest, r);
    }
    out[0].push(rest);
  }
  return out;
}

export function sumVectors(vectors: bigint[][]): bigint[] {
  if (vectors.length === 0) return [];
  const len = vectors[0].length;
  const out = new Array<bigint>(len).fill(0n);
  for (const v of vectors) {
    if (v.length !== len) throw new Error("vector length mismatch");
    for (let i = 0; i < len; i++) out[i] = add(out[i], v[i]);
  }
  return out;
}

/** Input for the "can everyone do it" vote: 0 for yes, a random nonzero for no. */
export function allYesInput(ok: boolean[]): bigint[] {
  return ok.map((y) => (y ? 0n : mul(1n, randomNonZero())));
}

export function allYesResult(totals: bigint[]): boolean[] {
  return totals.map((t) => t === 0n);
}

export const encode = (v: bigint[]): string[] => v.map(toHex);
export const decode = (v: string[]): bigint[] => v.map(fromHex);
