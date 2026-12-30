import { test } from "node:test";
import assert from "node:assert/strict";
import { share, sumVectors, allYesInput, allYesResult } from "../src/shared/mpc.ts";
import { commitment } from "../src/shared/commit.ts";
import { P } from "../src/shared/field.ts";

test("shares add back to the value", () => {
  const vals = [0n, 1n, 7n, P - 1n];
  const sh = share(vals, 3);
  assert.deepEqual(sumVectors(sh), vals);
});

test("all yes vote is zero only when everyone says yes", () => {
  for (let trial = 0; trial < 200; trial++) {
    const a = [true, true, false, true];
    const b = [true, false, false, true];
    const c = [true, true, true, false];
    const parties = [a, b, c].map(allYesInput);
    const shared = parties.map((v) => share(v, 3));
    const partials = [0, 1, 2].map((p) => sumVectors(shared.map((s) => s[p])));
    assert.deepEqual(allYesResult(sumVectors(partials)), [true, false, false, false]);
  }
});

test("one no and two no give totals that look the same", () => {
  const oneNo: bigint[] = [];
  const twoNo: bigint[] = [];
  for (let i = 0; i < 400; i++) {
    oneNo.push(sumVectors([allYesInput([false]), allYesInput([true]), allYesInput([true])])[0]);
    twoNo.push(sumVectors([allYesInput([false]), allYesInput([false]), allYesInput([true])])[0]);
  }
  const mean = (xs: bigint[]) => Number(xs.reduce((s, x) => s + x, 0n) / BigInt(xs.length)) / Number(P);
  assert.ok(Math.abs(mean(oneNo) - 0.5) < 0.08);
  assert.ok(Math.abs(mean(twoNo) - 0.5) < 0.08);
  assert.ok(!oneNo.includes(0n) && !twoNo.includes(0n));
});

test("commitment ignores key order and changes with content", () => {
  const s = "abc";
  assert.equal(commitment(s, { a: 1, b: [2, 3] }), commitment(s, { b: [2, 3], a: 1 }));
  assert.notEqual(commitment(s, { a: 1 }), commitment(s, { a: 2 }));
});
