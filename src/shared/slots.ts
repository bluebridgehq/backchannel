import type { Slot } from "./types.ts";

export const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export const PARTS = ["morning", "midday", "afternoon"] as const;

/** The public meeting request: which week, which UTC hours, how long. */
export type Window = { weekOf: string; fromHour: number; toHour: number; minutes: number };

export const DEFAULT_WINDOW: Window = { weekOf: "2027-01-04", fromHour: 8, toHour: 16, minutes: 60 };

/** Agents only answer about start times at least this far apart. Finer steps are how a calendar gets mapped. */
export const MIN_GAP_MINS = 60;

const pad = (n: number) => String(n).padStart(2, "0");

export function slotId(start: string): string {
  const d = new Date(start);
  return `${DAYS[d.getUTCDay()]}-${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
}

export const makeSlot = (start: string, minutes: number): Slot => ({ id: slotId(start), start: new Date(start).toISOString(), minutes });

export const endOf = (s: Slot): number => Date.parse(s.start) + s.minutes * 60_000;

/** Every slot in the window, ordered so the middle of the UTC day comes first and days take turns. */
export function grid(w: Window): Slot[] {
  const hours: number[] = [];
  for (let h = w.fromHour; h + w.minutes / 60 <= w.toHour + 1e-9; h++) hours.push(h);
  const mid = (w.fromHour + w.toHour) / 2;
  hours.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid) || b - a);
  const monday = Date.parse(w.weekOf + "T00:00:00Z");
  const out: Slot[] = [];
  for (const h of hours) for (let d = 0; d < 5; d++) out.push(makeSlot(new Date(monday + d * 86_400_000 + h * 3_600_000).toISOString(), w.minutes));
  return out;
}

/** The next batch the convener puts on the table. */
export function nextBatch(w: Window, seen: Slot[], size = 6): Slot[] {
  const used = new Set(seen.map((s) => s.id));
  return grid(w).filter((s) => !used.has(s.id)).slice(0, size);
}

export type Local = { day: (typeof DAYS)[number]; hour: number; minute: number; label: string };

/** A moment as someone in `tz` sees it. */
export function local(at: string | number, tz: string): Local {
  const d = new Date(at);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  const day = parts.weekday.toLowerCase().slice(0, 3) as Local["day"];
  return { day, hour: Number(parts.hour), minute: Number(parts.minute), label: `${parts.weekday} ${parts.day} ${parts.month}, ${parts.hour}:${parts.minute}` };
}

export const partOf = (hour: number): (typeof PARTS)[number] => (hour < 12 ? "morning" : hour < 14 ? "midday" : "afternoon");

/** How a slot reads in UTC, for the shared window. */
export const utcLabel = (s: Slot): string => `${local(s.start, "UTC").label} UTC`;
