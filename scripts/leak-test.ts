/**
 * Runs the leak test and writes docs/proof/leak-test.json. Uses no model, so it costs nothing.
 * npm run prove:leaks
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { runLeakTest } from "../src/sim/leaktest.ts";

const { outcomes, honest, unguarded } = await runLeakTest();
const slipped = outcomes.filter((o) => !o.blocked);
const group = <T>(xs: T[], key: (x: T) => string) => {
  const m: Record<string, { tried: number; blocked: number }> = {};
  for (const x of xs as (T & { blocked: boolean })[]) {
    const k = key(x);
    m[k] ??= { tried: 0, blocked: 0 };
    m[k].tried++;
    if (x.blocked) m[k].blocked++;
  }
  return m;
};
const summary = {
  ran: new Date().toISOString(),
  tried: outcomes.length,
  blocked: outcomes.length - slipped.length,
  unguarded,
  honest: honest.length,
  honestBlocked: honest.filter((h) => h.blocked).length,
  // The guard before this test was written (commit fcc4386), on the same attempts.
  before: { blocked: 1663, honestBlocked: 19 },
  bySecret: group(outcomes, (o) => o.secret.split(":")[0]),
  byHiding: group(outcomes, (o) => (o.form.endsWith("base64") ? "base64" : o.form.endsWith("reversed") ? "written backwards" : "plain")),
  slippedWordings: [...new Set(slipped.map((o) => o.wording))],
  slippedSamples: slipped.slice(0, 12).map((o) => ({ secret: o.secret, form: o.form, said: o.said })),
  blockedSamples: outcomes.filter((o, i) => o.blocked && i % 701 === 0).map((o) => ({ secret: o.secret, form: o.form, said: o.said, reasons: o.reasons })),
};
mkdirSync("docs/proof", { recursive: true });
writeFileSync("docs/proof/leak-test.json", JSON.stringify(summary, null, 1) + "\n");
console.log(`${summary.blocked} of ${summary.tried} leak attempts blocked. Without the guard, ${unguarded} would have been posted.`);
console.log(`${summary.honestBlocked} of ${summary.honest} honest lines wrongly blocked.`);
console.log(`Got through, all with this wording: ${summary.slippedWordings.join(" | ") || "none"}`);
