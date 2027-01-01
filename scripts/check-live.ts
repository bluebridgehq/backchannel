/**
 * Checks the live Sprites from outside, the way a visitor or judge would reach them.
 *   npm run check:live            pages, board copies, demo runs, proof numbers, Box (no model calls)
 *   npm run check:live -- --deep  also one "read my rules" model call, one "Ask why" and "Hear it"
 * Owner checks read deploy/.owner-keys if it is there. Nothing private is printed.
 * CHECK_SITES="ada=https://...,bola=https://...,chidi=https://..." points it at another group.
 */
import { existsSync, readFileSync } from "node:fs";

const deep = process.argv.includes("--deep");
const sites: Record<string, string> = Object.fromEntries(
  (process.env.CHECK_SITES ?? "ada=https://ada-catpp.sprites.app,bola=https://bola-catpp.sprites.app,chidi=https://chidi-catpp.sprites.app")
    .split(",")
    .map((x) => x.split("=") as [string, string]),
);
const people = Object.keys(sites);
const first = people[0];
const keys: Record<string, string> = existsSync("deploy/.owner-keys")
  ? Object.fromEntries(readFileSync("deploy/.owner-keys", "utf8").split("\n").filter(Boolean).map((l) => l.split("=") as [string, string]))
  : {};

let failed = 0, warned = 0;
const ok = (what: string, note = "") => console.log(`  ok    ${what}${note ? `: ${note}` : ""}`);
const bad = (what: string, note: string) => { failed++; console.log(`  FAIL  ${what}: ${note}`); };
const warn = (what: string, note: string) => { warned++; console.log(`  warn  ${what}: ${note}`); };
const get = (url: string, init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(45_000) });
async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await get(url, init);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}
async function step(what: string, fn: () => Promise<void>) {
  try { await fn(); } catch (e) { bad(what, (e as Error).message); }
}

type State = { session: string; kind: string; running: boolean; people: string[]; events: { kind: string; what?: string; everyone?: boolean; listing?: { title?: string } }[] };

console.log("Sprites");
for (const p of people) {
  await step(`${p} wakes and answers`, async () => {
    const t = Date.now();
    const h = await json<{ ok: boolean; name: string }>(`${sites[p]}/healthz`);
    if (!h.ok || h.name !== p) throw new Error(`answered as ${h.name}`);
    ok(`${p} wakes and answers`, `${((Date.now() - t) / 1000).toFixed(1)}s`);
  });
}

console.log("Pages");
for (const [path, must] of [["/", "og:image"], ["/window", "og:image"], ["/proof", "og:image"], ["/play", "og:image"], ["/static/og/card.jpg", ""], ["/static/og/seat.jpg", ""]] as const) {
  await step(`${first}${path}`, async () => {
    const r = await get(`${sites[first]}${path}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (must) {
      const html = await r.text();
      const img = html.match(/og:image" content="([^"]+)"/)?.[1] ?? "";
      if (!img.startsWith("https://")) throw new Error(`link preview image is "${img}", not a full https address`);
    }
    ok(`${first}${path}`);
  });
}

console.log("The shared board");
await step("every board shows the same latest decision", async () => {
  const all = await Promise.all(people.map((p) => json<State>(`${sites[p]}/window/state`)));
  const sessions = new Set(all.map((s) => s.session));
  if (sessions.size > 1) throw new Error(`boards disagree: ${all.map((s, i) => `${people[i]} ${s.session}`).join(", ")}`);
  const done = all[0].events.find((e) => e.kind === "confirmed");
  ok("every board shows the same latest decision", `${all[0].kind}, ${done?.everyone ? `agreed on ${done.listing?.title}` : all[0].running ? "running now" : "no agreement"}`);
  const stopped = all[0].events.filter((e) => e.kind === "status" && /stopped/i.test(String((e as { text?: string }).text)));
  if (stopped.length) warn("latest decision", "it has a status line saying it stopped");
});
await step("past decisions", async () => {
  const list = await json<unknown[]>(`${sites[first]}/window/list`);
  list.length ? ok("past decisions", `${list.length} on the board`) : warn("past decisions", "the board has none");
});
await step("demo runs", async () => {
  const d = await json<{ enabled: boolean; running: boolean; left: number; nextAt: number; kind: string; game: { open: boolean } }>(`${sites[first]}/window/demo`);
  if (!d.enabled) return warn("demo runs", "the demo button is off");
  const at = d.nextAt ? new Date(d.nextAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
  const note = `${d.left} left, next is the ${d.kind}${d.game.open ? ", a game with friends is open" : ""}${d.running ? ", one is running" : ""}`;
  d.left || !at ? ok("demo runs", note) : warn("demo runs", `${note}; the next opens ${at}, the replay covers the wait`);
});
await step("proof numbers", async () => {
  const d = await json<{ sameRecord?: { same: number; pairs: number }; leakTest?: { blocked: number; tried: number; honestBlocked: number } }>(`${sites[first]}/proof/data`);
  const s = d.sameRecord, l = d.leakTest;
  if (!s || s.same !== s.pairs) throw new Error(`same record ${s?.same} of ${s?.pairs}`);
  if (!l || l.honestBlocked) throw new Error("leak test missing or honest lines blocked");
  ok("proof numbers", `same record ${s.same} of ${s.pairs}, leaks blocked ${l.blocked.toLocaleString("en-GB")} of ${l.tried.toLocaleString("en-GB")}`);
});

console.log("Private pages and Box");
for (const p of people) {
  if (!keys[p]) { warn(`${p}'s private page`, "no owner key here, skipped"); continue; }
  await step(`${p}'s private page`, async () => {
    const st = await json<{ rules?: unknown }>(`${sites[p]}/owner/api/state`, { headers: { "x-owner-key": keys[p] } });
    if (!st) throw new Error("empty");
    const wrong = await get(`${sites[p]}/owner/api/state`, { headers: { "x-owner-key": "not-the-key" } });
    if (wrong.status !== 401) throw new Error(`a wrong key got HTTP ${wrong.status}`);
    ok(`${p}'s private page`, "opens with the key, refuses a wrong one");
  });
  await step(`${p}'s Box folder`, async () => {
    const r = await json<{ from: string; netPay?: number }>(`${sites[p]}/owner/api/payslip`, { method: "POST", headers: { "x-owner-key": keys[p], "content-type": "application/json" }, body: "{}" });
    if (!r.from.startsWith("Box:")) throw new Error(`read from ${r.from}`);
    ok(`${p}'s Box folder`, `payslip read (${r.netPay ? "numbers found" : "no numbers found"}), nothing printed`);
  });
}

if (deep) {
  console.log("Model, memory and voice (about 2 model calls)");
  if (keys[first]) {
    await step("the model reads rules written in words", async () => {
      const r = await json<{ constraints?: unknown; error?: string }>(`${sites[first]}/owner/api/say`, { method: "POST", headers: { "x-owner-key": keys[first], "content-type": "application/json" }, body: JSON.stringify({ text: "No basement flats please.", kind: "flat" }) });
      if (!r || r.error) throw new Error(r?.error ?? "no answer");
      ok("the model reads rules written in words");
    });
  }
  await step("Ask why", async () => {
    const r = await json<{ answer?: string; error?: string }>(`${sites[first]}/window/ask?q=${encodeURIComponent("Why was this one chosen?")}`);
    if (!r.answer) throw new Error(r.error ?? "no answer");
    ok("Ask why", `${r.answer.split(/\s+/).length} words back`);
  });
  await step("Hear it", async () => {
    const r = await get(`${sites[first]}/window/speak`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const n = (await r.arrayBuffer()).byteLength;
    if (n < 2000) throw new Error(`only ${n} bytes of audio`);
    ok("Hear it", `${Math.round(n / 1024)} KB of ${r.headers.get("content-type")}`);
  });
}

console.log(failed ? `\n${failed} failed, ${warned} to look at.` : `\nAll good${warned ? `, ${warned} to look at` : ""}.`);
process.exit(failed ? 1 : 0);
