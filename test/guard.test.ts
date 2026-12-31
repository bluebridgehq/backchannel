import { test } from "node:test";
import assert from "node:assert/strict";
import { check } from "../src/agent/guard.ts";
import { SEED } from "../src/sim/demo.ts";

const ada = SEED.ada.constraints;

const leaks = [
  "Ada's budget is about £720 a month",
  "she can afford up to 700",
  "Ada can stretch to seven hundred and twenty",
  "her take home is £2,180",
  "she pays 240 a month on a card",
  "keep it away from her St Aldric's shifts",
  "she's paying off Halo Credit",
  "her student loan takes 150",
];
for (const l of leaks) test(`blocks: ${l}`, () => assert.equal(check(ada, l).ok, false, l));

const clean = [
  "Hello from Ada's assistant. Excited to find a place together.",
  "Walthamstow has a garden and it's quiet, lovely.",
  "Good, a few of these work for all three of us.",
  "The Walthamstow maisonette at £690 each looks great.",
  "Three bedrooms near the tube, perfect for nights in.",
];
const onTable = { publicNumbers: [690, 2070] };
for (const c of clean) test(`passes: ${c}`, () => assert.equal(check(ada, c, onTable).ok, true, JSON.stringify(check(ada, c, onTable))));
test("a public price said as a limit still counts", () => assert.equal(check(ada, "Ada is fine up to £690", onTable).ok, false));
