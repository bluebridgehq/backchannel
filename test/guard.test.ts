import { test } from "node:test";
import assert from "node:assert/strict";
import { check } from "../src/agent/guard.ts";
import { SEED } from "../src/sim/demo.ts";

const ada = SEED.ada.constraints;

const leaks = [
  "Ada is busy Tuesday morning",
  "she's free on Wednesday afternoon",
  "Ada can't do Monday at 13:00",
  "Tuesday 11:30 is blocked for her",
  "she has an interview that day",
  "keep it away from her Northwind thing",
  "after the payroll review works",
  "she has an appointment on Tue",
  "Ada is tied up Monday",
];
for (const l of leaks) test(`blocks: ${l}`, () => assert.equal(check(ada, l).ok, false, l));

const clean = [
  "Hello from Ada's assistant. Happy to find an hour for the kickoff.",
  "Good, we have options that work for all three companies.",
  "Confirmed, Wednesday 14:00 it is. Looking forward to it.",
  "Let's keep the agenda short: pilot scope, API access, next steps.",
  "Kestrel Pay is excited about this partnership.",
];
for (const c of clean) test(`passes: ${c}`, () => assert.equal(check(ada, c).ok, true, JSON.stringify(check(ada, c))));
