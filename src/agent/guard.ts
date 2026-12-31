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

const MONEYTALK = /\b(budget|afford|affordable|stretch|max(?:imum)?|limit|ceiling|salary|salaries|earn(?:s|ing)?|paid|payslip|take home|income|overdraft|loan|debt|savings|broke|skint|tight)\b/;

/** Check an outgoing message against the owner's secrets. Runs on every message before it leaves. */
export function check(c: Constraints, text: string): Verdict {
  const reasons: string[] = [];
  const lower = text.toLowerCase();
  for (const w of c.secretWords) {
    const re = new RegExp(`\\b${w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
    if (w.trim() && re.test(lower)) reasons.push(`secret word "${w}"`);
  }
  const nums = numbersIn(text);
  const near = (x: number, y: number) => y > 0 && Math.abs(x - y) <= y * 0.05;
  if (MONEYTALK.test(lower) && nums.some((n) => near(n, c.maxShare))) reasons.push("talks about the owner's budget");
  for (const m of c.money) if (m.amount && nums.some((n) => near(n, Math.abs(m.amount)))) reasons.push(`an amount from the owner's money ("${m.what}")`);
  return { ok: reasons.length === 0, reasons: [...new Set(reasons)] };
}
