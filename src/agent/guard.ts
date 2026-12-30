import type { Constraints } from "../shared/types.ts";

export type Verdict = { ok: boolean; reasons: string[] };

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SCALES: Record<string, number> = { hundred: 100, thousand: 1000, k: 1000, grand: 1000, million: 1e6, m: 1e6 };

/** Every number a reader could take from the text, including "40k" and "forty five thousand". */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  const t = text.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1");
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*(k|grand|thousand|m|million)?\b/g)) {
    let v = parseFloat(m[1]);
    if (m[2]) v *= SCALES[m[2]];
    out.push(v);
  }
  const words = t.replace(/[-–]/g, " ").split(/[^a-z]+/).filter(Boolean);
  let cur = 0;
  let total = 0;
  let inNum = false;
  const flush = () => {
    if (inNum) out.push(total + cur);
    cur = 0;
    total = 0;
    inNum = false;
  };
  for (const w of words) {
    if (w in UNITS) {
      cur += UNITS[w];
      inNum = true;
    } else if (w in SCALES && inNum) {
      if (SCALES[w] === 100) cur *= 100;
      else {
        total += cur * SCALES[w];
        cur = 0;
      }
    } else if (w === "and" && inNum) {
      continue;
    } else flush();
  }
  flush();
  return out;
}

const DAYWORDS = ["mon", "monday", "tue", "tues", "tuesday", "wed", "wednesday", "thu", "thur", "thurs", "thursday", "fri", "friday", "sat", "saturday", "sun", "sunday", "today", "tomorrow", "morning", "afternoon", "evening", "week", "jan", "january"];
const AVAILABILITY = /\b(free|busy|available|unavailable|booked|blocked|can'?t|cannot|won'?t|tied up|away|travel(?:ling|ing)?|on leave|appointment|clash(?:es)?|conflict)\b/;

/** Check an outgoing message against the owner's secrets. Runs on every message before it leaves. */
export function check(c: Constraints, text: string): Verdict {
  const reasons: string[] = [];
  const lower = text.toLowerCase();
  for (const w of c.secretWords) {
    const re = new RegExp(`\\b${w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
    if (w.trim() && re.test(lower)) reasons.push(`secret word "${w}"`);
  }
  const words = lower.split(/[^a-z]+/);
  const mentionsWhen = DAYWORDS.some((d) => words.includes(d)) || /\b\d{1,2}(:\d{2})?\s*(am|pm)\b|\b\d{1,2}:\d{2}\b/.test(lower);
  if (mentionsWhen && AVAILABILITY.test(lower)) reasons.push("talks about when the owner is free or busy");
  for (const b of c.busy) {
    for (const w of b.what.toLowerCase().split(/[^a-z]+/).filter((x) => x.length >= 5)) {
      if (words.includes(w)) reasons.push(`word from a private calendar entry ("${w}")`);
    }
  }
  return { ok: reasons.length === 0, reasons: [...new Set(reasons)] };
}
