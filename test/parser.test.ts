import { test } from "node:test";
import assert from "node:assert/strict";
import { heuristic, parsePayslip, withPayslip } from "../src/agent/parser.ts";
import { toPayslip, PAYSLIPS, SEED } from "../src/sim/demo.ts";

test("reads a payslip, with commas, deductions and the employer", () => {
  const p = parsePayslip(["Employer: Northgate Clinic", "Gross pay: £3,120.50", "Income tax - £410.00", "Net pay: £2,480.25", "Thanks for your work!"].join("\n"));
  assert.equal(p.employer, "Northgate Clinic");
  assert.deepEqual(p.money, [
    { what: "Gross pay", amount: 3120.5 },
    { what: "Income tax", amount: -410 },
    { what: "Net pay", amount: 2480.25 },
  ]);
  assert.equal(p.netPay, 2480.25);
});

test("a seeded payslip survives the round trip", () => {
  assert.deepEqual(parsePayslip(toPayslip(PAYSLIPS.ada)).money, PAYSLIPS.ada.money);
});

test("reads rules the way people say them", () => {
  const c = heuristic("I can pay up to £750 a month. No basements, never Croydon, I love a garden. Keep Fenwick private.");
  assert.equal(c.maxShare, 750);
  assert.ok(c.dealbreakers.includes("basement"));
  assert.ok(c.dealbreakers.includes("croydon"));
  assert.equal(c.prefer.garden, 2);
  assert.ok(c.secretWords.includes("Fenwick"));
});

test("a budget said in words", () => {
  assert.equal(heuristic("honestly I can afford eight hundred a month at most").maxShare, 800);
});

test("with no number given, the payslip suggests about a third of take home pay, and hides the employer", () => {
  const r = withPayslip({ ...SEED.ada.constraints, money: [], secretWords: [] }, toPayslip(PAYSLIPS.ada), false);
  assert.equal(r.suggested, 760);
  assert.equal(r.constraints.maxShare, 760);
  assert.ok(r.constraints.secretWords.includes("St Aldric's Hospital"));
  assert.equal(withPayslip(SEED.ada.constraints, toPayslip(PAYSLIPS.ada), true).constraints.maxShare, 720);
});
