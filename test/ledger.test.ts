import { test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "../src/agent/ledger.ts";
import { fits, score } from "../src/agent/judge.ts";
import { LISTINGS, nextBatch } from "../src/shared/listings.ts";
import { SEED, PEOPLE } from "../src/sim/demo.ts";
import type { Constraints, Listing } from "../src/shared/types.ts";

const rich: Constraints = { ...SEED.ada.constraints, maxShare: 5000, dealbreakers: [], maxAnswers: 15 };
const brixton = LISTINGS.find((l) => l.id === "brixton-terrace")!;
const at = (share: number): Listing => (share === brixton.share ? brixton : { ...brixton, id: `custom-${share}`, share, rent: share * 3, base: brixton.id, custom: true });

test("probe: the same flat at a share less than £50 from one already asked counts as no", () => {
  const round = [850, 830, 810, 790, 770, 750].map(at);
  const ans = decide(rich, [], round, round.map(() => true));
  assert.deepEqual(ans.map((a) => a.ok), [true, false, false, true, false, false]);
  assert.equal(ans[1].reason, "probe");
});

test("probe rule holds across rounds", () => {
  const ans = decide(rich, [at(850)], [at(820), at(800)], [true, true]);
  assert.deepEqual(ans.map((a) => a.ok), [false, true]);
});

test("different flats at close rents are not a probe", () => {
  const two = LISTINGS.filter((l) => ["tottenham-lift", "croydon-newbuild"].includes(l.id));
  assert.deepEqual(decide(rich, [], two, [true, true]).map((a) => a.ok), [true, true]);
});

test("budget: no more answers than the owner allows in one hunt", () => {
  const c = { ...rich, maxAnswers: 4 };
  const round = LISTINGS.slice(0, 6);
  const ans = decide(c, [], round, round.map(() => true));
  assert.deepEqual(ans.map((a) => a.ok), [true, true, true, true, false, false]);
  assert.equal(ans[4].reason, "budget");
});

test("judge checks the share against the budget, then dealbreakers by area and feature", () => {
  const find = (id: string) => LISTINGS.find((l) => l.id === id)!;
  const ada = SEED.ada.constraints;
  assert.equal(fits(ada, find("brixton-terrace")), false, "£850 is over £720");
  assert.equal(fits(ada, find("stratford-lower")), false, "basement");
  assert.equal(fits(ada, find("walthamstow-maisonette")), true);
  assert.equal(fits(SEED.bola.constraints, find("croydon-newbuild")), false, "Croydon");
  assert.ok(score(ada, find("walthamstow-maisonette")) > score(ada, find("peckham-bakery")), "quiet and near the tube");
});

test("demo hunt: nothing in the first batch, three flats in the second, Walthamstow wins", () => {
  const b1 = nextBatch(LISTINGS, []);
  assert.ok(b1.every((l) => !PEOPLE.every((p) => fits(SEED[p].constraints, l))));
  const b2 = nextBatch(LISTINGS, b1);
  const ok = b2.filter((l) => PEOPLE.every((p) => fits(SEED[p].constraints, l)));
  assert.deepEqual(ok.map((l) => l.id), ["walthamstow-maisonette", "peckham-bakery", "tottenham-lift"]);
  const total = (id: string) => PEOPLE.reduce((n, p) => n + score(SEED[p].constraints, ok.find((l) => l.id === id)!), 0);
  assert.ok(total("walthamstow-maisonette") > total("tottenham-lift"));
  assert.ok(total("tottenham-lift") > total("peckham-bakery"));
});
