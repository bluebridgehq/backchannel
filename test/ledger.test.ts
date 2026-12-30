import { test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "../src/agent/ledger.ts";
import { fits, score } from "../src/agent/judge.ts";
import { makeSlot, nextBatch, DEFAULT_WINDOW } from "../src/shared/slots.ts";
import { SEED, PEOPLE } from "../src/sim/demo.ts";
import type { Constraints } from "../src/shared/types.ts";

const free: Constraints = { ...SEED.ada.constraints, busy: [], maxAnswers: 15 };
const at = (hhmm: string, day = "05") => makeSlot(`2027-01-${day}T${hhmm}:00Z`, 60);

test("probe: slots less than an hour from one already asked count as no", () => {
  const round = ["10:00", "10:15", "10:30", "10:45", "11:00", "11:15"].map((t) => at(t));
  const ans = decide(free, [], round, round.map(() => true));
  assert.deepEqual(ans.map((a) => a.ok), [true, false, false, false, true, false]);
  assert.equal(ans[1].reason, "probe");
});

test("probe rule holds across rounds", () => {
  const ans = decide(free, [at("12:00")], [at("12:30"), at("13:00")], [true, true]);
  assert.deepEqual(ans.map((a) => a.ok), [false, true]);
});

test("budget: no more answers than the owner allows in one meeting", () => {
  const c = { ...free, maxAnswers: 4 };
  const round = ["08:00", "09:00", "10:00", "11:00", "12:00", "13:00"].map((t) => at(t));
  const ans = decide(c, [], round, round.map(() => true));
  assert.deepEqual(ans.map((a) => a.ok), [true, true, true, true, false, false]);
  assert.equal(ans[4].reason, "budget");
});

test("judge respects time zones, working hours, buffers and days off", () => {
  const bola = SEED.bola.constraints;
  assert.equal(fits(bola, at("12:00", "07")), false, "physio");
  assert.equal(fits(bola, at("11:00", "07")), false, "buffer before physio");
  assert.equal(fits(bola, at("13:00", "05")), true);
  assert.equal(fits(bola, at("13:00", "08")), false, "Friday off");
  const chidi = SEED.chidi.constraints;
  assert.equal(fits(chidi, at("14:00", "05")), false, "17:00 in Nairobi is after hours");
  assert.equal(fits(chidi, at("13:00", "05")), true);
});

test("demo week: nothing in the first batch, two slots in the second, Wednesday wins", () => {
  const b1 = nextBatch(DEFAULT_WINDOW, []);
  assert.ok(b1.every((s) => !PEOPLE.every((p) => fits(SEED[p].constraints, s))));
  const b2 = nextBatch(DEFAULT_WINDOW, b1);
  const ok = b2.filter((s) => PEOPLE.every((p) => fits(SEED[p].constraints, s)));
  assert.deepEqual(ok.map((s) => s.id), ["tue-05-1300", "wed-06-1300"]);
  const total = (id: string) => PEOPLE.reduce((n, p) => n + score(SEED[p].constraints, ok.find((s) => s.id === id)!), 0);
  assert.ok(total("wed-06-1300") > total("tue-05-1300"));
});
