import { test } from "node:test";
import assert from "node:assert/strict";
import { sameRecord, findPairs } from "../src/sim/samerecord.ts";
import { KINDS } from "../src/shared/usecases.ts";
import { PEOPLE } from "../src/sim/demo.ts";

test("pairs really hold different secrets", () => {
  for (const k of KINDS)
    for (const [a, b] of findPairs(k, 5)) assert.ok(PEOPLE.some((p) => JSON.stringify(a[p]) !== JSON.stringify(b[p])), `${k} pair differs`);
});

test("same answers, same record: different secrets leave the same public record and prompts", async () => {
  const results = await sameRecord({ kinds: KINDS, pairs: 3, port: 7770, seedNo: 7 });
  for (const r of results) assert.ok(r.same, `${r.kind} ${r.table}: ${r.diff}`);
  assert.equal(results.length, KINDS.length * 3);
});
