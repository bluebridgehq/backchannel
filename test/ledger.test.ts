import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, bounds } from "../src/agent/ledger.ts";
import { fits } from "../src/agent/judge.ts";
import type { Constraints, Plan } from "../src/shared/types.ts";

const c: Constraints = { budget: 40000, privacyFloor: 0.2, dates: ["2027-01-01"], avoidTags: [], likeTags: {}, secretWords: [] };
const plan = (id: string, cost: number, place = "Tarkwa Bay"): Plan => ({ id, title: id, place, date: "2027-01-01", cost, tags: [], blurb: "" });

test("price probe: abstains after two prices for the same place and date", () => {
  const round = [plan("p30", 30000), plan("p35", 35000), plan("p38", 38000), plan("p39", 39000)];
  const ans = decide(c, [], [], round, round.map((p) => fits(c, p)));
  assert.deepEqual(ans.map((a) => a.ok), [true, true, false, false]);
  assert.equal(ans[2].reason, "probe");
});

test("floor: will not let the public bounds close in on the budget", () => {
  const history = [{ plan: plan("x", 45000, "Elegushi"), everyone: false }];
  const round = [plan("a", 20000, "A"), plan("b", 38000, "B")];
  const ans = decide(c, history, [], round, round.map((p) => fits(c, p)));
  assert.equal(ans[0].ok, true);
  assert.equal(ans[1].ok, false);
  assert.equal(ans[1].reason, "floor");
});
