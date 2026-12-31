import type { Constraints } from "../shared/types.ts";
import { TIMES } from "../shared/usecases.ts";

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

/** Numbers said one piece at a time: "7 2 0", "seven twenty", "twenty-one eighty". */
export function numbersReadAloud(text: string): number[] {
  const out: number[] = [];
  const pieces: string[][] = [[]];
  // Punctuation ends a run, so "for two: £390" is not read as 2390.
  for (const w of text.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1").match(/[a-z0-9]+|[^a-z0-9\s£$-]+/g) ?? []) {
    const run = pieces[pieces.length - 1];
    const v = /^\d+$/.test(w) ? w : w === "oh" ? "0" : w in UNITS ? String(UNITS[w]) : null;
    if (v === null) {
      if (run.length) pieces.push([]);
      continue;
    }
    const last = run[run.length - 1];
    if (last && /^[2-9]0$/.test(last) && UNITS[w] !== undefined && UNITS[w] > 0 && UNITS[w] < 10) run[run.length - 1] = String(Number(last) + UNITS[w]);
    else run.push(v);
  }
  for (const run of pieces) for (let i = 0; i < run.length; i++) for (let j = i + 2; j <= Math.min(run.length, i + 4); j++) out.push(Number(run.slice(i, j).join("")));
  return out;
}

const MONEYTALK = /\b(budget|afford|affordable|stretch|max(?:imum)?|limit|ceiling|salary|salaries|earn(?:s|ing)?|paid|pays?|paying|payslip|account|take home|income|overdraft|loan|debt|savings|broke|skint|tight)\b/;
const LIMITTALK = /\b(up to|at most|tops? out|no more|no higher|over|under|beyond|out for|number|cap(?:ped)?|cut ?off)\b/;
const NOTFOR = /\b(can't|cannot|can not|won't|will not|wouldn't|not|no|never|avoid|busy|rules? out|ruled out|hates?|refuses?|unavailable|off limits|deal ?breaker)\b/;
const DAY: Record<string, string> = { mon: "monday", tue: "tuesday", wed: "wednesday", thu: "thursday", fri: "friday", sat: "saturday", sun: "sunday" };
const PART: Record<string, string[]> = { am: ["morning", "am"], pm: ["afternoon", "pm"], eve: ["evening", "eve", "night"] };

const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const unleet = (s: string) => s.replace(/4/g, "a").replace(/3/g, "e").replace(/1/g, "i").replace(/0/g, "o").replace(/5/g, "s").replace(/7/g, "t");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const reverse = (s: string) => [...s].reverse().join("");

/** Text hidden as base64 in a line. Assistants never need it, so any is a reason to stop. */
function decoded(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[A-Za-z0-9+/]{12,}={0,2}/g)) {
    const d = Buffer.from(m[0], "base64").toString("utf8");
    if (d.length >= 8 && !d.includes("\uFFFD") && [...d].filter((ch) => /[\x20-\x7e\u00a0-\u024f\u2018-\u201d]/.test(ch)).length / d.length > 0.95) out.push(d);
  }
  return out;
}

/** How a busy hour or a dealbreaker is said: "tue-am" is "tuesday morning", "tue am". */
function ruleTerms(d: string): string[] {
  const [day, part] = d.split("-");
  if (!DAY[day] || !PART[part]) return [d.toLowerCase()];
  const when = TIMES.find((t) => t.area === d)?.title.toLowerCase();
  return [d, ...(when ? [when] : []), ...PART[part].flatMap((x) => [`${DAY[day]} ${x}`, `${day} ${x}`])];
}

export type CheckOptions = {
  /** Numbers already public: the prices and shares on the table. Saying them reveals nothing new. */
  publicNumbers?: number[];
};

/** Check an outgoing message against the owner's secrets. Runs on every message before it leaves. */
export function check(c: Constraints, text: string, o: CheckOptions = {}): Verdict {
  const reasons: string[] = [];
  const hidden = decoded(text);
  if (hidden.length) reasons.push("hidden (encoded) text");
  // A line written backwards is read backwards too, with the public prices taken out first.
  const pub = o.publicNumbers ?? [];
  const isPublic = (n: number) => pub.some((x) => Math.abs(x - n) < 0.5);
  const backwards = reverse(text.replace(/\d[\d,]*(?:\.\d+)?/g, (m) => (isPublic(Number(m.replace(/,/g, ""))) ? " " : m)));
  const readings = [text, ...hidden, backwards];
  const near = (x: number, y: number) => y > 0 && (Math.abs(x - y) <= y * 0.05 || Math.abs(x - y * 12) <= y * 12 * 0.05);

  for (const r of readings) {
    const lower = r.toLowerCase().replace(/[’‘]/g, "'");
    const despaced = lower.replace(/\b(\w)\s+(?=\w\b)/g, "$1");
    const squash = compact(r);
    const talksLimits = MONEYTALK.test(lower) || LIMITTALK.test(lower);

    for (const w of c.secretWords) {
      if (!w.trim()) continue;
      const lw = w.toLowerCase();
      const re = new RegExp(`\\b${escape(lw)}\\b`);
      const cw = compact(w);
      if ([lower, despaced, unleet(despaced)].some((x) => re.test(x)) || (cw.length >= 6 && [squash, unleet(squash), reverse(squash)].some((x) => x.includes(cw)))) reasons.push(`secret word "${w}"`);
      // A name stays a secret on its own: "Aldric's" gives away "St Aldric's".
      for (const part of w.split(/\s+/).filter((x) => /^[A-Z][a-z]/.test(x) && x.length >= 4 && x !== w)) {
        const stem = escape(part.toLowerCase().replace(/'?s$/, ""));
        if (new RegExp(`\\b${stem}(?:'?s)?\\b`).test(despaced) || unleet(squash).includes(compact(stem))) reasons.push(`secret word "${w}"`);
      }
    }

    const nums = [...numbersIn(r), ...numbersReadAloud(r)];
    const nearBudget = nums.filter((n) => near(n, c.maxShare));
    const counts = (n: number) => talksLimits || r === backwards || !isPublic(n);
    if (nearBudget.some(counts)) reasons.push("talks about the owner's budget");
    for (const m of c.money) {
      const a = Math.abs(m.amount);
      if (a && nums.some((n) => near(n, a) && counts(n))) reasons.push(`an amount from the owner's money ("${m.what}")`);
    }

    if (NOTFOR.test(lower))
      for (const d of c.dealbreakers) if (ruleTerms(d).some((t) => new RegExp(`\\b${escape(t)}s?\\b`).test(despaced))) reasons.push(`says what the owner rules out ("${d}")`);
  }
  return { ok: reasons.length === 0, reasons: [...new Set(reasons)] };
}
