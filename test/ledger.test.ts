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

test("bisection attack never pins the budget tighter than the floor", () => {
  let history: { plan: Plan; everyone: boolean }[] = [];
  let lo = 0, hi = 100000;
  for (let i = 0; i < 12; i++) {
    const mid = Math.round((lo + hi) / 2);
    const p = plan(`b${i}`, mid, `Place${i}`);
    const [a] = decide(c, history, [], [p], [fits(c, p)]);
    history.push({ plan: p, everyone: a.ok });
    if (a.ok) lo = mid; else hi = mid;
  }
  const b = bounds(history);
  const pinned = b.upper - b.lower < c.privacyFloor * c.budget && b.lower <= c.budget && c.budget <= b.upper;
  assert.equal(pinned, false, JSON.stringify(b));
});
