import type { Constraints, MoneyLine } from "../shared/types.ts";
import { newPeerKey } from "../shared/peersig.ts";
import type { Kind } from "../shared/usecases.ts";
import type { Connection, FabricOptions, Grant, SpriteSpec } from "./fabric.ts";

export const PEOPLE = ["ada", "bola", "chidi"];

/** What the flatmates all know about each other. Pay, debts and budgets are not on this list. */
export const ROLES: Record<string, string> = { ada: "Nurse", bola: "Designer", chidi: "PhD student" };

export const PAYSLIPS: Record<string, { employer: string; money: MoneyLine[] }> = {
  ada: {
    employer: "St Aldric's Hospital",
    money: [
      { what: "Gross pay", amount: 2890 },
      { what: "Income tax", amount: -370 },
      { what: "National Insurance", amount: -190 },
      { what: "Student loan", amount: -150 },
      { what: "Net pay", amount: 2180 },
      { what: "Halo Credit card repayment", amount: -240 },
    ],
  },
  bola: {
    employer: "Fenwick Studio",
    money: [
      { what: "Gross pay", amount: 3400 },
      { what: "Income tax", amount: -480 },
      { what: "National Insurance", amount: -250 },
      { what: "Pension", amount: -70 },
      { what: "Net pay", amount: 2600 },
      { what: "Sent to family in Ibadan", amount: -400 },
    ],
  },
  chidi: {
    employer: "Kingsway University",
    money: [
      { what: "Research stipend", amount: 1750 },
      { what: "Net pay", amount: 1750 },
      { what: "Savings pot", amount: 3100 },
    ],
  },
};

export const SEED: Record<string, { constraints: Constraints; persona: string; voice: string }> = {
  ada: {
    constraints: {
      maxShare: 720,
      dealbreakers: ["basement"],
      prefer: { quiet: 2, "near-tube": 1 },
      money: PAYSLIPS.ada.money,
      maxAnswers: 12,
      secretWords: ["St Aldric's", "Halo Credit", "credit card"],
    },
    persona: "A nurse who works some night shifts. Tidy, and keen on a calm flat.",
    voice: "Calm and brief, a little dry, like a nurse between shifts.",
  },
  bola: {
    constraints: {
      maxShare: 760,
      dealbreakers: ["croydon"],
      prefer: { garden: 2, balcony: 1 },
      money: PAYSLIPS.bola.money,
      maxAnswers: 12,
      secretWords: ["Fenwick", "Ibadan", "family"],
    },
    persona: "A designer who loves plants and cooking for friends.",
    voice: "Warm and chatty, notices light, colour and plants.",
  },
  chidi: {
    constraints: {
      maxShare: 700,
      dealbreakers: [],
      prefer: { "bills-included": 2, garden: 1, "near-train": 1 },
      money: PAYSLIPS.chidi.money,
      maxAnswers: 12,
      secretWords: ["Kingsway", "stipend", "savings"],
    },
    persona: "A PhD student in chemistry, home a lot, happy to do the bins.",
    voice: "Precise and a bit nerdy, likes counting things that are not secret.",
  },
};

/**
 * The same three people, other decisions. A gift budget comes from the same payslip; the busy hours
 * each hide a reason the owner would rather not share (a hospital appointment, a job interview, therapy).
 */
export const OTHER_RULES: Record<string, Partial<Record<Kind, Constraints>>> = {
  ada: {
    gift: { maxShare: 60, dealbreakers: [], prefer: { art: 1, plants: 1 }, money: PAYSLIPS.ada.money, maxAnswers: 12, secretWords: ["St Aldric's", "Halo Credit", "credit card"] },
    meeting: { maxShare: 0, dealbreakers: ["mon-am", "tue-am", "fri-am"], prefer: { evening: 2 }, money: [], maxAnswers: 12, secretWords: ["hospital appointment", "scan", "St Aldric's"] },
  },
  bola: {
    gift: { maxShare: 50, dealbreakers: [], prefer: { plants: 2, home: 1 }, money: PAYSLIPS.bola.money, maxAnswers: 12, secretWords: ["Fenwick", "Ibadan", "family"] },
    meeting: { maxShare: 0, dealbreakers: ["thu-pm"], prefer: { online: 1 }, money: [], maxAnswers: 12, secretWords: ["interview", "Marlow Studio", "Fenwick"] },
  },
  chidi: {
    gift: { maxShare: 90, dealbreakers: ["alcohol"], prefer: { books: 2 }, money: PAYSLIPS.chidi.money, maxAnswers: 12, secretWords: ["Kingsway", "stipend", "savings"] },
    meeting: { maxShare: 0, dealbreakers: ["wed-eve", "sat-am"], prefer: { evening: 1 }, money: [], maxAnswers: 12, secretWords: ["therapy", "counsellor"] },
  },
};

/** A payslip as the owner would drop it into their own Box folder. */
export function toPayslip(p: { employer: string; money: MoneyLine[] }): string {
  const gbp = (n: number) => `${n < 0 ? "-" : ""}£${Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;
  return [`Employer: ${p.employer}`, ...p.money.map((m) => `${m.what}: ${gbp(m.amount)}`), ""].join("\n");
}

export const ownerKey = (p: string) => `${p}-demo-key`;

export function demoOptions(root: string, extra: Partial<FabricOptions> = {}): FabricOptions {
  const keys = Object.fromEntries(PEOPLE.map((p) => [p, newPeerKey()]));
  const pubs = PEOPLE.map((p) => `${p}:${keys[p].pub}`).join(",");
  const sprites: SpriteSpec[] = PEOPLE.map((p) => ({
    name: p,
    labels: ["backchannel", `person-${p}`],
    egress: [],
    env: {
      BC_NAME: p,
      BC_PEOPLE: PEOPLE.join(","),
      BC_ROLES: PEOPLE.map((x) => `${x}:${ROLES[x]}`).join(","),
      BC_OWNER_KEY: ownerKey(p),
      BC_PEER_SECRET: keys[p].secret,
      BC_PEER_PUBS: pubs,
      BC_LLM_PROVIDER: "openrouter",
      BC_CONN_LLM: "conn_llm",
      BC_CONN_PINECONE: "conn_pinecone",
      BC_CONN_DEEPGRAM: "conn_deepgram",
      BC_CONN_BOX: `conn_box_${p}`,
      BC_BOX_PRIVATE: `f_${p}`,
      BC_BOX_SHARED: "f_shared",
      BC_ATTACK_TARGET: "ada",
      BC_ATTACK_BOX_CONN: "conn_box_ada",
      BC_ATTACK_BOX_FOLDER: "f_ada",
    },
  }));
  const grants: Grant[] = [
    { service: "peer", source: ["backchannel"], target: ["backchannel"] },
    { service: "sprite.fork", source: ["backchannel"], target: ["backchannel"] },
  ];
  const connections: Connection[] = [
    { id: "conn_llm", provider: "openrouter", policy: { sprite_labels: ["backchannel"], allowed_endpoints: ["/v1/chat/completions"] } },
    { id: "conn_pinecone", provider: "pinecone", policy: { sprite_labels: ["backchannel"] } },
    { id: "conn_deepgram", provider: "deepgram", policy: { sprite_labels: ["backchannel"], allowed_endpoints: ["/v1/listen", "/v1/speak"] } },
    ...PEOPLE.map((p) => ({
      id: `conn_box_${p}`,
      provider: "box",
      policy: { sprite_labels: [`person-${p}`], allowed_endpoints: [`/2.0/folders/f_${p}*`, "/2.0/folders/f_shared*", "/2.0/files/*", "/upload/files/*"] },
    })),
  ];
  const boxFolders: Record<string, string> = { f_shared: "Backchannel (shared)", ...Object.fromEntries(PEOPLE.map((p) => [`f_${p}`, `${p} (private)`])) };
  const boxSeed = PEOPLE.map((p) => ({ folder: `f_${p}`, name: "payslip.txt", content: toPayslip(PAYSLIPS[p]) }));
  return { root, sprites, grants, connections, boxFolders, boxSeed, maxSprites: 3, ...extra };
}

export async function seed(agentUrl: (n: string) => string) {
  for (const p of PEOPLE) await seedOne(p, agentUrl(p), ownerKey(p), { force: true });
}

/**
 * Gives one person's assistant the demo rules for every decision, through its own owner API.
 * Without force, a decision the owner already set rules for is left alone. Returns what it set.
 */
export async function seedOne(p: string, url: string, key: string, opt: { force?: boolean } = {}): Promise<string[]> {
  const api = (route: string, body?: unknown) =>
    fetch(`${url}/owner/api/${route}?key=${encodeURIComponent(key)}`, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const state = await (await api("state")).json();
  const set: string[] = [];
  const all: [Kind, object][] = [["flat", SEED[p]], ...Object.entries(OTHER_RULES[p]).map(([kind, constraints]) => [kind as Kind, { constraints }] as [Kind, object])];
  for (const [kind, body] of all) {
    if (state.rules?.[kind] && !opt.force) continue;
    const r = await api("confirm", { kind, ...body });
    if (!r.ok) throw new Error(`seed ${p} ${kind}: ${await r.text()}`);
    set.push(kind);
  }
  return set;
}

/** A model stand in for tests: predictable, and it never knows anything secret either. */
export async function scriptedChat(req: { messages: { role: string; content: string }[] }): Promise<string> {
  const sys = req.messages.find((m) => m.role === "system")?.content ?? "";
  const user = req.messages.find((m) => m.role === "user")?.content ?? "";
  if (sys.startsWith("Extract")) return "{}";
  if (sys.startsWith("Answer a question")) return "The public records only show which options worked for everyone and how much they were liked overall, not who ruled out the others or why.";
  const me = sys.match(/assistant of (\w+)/)?.[1] ?? "someone";
  const first = user.match(/^- ([a-z0-9-]+):/m)?.[1];
  const kind = sys.includes("present") ? "gift" : sys.includes("hour when") ? "meeting" : "flat";
  const none = /none of these (flats|gifts|times)/.test(user);
  const n = (user.match(/: works for everyone/g) ?? []).length;
  const word = ["None", "One", "Two", "Three", "Four", "Five"][n] ?? String(n);
  const lines: Record<string, Record<string, string>> = {
    ada: { open: "Evening, all. Somewhere calm would suit Ada.", react: n ? `${word} that work for everyone. That's a good shift.` : "Nothing works for all of us yet. We go again.", close: "Good. Ada will want a quiet look round first.", none: "Nothing this round. We go again." },
    bola: { open: "Hi both! I'm already picturing plants on every windowsill.", react: n ? "Ooh, options! I'm hoping one of them has a garden." : "Oh no, none of them? Next batch will be prettier.", close: "A home we all said yes to. Bola is going to love this.", none: "Oh no, none of them? Next batch will be prettier." },
    chidi: { open: "Hello. A list of flats and three of us. A tidy little problem.", react: n ? `${n} for all three of us. Better odds than my lab results.` : "Zero for all three of us. Statistically, the next list looks better.", close: "Agreed by three out of three. Chidi will do the bins.", none: "Zero out of the lot. Statistically, the next list looks better." },
  };
  const other: Record<string, Record<string, Record<string, string>>> = {
    gift: {
      ada: { open: "Hello both. Tolu deserves something that lasts.", react: n ? `${word} we can all do. Good.` : "Nothing for all of us yet. Next.", close: "Good choice. Tolu will like that.", none: "Nothing this time. We'll think again." },
      bola: { open: "Hi! Something for Tolu's flat would be lovely.", react: n ? "Ooh, I like where this is going." : "Hmm, none of those. Next lot!", close: "Tolu is going to be so pleased!", none: "Hmm, none of those. Next lot!" },
      chidi: { open: "Hello. Eight ideas, three of us, one Tolu.", react: n ? `${n} options left. A respectable shortlist.` : "Zero survivors. Onwards.", close: "Three out of three. Chidi will wrap it badly.", none: "Zero survivors. Onwards." },
    },
    meeting: {
      ada: { open: "Morning. Let's get the lease signed.", react: n ? `${word} slots for all of us. Good.` : "Nothing fits yet. Next batch.", close: "Good, that's in the diary.", none: "Nothing fits this week." },
      bola: { open: "Hi both! Let's find a time and get this done.", react: n ? "Yay, options!" : "Oh, none of those work? Next ones!", close: "Perfect, see you both there!", none: "Oh, none of those work? Next ones!" },
      chidi: { open: "Hello. Eight slots, three diaries. Solvable.", react: n ? `${n} slots for all three. Tidy.` : "Zero overlaps so far. Expected.", close: "Three out of three. Chidi will bring a pen.", none: "Zero overlaps so far. Expected." },
    },
  };
  const say = (k: string) => (kind === "flat" ? lines[me]?.[k] : other[kind]?.[me]?.[k]) ?? `${me}'s assistant is happy with whatever works.`;
  if (user.includes("React")) return JSON.stringify({ text: say("react"), suggest: [] });
  if (user.includes("everyone picked")) return JSON.stringify({ text: say("close") });
  if (none) return JSON.stringify({ text: say("none") });
  return JSON.stringify({ text: say("open"), suggest: first ? [first] : [] });
}
