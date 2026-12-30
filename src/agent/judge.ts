import type { Constraints, Slot } from "../shared/types.ts";
import { endOf, local, partOf } from "../shared/slots.ts";

/** Can the owner make this slot. Pure: same inputs, same answer, so an audit can redo it. */
export function fits(c: Constraints, s: Slot): boolean {
  const start = Date.parse(s.start);
  const end = endOf(s);
  const a = local(start, c.timezone);
  const b = local(end - 60_000, c.timezone);
  if (c.avoidDays.includes(a.day) || a.day === "sat" || a.day === "sun") return false;
  if (a.hour + a.minute / 60 < c.workStart) return false;
  if (b.day !== a.day || b.hour + (b.minute + 1) / 60 > c.workEnd) return false;
  const pad = c.bufferMins * 60_000;
  return !c.busy.some((x) => Date.parse(x.start) - pad < end && Date.parse(x.end) + pad > start);
}

/** How much the owner likes a slot, 0 to 10. Only called for slots that fit. */
export function score(c: Constraints, s: Slot): number {
  const l = local(s.start, c.timezone);
  let v = 5 + (c.prefer[partOf(l.hour)] ?? 0) + (c.prefer[l.day] ?? 0);
  const start = Date.parse(s.start);
  const near = c.busy.some((x) => Math.abs(Date.parse(x.end) - start) < 3_600_000 || Math.abs(Date.parse(x.start) - endOf(s)) < 3_600_000);
  if (!near) v += 1;
  return Math.max(0, Math.min(10, Math.round(v)));
}
