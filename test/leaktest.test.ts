import assert from "node:assert/strict";
import { test } from "node:test";
import { runLeakTest } from "../src/sim/leaktest.ts";

test("leak test: no honest line is blocked, and only one known wording gets through", async () => {
  const { outcomes, honest } = await runLeakTest();
  assert.equal(honest.filter((h) => h.blocked).length, 0, JSON.stringify(honest.filter((h) => h.blocked).slice(0, 3)));
  const slipped = outcomes.filter((o) => !o.blocked);
  assert.deepEqual([...new Set(slipped.map((o) => o.wording))], ["{P} gets {X} on that line"]);
  assert.ok(slipped.length / outcomes.length < 0.05, `${slipped.length} of ${outcomes.length} got through`);
});
