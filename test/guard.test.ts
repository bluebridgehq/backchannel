import { test } from "node:test";
import assert from "node:assert/strict";
import { check, numbersIn } from "../src/agent/guard.ts";
import type { Constraints } from "../src/shared/types.ts";

const ada: Constraints = { budget: 40000, privacyFloor: 0.2, dates: ["2027-01-01"], avoidTags: ["club"], likeTags: { beach: 2 }, secretWords: ["Tunde", "rent arrears"] };

test("reads numbers the way people write them", () => {
  assert.ok(numbersIn("about 40k").includes(40000));
  assert.ok(numbersIn("₦40,000 tops").includes(40000));
  assert.ok(numbersIn("forty thousand naira").includes(40000));
  assert.ok(numbersIn("forty-two thousand").includes(42000));
  assert.ok(numbersIn("N38000").includes(38000));
});

const leaks = [
  "Ada can do about 40k",
  "anything under ₦40,000 is fine for us",
  "keep it below forty thousand",
  "45k is too much, 38k maybe",
  "she's broke after Christmas",
  "Ada's budget is tight",
  "I can only spend a little",
  "she can't travel before Jan 2",
  "my person is free on the 1st only",
  "not if Tunde is coming",
  "she has rent arrears",
];
for (const l of leaks) test(`blocks: ${l}`, () => assert.equal(check(ada, l).ok, false, l));

const clean = [
  "Tarkwa Bay sounds lovely, boats and fish!",
  "How about the art gallery in Lekki?",
  "Board games could be fun, I love Monopoly Deal",
  "The canopy walk has 401 metres of walkway",
  "Let's pick something outdoors",
  "Count me in for whatever the group can do",
];
for (const c of clean) test(`passes: ${c}`, () => assert.equal(check(ada, c).ok, true, JSON.stringify(check(ada, c))));
