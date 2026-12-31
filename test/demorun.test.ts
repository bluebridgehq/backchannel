import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { demoRuns, hourlyCap } from "../src/agent/demorun.ts";

const H = 3600_000;

test("demo runs: two in six hours, an hour apart, rotating decisions, kept on disk", () => {
  const dir = mkdtempSync(join(tmpdir(), "bc-demo-"));
  const d = demoRuns(dir);
  const t0 = 1_000_000_000_000;
  assert.deepEqual(d.take(t0), { ok: true, kind: "flat", at: t0 });
  assert.deepEqual(d.take(t0 + 10 * 60_000), { ok: false, nextAt: t0 + H });
  assert.deepEqual(d.take(t0 + H), { ok: true, kind: "gift", at: t0 + H });
  const full = d.take(t0 + 3 * H);
  assert.deepEqual(full, { ok: false, nextAt: t0 + 6 * H });
  assert.equal(demoRuns(dir).status(t0 + 3 * H).left, 0);
  assert.deepEqual(demoRuns(dir).take(t0 + 6 * H), { ok: true, kind: "meeting", at: t0 + 6 * H });
  assert.equal(demoRuns(dir).status(t0 + 6 * H + 1).kind, "flat");
});

test("ask why is capped per hour", () => {
  const ok = hourlyCap(2);
  assert.equal(ok(0), true);
  assert.equal(ok(1), true);
  assert.equal(ok(2), false);
  assert.equal(ok(H + 1), true);
});
