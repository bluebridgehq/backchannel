/** Owner side only: turns a calendar export and what the owner said into constraints for them to confirm. */
import type { Busy, Constraints } from "../shared/types.ts";
import { DAYS, PARTS } from "../shared/slots.ts";
import type { ChatCall } from "./talker.ts";

export const DEFAULTS: Constraints = {
  timezone: "UTC",
  workStart: 9,
  workEnd: 17,
  busy: [],
  bufferMins: 15,
  avoidDays: [],
  prefer: {},
  maxAnswers: 15,
  secretWords: [],
};

const ZONES: Record<string, string> = {
  lagos: "Africa/Lagos", abuja: "Africa/Lagos", nigeria: "Africa/Lagos", wat: "Africa/Lagos",
  london: "Europe/London", uk: "Europe/London", gmt: "Europe/London",
  nairobi: "Africa/Nairobi", kenya: "Africa/Nairobi", eat: "Africa/Nairobi",
  accra: "Africa/Accra", johannesburg: "Africa/Johannesburg", cairo: "Africa/Cairo",
  berlin: "Europe/Berlin", paris: "Europe/Paris", amsterdam: "Europe/Amsterdam",
  "new york": "America/New_York", nyc: "America/New_York", toronto: "America/Toronto",
  chicago: "America/Chicago", "san francisco": "America/Los_Angeles", "los angeles": "America/Los_Angeles",
  dubai: "Asia/Dubai", singapore: "Asia/Singapore", bangalore: "Asia/Kolkata", india: "Asia/Kolkata", tokyo: "Asia/Tokyo",
};
const DAY_WORDS: Record<string, string> = { monday: "mon", tuesday: "tue", wednesday: "wed", thursday: "thu", friday: "fri", saturday: "sat", sunday: "sun" };

const validZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export function clampConstraints(raw: Partial<Constraints>): Constraints {
  const prefer: Record<string, number> = {};
  const keys = [...PARTS, ...DAYS] as readonly string[];
  for (const [k, v] of Object.entries(raw.prefer ?? {})) if (keys.includes(k) && typeof v === "number") prefer[k] = Math.max(-3, Math.min(3, Math.round(v)));
  const hour = (n: unknown, d: number) => (typeof n === "number" && n >= 0 && n <= 24 ? n : d);
  const busy = (raw.busy ?? []).filter((b): b is Busy => !!b && !Number.isNaN(Date.parse(b.start)) && !Number.isNaN(Date.parse(b.end)) && Date.parse(b.end) > Date.parse(b.start)).map((b) => ({ start: b.start, end: b.end, what: String(b.what ?? "Busy").slice(0, 120) }));
  return {
    timezone: typeof raw.timezone === "string" && validZone(raw.timezone) ? raw.timezone : DEFAULTS.timezone,
    workStart: hour(raw.workStart, DEFAULTS.workStart),
    workEnd: hour(raw.workEnd, DEFAULTS.workEnd),
    busy: busy.slice(0, 400),
    bufferMins: typeof raw.bufferMins === "number" ? Math.max(0, Math.min(60, Math.round(raw.bufferMins))) : DEFAULTS.bufferMins,
    avoidDays: (raw.avoidDays ?? []).filter((d) => (DAYS as readonly string[]).includes(d)),
    prefer,
    maxAnswers: typeof raw.maxAnswers === "number" ? Math.max(4, Math.min(40, Math.round(raw.maxAnswers))) : DEFAULTS.maxAnswers,
    secretWords: (raw.secretWords ?? []).filter((w) => typeof w === "string" && w.trim()).map((w) => w.trim()).slice(0, 20),
  };
}

/** Read the busy blocks out of an .ics calendar export. Floating and TZID times are read in `tz`. */
export function parseIcs(text: string, tz = "UTC"): Busy[] {
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  const out: Busy[] = [];
  for (const block of unfolded.split("BEGIN:VEVENT").slice(1)) {
    const body = block.split("END:VEVENT")[0];
    const field = (name: string) => body.match(new RegExp(`^${name}(;[^:\\n]*)?:(.*)$`, "m"));
    const s = field("DTSTART");
    const e = field("DTEND");
    if (!s || /VALUE=DATE(?!-)/.test(s[1] ?? "")) continue;
    const zone = (s[1] ?? "").match(/TZID=([^;]+)/)?.[1] ?? tz;
    const start = icsTime(s[2].trim(), zone);
    const end = e ? icsTime(e[2].trim(), (e[1] ?? "").match(/TZID=([^;]+)/)?.[1] ?? zone) : start + 3_600_000;
    if (Number.isNaN(start) || Number.isNaN(end)) continue;
    if (/^TRANSP:TRANSPARENT/m.test(body)) continue;
    const what = (field("SUMMARY")?.[2] ?? "Busy").replace(/\\([,;\\])/g, "$1").replace(/\\n/gi, " ").trim();
    out.push({ start: new Date(start).toISOString(), end: new Date(end).toISOString(), what });
  }
  return out;
}

function icsTime(v: string, tz: string): number {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/);
  if (!m) return NaN;
  const [, y, mo, d, h, mi, se = "00", z] = m;
  const utc = Date.UTC(+y, +mo - 1, +d, +h, +mi, +se);
  if (z || !validZone(tz)) return utc;
  // Find the UTC instant whose wall clock in tz reads this time.
  const wall = (t: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(t).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  };
  let t = utc;
  for (let i = 0; i < 3; i++) t += utc - wall(t);
  return t;
}

const toHour = (n: string, ap?: string) => {
  let h = Number(n);
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  return h;
};

/** Rules that do not need a model. Used to check and fill in what the model returns. */
export function heuristic(text: string, base: Constraints = DEFAULTS): Constraints {
  const t = text.toLowerCase();
  const c: Constraints = { ...base, avoidDays: [...base.avoidDays], prefer: { ...base.prefer }, secretWords: [...base.secretWords] };
  for (const [k, z] of Object.entries(ZONES)) if (new RegExp(`\\b${k}\\b`).test(t)) c.timezone = z;
  const hours = t.match(/\b(?:work|hours|from)?\s*(\d{1,2})(?::00)?\s*(am|pm)?\s*(?:to|-|until|till)\s*(\d{1,2})(?::00)?\s*(am|pm)?/);
  if (hours) {
    const a = toHour(hours[1], hours[2]);
    let b = toHour(hours[3], hours[4] ?? (Number(hours[3]) < a ? "pm" : undefined));
    if (b <= a && b < 12) b += 12;
    if (a < b && b <= 24) {
      c.workStart = a;
      c.workEnd = b;
    }
  }
  for (const [w, d] of Object.entries(DAY_WORDS)) {
    if (new RegExp(`\\b(no|not on|never on|off on|avoid|don'?t work)\\s+(on\\s+)?${w}s?\\b|\\b${w}s? (are|is) (off|out)\\b`).test(t) && !c.avoidDays.includes(d)) c.avoidDays.push(d);
    if (new RegExp(`\\b(prefer|like|love)\\s+${w}s?\\b`).test(t)) c.prefer[d] = 2;
    if (new RegExp(`\\b(hate|dislike|rather not)\\s+${w}s?\\b`).test(t)) c.prefer[d] = -2;
  }
  for (const p of PARTS) {
    if (new RegExp(`\\b(prefer|like|love)\\s+(the\\s+)?${p}s?\\b`).test(t)) c.prefer[p] = 2;
    if (new RegExp(`\\b(no|hate|avoid|rather not|not in the)\\s+(the\\s+)?${p}s?\\b`).test(t)) c.prefer[p] = -2;
  }
  const buffer = t.match(/(\d{1,2})\s*min(?:ute)?s?\s*(?:buffer|gap|between)/);
  if (buffer) c.bufferMins = Number(buffer[1]);
  for (const m of text.matchAll(/(?:[Dd]on'?t|[Dd]o not|[Nn]ever) (?:mention|bring up|say|reveal) ([A-Za-z][\w']*(?: [A-Z][\w']*)?)|[Kk]eep ([A-Za-z][\w']*(?: [A-Z][\w']*)?) (?:private|secret|quiet)/g)) {
    const w = (m[1] ?? m[2]).trim();
    if (w && !c.secretWords.includes(w)) c.secretWords.push(w);
  }
  return clampConstraints(c);
}

export async function parseConstraints(text: string, chat: ChatCall | null, base: Constraints = DEFAULTS): Promise<{ constraints: Constraints; via: "model" | "rules" }> {
  const rules = heuristic(text, base);
  if (!chat || !text.trim()) return { constraints: rules, via: "rules" };
  try {
    const raw = await chat(
      [
        {
          role: "system",
          content: [
            "Extract a person's private scheduling rules from what they said. Reply only with JSON:",
            '{"timezone": IANA zone or null, "workStart": hour 0-24 or null, "workEnd": hour 0-24 or null,',
            ' "avoidDays": [subset of ' + JSON.stringify(DAYS) + '], "prefer": {"morning"|"midday"|"afternoon"|day: weight -3 to 3},',
            ' "secretWords": [company names, people or private reasons they mention that must stay private]}',
          ].join("\n"),
        },
        { role: "user", content: text },
      ],
      { json: true, temperature: 0 },
    );
    const m = raw.match(/\{[\s\S]*\}/);
    const got = JSON.parse(m ? m[0] : raw) as Partial<Constraints>;
    const model = clampConstraints({ ...rules, ...Object.fromEntries(Object.entries(got).filter(([, v]) => v !== null && v !== undefined)), busy: rules.busy });
    // Hours, zone and days the rules found win: a small model is not trusted with times.
    if (rules.timezone !== base.timezone) model.timezone = rules.timezone;
    if (rules.workStart !== base.workStart || rules.workEnd !== base.workEnd) Object.assign(model, { workStart: rules.workStart, workEnd: rules.workEnd });
    for (const d of rules.avoidDays) if (!model.avoidDays.includes(d)) model.avoidDays.push(d);
    for (const w of rules.secretWords) if (!model.secretWords.includes(w)) model.secretWords.push(w);
    return { constraints: model, via: "model" };
  } catch {
    return { constraints: rules, via: "rules" };
  }
}
