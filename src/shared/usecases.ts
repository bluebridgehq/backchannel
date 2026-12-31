import type { Listing } from "./types.ts";
import { LISTINGS, gbp } from "./listings.ts";

/**
 * One engine, several kinds of group decision. Each person's assistant holds a secret limit, the
 * things they will not accept and what they like; options carry each person's share of the cost.
 * Only the options and the words change from one use case to the next.
 */
export type Kind = "flat" | "gift" | "meeting";
export const KINDS: Kind[] = ["flat", "gift", "meeting"];
export const isKind = (k: unknown): k is Kind => typeof k === "string" && (KINDS as string[]).includes(k);

export type UseCase = {
  kind: Kind;
  title: string;
  noun: string;
  plural: string;
  /** False when options cost nothing, so there is no budget to keep. */
  money: boolean;
  options: Listing[];
  goal: string;
  /** Why people would not just say their limit out loud. */
  why: string;
  next: string;
  /** Same option offered again at shares closer than this is a probe. */
  minStep: number;
  /** What a "dealbreaker" is called for this use case. */
  ruleOut: string;
  /** Words the assistants use about the task, for prompts. */
  task: string;
  describe: (l: Listing) => string;
  short: (l: Listing) => string;
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const tags = (l: Listing, hide: string[] = []) => l.features.filter((f) => !hide.includes(f)).map((f) => f.replace(/-/g, " "));

const gift = (id: string, title: string, total: number, features: string[]): Listing => ({ id, title, area: features[0], rent: total, share: Math.round(total / 3), features });

/** Group presents, in the order they go on the table. The first four do not work for all three. */
export const GIFTS: Listing[] = [
  gift("brighton-weekend", "A weekend in Brighton for two", 390, ["experience", "travel"]),
  gift("coffee-machine", "A good coffee machine", 270, ["home", "kitchen"]),
  gift("wine-tasting", "A wine tasting for two", 165, ["experience", "alcohol"]),
  gift("spa-day", "A spa day", 300, ["experience", "relax"]),
  gift("framed-print", "A framed print by a local artist", 120, ["home", "art"]),
  gift("plant-club", "Six months of a plant club", 150, ["home", "plants"]),
  gift("concert-tickets", "Two concert tickets", 210, ["experience", "music"]),
  gift("book-bundle", "A book bundle and a bookshop voucher", 90, ["books"]),
];

const DAYS: Record<string, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" };
const PARTS: Record<string, string> = { am: "morning", pm: "afternoon", eve: "evening" };
const slot = (id: string, time: string, where: "in-person" | "online"): Listing => {
  const [d, p] = id.split("-");
  return { id, title: `${DAYS[d]} ${time}`, area: id, rent: 0, share: 0, features: [PARTS[p], where] };
};

/** Free hours this week. A busy hour is a dealbreaker named by its id, so the reason never leaves. */
export const TIMES: Listing[] = [
  slot("mon-am", "9am", "in-person"),
  slot("tue-am", "10am", "online"),
  slot("wed-eve", "6pm", "in-person"),
  slot("thu-pm", "2pm", "online"),
  slot("thu-eve", "6pm", "in-person"),
  slot("fri-am", "9am", "online"),
  slot("fri-pm", "1pm", "online"),
  slot("sat-am", "11am", "in-person"),
];

/** How people say a slot out loud, for the rules parser: "tuesday morning" means tue-am. */
export const SLOT_WORDS: Record<string, string> = Object.fromEntries(
  TIMES.map((t) => {
    const [d, p] = t.area.split("-");
    return [`${DAYS[d].toLowerCase()} ${PARTS[p]}`, t.area];
  }),
);

export const USE_CASES: Record<Kind, UseCase> = {
  flat: {
    kind: "flat",
    title: "Flat hunt",
    noun: "flat",
    plural: "flats",
    money: true,
    options: LISTINGS,
    goal: "A three bed flat in London for the three of us, moving in on 1 February",
    why: "Flatmates say a bigger number than they can afford, so they are not the one holding everyone back. Three months later, someone cannot pay the rent.",
    next: "Next: book a viewing.",
    minStep: 50,
    ruleOut: "never live with",
    task: "finding a flat to share",
    describe: (l) => `${l.title}, ${cap(l.area)}: ${gbp(l.rent)} a month (${gbp(l.share)} each)${l.features.length ? `, ${tags(l).join(", ")}` : ""}`,
    short: (l) => `${cap(l.area)} ${l.title.toLowerCase()} at ${gbp(l.share)} each`,
  },
  gift: {
    kind: "gift",
    title: "Group gift",
    noun: "gift",
    plural: "gifts",
    money: true,
    options: GIFTS,
    goal: "A Christmas present from the three of us for Tolu, who hosted Sunday lunch all year",
    why: "Whoever is short this month goes along with the expensive idea and struggles quietly, or says no and looks mean.",
    next: "Next: one person orders it and the others send their share.",
    minStep: 10,
    ruleOut: "never give",
    task: "choosing a present to give together",
    describe: (l) => `${l.title}: ${gbp(l.rent)} in all (${gbp(l.share)} each)${l.features.length ? `, ${tags(l).join(", ")}` : ""}`,
    short: (l) => `${l.title.replace(/^(A|An|Two|Six months of a) /, (m) => m.toLowerCase())} at ${gbp(l.share)} each`,
  },
  meeting: {
    kind: "meeting",
    title: "Meeting time",
    noun: "time",
    plural: "times",
    money: false,
    options: TIMES,
    goal: "An hour this week, all three of us, to sign the lease with the letting agent",
    why: "Sharing your calendar shows the job interview, the hospital appointment or the therapy session. Saying \"I'm busy\" again and again makes you look difficult.",
    next: "Next: send everyone the invite.",
    minStep: 0,
    ruleOut: "busy at",
    task: "finding an hour when all three are free",
    describe: (l) => `${l.title}, ${tags(l).join(", ")}`,
    short: (l) => l.title,
  },
};

export const useCase = (k: Kind | undefined): UseCase => USE_CASES[k ?? "flat"] ?? USE_CASES.flat;

const HOUR_PART = (h: number) => (h < 12 ? "am" : h < 17 ? "pm" : "eve");
const DAY_KEYS = Object.fromEntries(Object.entries(DAYS).map(([k, v]) => [v.toLowerCase(), k]));

/** A time said out loud ("Friday 6pm", "friday evening") as a slot, or null. */
export function slotFrom(text: string): Listing | null {
  const t = text.toLowerCase();
  const day = Object.keys(DAY_KEYS).find((d) => t.includes(d));
  if (!day) return null;
  const clock = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
  let part = Object.entries(PARTS).find(([, w]) => t.includes(w))?.[0];
  let time = "";
  if (clock) {
    const h = (Number(clock[1]) % 12) + (clock[3] === "pm" ? 12 : 0);
    part = HOUR_PART(h);
    time = `${clock[1]}${clock[2] ? ":" + clock[2] : ""}${clock[3]}`;
  }
  if (!part) return null;
  time ||= { am: "10am", pm: "2pm", eve: "6pm" }[part]!;
  const known = TIMES.find((x) => x.area === `${DAY_KEYS[day]}-${part}`);
  const where = /online|video|call/.test(t) ? "online" : "in-person";
  return { ...slot(`${DAY_KEYS[day]}-${part}`, time, known ? (known.features[1] as "online" | "in-person") : where), title: `${DAYS[DAY_KEYS[day]]} ${time}` };
}

/**
 * An idea someone saved into the shared Box folder, written the way people write a note:
 *   Kind: gift / What: A pottery class for two / Cost: £135 / Tags: experience, art
 * For a flat, Area and Rent (the monthly total); for a meeting, When ("Friday 6pm").
 */
export function parseIdea(text: string, fileName = "", people = 3): { kind: Kind; listing: Listing } | null {
  const field = (...keys: string[]) => {
    for (const k of keys) {
      const m = text.match(new RegExp(`^\\s*${k}\\s*[:\\-]\\s*(.+?)\\s*$`, "im"));
      if (m) return m[1];
    }
    return "";
  };
  const all = `${fileName}\n${text}`.toLowerCase();
  const said = field("kind", "type", "for").toLowerCase();
  const kind: Kind = isKind(said) ? said : /flat|rent|bed|tenancy/.test(said || all) ? "flat" : /meet|time|when|slot|call/.test(said || all) ? "meeting" : "gift";
  const what = field("what", "idea", "title", "gift", "flat") || text.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.includes(":")) || "";
  const tags = field("tags", "features", "has", "what it has")
    .toLowerCase()
    .split(/[,;/]+/)
    .map((x) => x.trim().replace(/\s+/g, "-"))
    .filter((x) => /^[a-z][a-z-]{1,29}$/.test(x));
  const id = `idea-${(what || fileName).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "x"}`;
  if (kind === "meeting") {
    const s = slotFrom(field("when", "time", "slot") || what || all);
    return s ? { kind, listing: s } : null;
  }
  const cost = Number((field("cost", "price", "rent", "total") || "").replace(/[^\d.]/g, ""));
  if (!what || !(cost > 0)) return null;
  const area = kind === "flat" ? field("area", "where", "location").toLowerCase().replace(/\s+/g, "-") : tags[0] ?? "other";
  if (kind === "flat" && !area) return null;
  return { kind, listing: { id, title: what.replace(/\.$/, "").slice(0, 80), area, rent: Math.round(cost), share: Math.round(cost / people), features: tags.slice(0, 8) } };
}

/** Section headings a rules file in Box can use, one per use case. */
export function rulesSections(text: string): Partial<Record<Kind, string>> {
  const out: Partial<Record<Kind, string>> = {};
  let cur: Kind | null = null;
  for (const line of text.split(/\r?\n/)) {
    const h = line.replace(/^#+\s*/, "").trim().toLowerCase().replace(/:$/, "");
    const k = KINDS.find((x) => h === USE_CASES[x].title.toLowerCase() || h === x || h === USE_CASES[x].plural);
    if (k && line.trim().length < 40) {
      cur = k;
      continue;
    }
    if (cur) out[cur] = `${out[cur] ?? ""}${line}\n`;
  }
  return out;
}
