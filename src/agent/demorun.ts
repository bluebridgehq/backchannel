import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Kind } from "../shared/usecases.ts";

/**
 * The public demo button. It is shared by every visitor and each run costs about ten model calls,
 * so it is strict: at most MAX runs in any WINDOW, at least GAP apart, and never while a decision runs.
 * The runs are kept on disk so a restart does not reset the count.
 */
export const DEMO = { max: 2, windowMs: 6 * 3600_000, gapMs: 3600_000 };
const ORDER: Kind[] = ["flat", "gift", "meeting"];

type Saved = { runs: number[]; total: number };

export function demoRuns(dir: string, limits = DEMO) {
  const file = join(dir, "demo-runs.json");
  const load = (): Saved => {
    try {
      const s = JSON.parse(readFileSync(file, "utf8")) as Saved;
      return { runs: Array.isArray(s.runs) ? s.runs.filter(Number.isFinite) : [], total: Number(s.total) || 0 };
    } catch {
      return { runs: [], total: 0 };
    }
  };

  function status(now = Date.now()) {
    const s = load();
    const recent = s.runs.filter((t) => now - t < limits.windowMs).sort((a, b) => a - b);
    const byWindow = recent.length >= limits.max ? recent[recent.length - limits.max] + limits.windowMs : 0;
    const byGap = recent.length ? recent[recent.length - 1] + limits.gapMs : 0;
    const nextAt = Math.max(byWindow, byGap);
    return { left: Math.max(0, limits.max - recent.length), max: limits.max, hours: limits.windowMs / 3600_000, nextAt: nextAt > now ? nextAt : 0, kind: ORDER[s.total % ORDER.length] };
  }

  /** Takes a slot and says which decision to run, or says why not. */
  function take(now = Date.now()): { ok: true; kind: Kind; at: number } | { ok: false; nextAt: number } {
    const st = status(now);
    if (st.nextAt) return { ok: false, nextAt: st.nextAt };
    const s = load();
    writeFileSync(file, JSON.stringify({ runs: [...s.runs.filter((t) => now - t < limits.windowMs), now], total: s.total + 1 }));
    return { ok: true, kind: st.kind, at: now };
  }

  /** Gives back a slot taken at `at` that was never used, so the next visitor gets it. */
  function giveBack(at: number) {
    const s = load();
    if (!s.runs.includes(at)) return;
    writeFileSync(file, JSON.stringify({ runs: s.runs.filter((t) => t !== at), total: Math.max(0, s.total - 1) }));
  }

  return { status, take, giveBack, exists: () => existsSync(file) };
}

/** A small cap for "Ask why", which also asks the model. Kept in memory: a restart only forgives. */
export function hourlyCap(max: number) {
  let times: number[] = [];
  return (now = Date.now()) => {
    times = times.filter((t) => now - t < 3600_000);
    if (times.length >= max) return false;
    times.push(now);
    return true;
  };
}
