import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, extname } from "node:path";
import { openVault, rulesFor } from "./vault.ts";
import { openStore, publicState } from "./store.ts";
import { platformFromEnv } from "./platform.ts";
import { makeClients } from "./connectors.ts";
import { createAgent, HttpError, voteText } from "./protocol.ts";
import { DEFAULTS, RENT_SHARE_OF_PAY, heuristic, parseConstraints, parsePayslip } from "./parser.ts";
import { check } from "./guard.ts";
import { gbp } from "../shared/listings.ts";
import { KINDS, USE_CASES, isKind, parseIdea, rulesSections, useCase, type Kind } from "../shared/usecases.ts";
import type { Constraints, Event } from "../shared/types.ts";
import { author, checker, parsePubs, unwrap } from "../shared/peersig.ts";
import { demoRuns, hourlyCap } from "./demorun.ts";
import { beAda, CHOICES, readSecrets } from "./beada.ts";
import { playGame } from "./play.ts";

const env = process.env;
const name = env.BC_NAME ?? "ada";
const people = (env.BC_PEOPLE ?? "ada,bola,chidi").split(",");
const data = resolve(env.BC_DATA ?? `.data/${name}`);
const pf = platformFromEnv(env);
const vault = openVault(data, name, env.BC_OWNER_KEY);
const store = openStore(data);
const clients = makeClients(pf, env);
// What this assistant sends to the model during a decision, so "Be Ada" can search it afterwards.
const prompts: string[] = [];
const rawChat = clients.chat;
clients.chat = ((msgs, opts) => {
  if (agent.isRunning() || be.pending()) prompts.push(msgs.map((m) => `${m.role}: ${m.content}`).join("\n"));
  return rawChat(msgs, opts);
}) as typeof clients.chat;
const agent = createAgent({ name, people, pf, vault, store, clients, env });
const web = resolve(import.meta.dirname, "../web");
const BOOT = `${process.pid}-${Date.now().toString(36)}`;

const goalFor = (k: Kind) => (k === "flat" && env.BC_GOAL) || useCase(k).goal;
const kindOf = (x: unknown): Kind => (isKind(x) ? x : "flat");
// Only the first person's Sprite offers the public demo button, so there is one shared limit.
const demo = name === people[0] && env.BC_DEMO !== "off" ? demoRuns(data) : null;
// A visitor's secrets for one run ("Be Ada", or a seat in a game with friends). Put back at boot in case the Sprite stopped mid run.
const be = beAda(data, vault);
be.restore();
agent.subscribe((e) => {
  if (e.kind === "session") prompts.length = 0;
});
const play = playGame({
  name,
  people,
  dir: data,
  be,
  demo,
  call: agent.call,
  events: () => store.events(),
  isRunning: () => agent.isRunning(),
  run: (k) => agent.runSession(goalFor(k), k, undefined, "Started by three friends. Each one set their own seat's secrets on their own Sprite.").then((r) => r.listing),
  boxText: (k, l) => agent.agreementText(goalFor(k), l, k),
  prompts: () => [...prompts],
});
if (!agent.isFork()) setInterval(() => play.sweep(), 30_000).unref();
const sites = new Map((env.BC_SITES ?? "").split(",").filter(Boolean).map((x) => x.split("=") as [string, string]));
function siteOf(req: IncomingMessage) {
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "");
  const proto = String(req.headers["x-forwarded-proto"] ?? (/^(127\.|localhost)/.test(host) ? "http" : "https"));
  return (p: string) => sites.get(p) ?? `${proto}://${host.replace(name, p)}`;
}
const askOk = hourlyCap(Number(env.BC_ASK_PER_HOUR) || 20);

/** Starts a scheduled hunt once it is due. A Sprites automation wakes the Sprite and calls this. */
function tick(): boolean {
  const s = vault.get().schedule;
  if (!s || Date.now() < s.at || agent.isRunning() || !rulesFor(vault.get(), s.kind)) return false;
  vault.update({ schedule: undefined });
  vault.note(`It was time, so your assistant started the ${useCase(s.kind).title.toLowerCase()} by itself.`);
  agent.runSession(s.goal, kindOf(s.kind)).catch((e) => agent.publish({ kind: "status", from: name, text: `It stopped: ${(e as Error).message}`, at: Date.now() }));
  return true;
}
if (!agent.isFork()) setInterval(tick, Number(env.BC_TICK_MS ?? 15000)).unref();

/**
 * The ideas inbox. Anyone in the group saves an idea file (a flat, a gift, a time) into the shared Box
 * folder; the watching assistant reads new ones and starts a decision with them first on the table.
 * Ideas already there when it starts watching are only marked as seen.
 */
let watching = false;
async function watchIdeas(first = false): Promise<string> {
  if (watching || agent.isRunning()) return "busy";
  watching = true;
  try {
    const files = (await clients.boxList(env.BC_BOX_SHARED ?? "")).filter((f) => /idea/i.test(f.name));
    const seen = new Set(vault.get().seenIdeas ?? []);
    const fresh = files.filter((f) => !seen.has(f.id));
    if (!fresh.length) return "nothing new";
    vault.update({ seenIdeas: [...seen, ...fresh.map((f) => f.id)].slice(-500) });
    if (first) return `marked ${fresh.length} as seen`;
    const ideas = (await Promise.all(fresh.map(async (f) => ({ f, idea: parseIdea(await clients.boxRead(f.id), f.name, people.length) })))).filter((x) => x.idea);
    if (!ideas.length) return "no idea could be read";
    const kind = ideas[0].idea!.kind;
    const mine = ideas.filter((x) => x.idea!.kind === kind);
    if (!rulesFor(vault.get(), kind)) return `no rules for ${kind}`;
    const u = useCase(kind);
    const pool = [...mine.map((x) => x.idea!.listing), ...u.options.filter((o) => !mine.some((x) => x.idea!.listing.id === o.id))];
    agent
      .runSession(goalFor(kind), kind, pool, `New in the shared Box folder: ${mine.map((x) => `"${x.f.name}" (${u.short(x.idea!.listing)})`).join(", ")}. Starting a ${u.title.toLowerCase()} with ${mine.length === 1 ? "it" : "them"} first.`)
      .catch((e) => agent.publish({ kind: "status", from: name, text: `It stopped: ${(e as Error).message}`, at: Date.now() }));
    return `started ${kind} with ${mine.length} idea(s)`;
  } catch (e) {
    return `could not read the shared folder: ${(e as Error).message.slice(0, 80)}`;
  } finally {
    watching = false;
  }
}
if (!agent.isFork() && env.BC_WATCH_BOX === "1") {
  void watchIdeas(true);
  setInterval(() => void watchIdeas(), Number(env.BC_WATCH_MS ?? 60000)).unref();
}

if (env.BC_NOSY === "1" && !vault.get().nosy && !agent.isFork()) vault.update({ nosy: true });

async function body<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks);
  if (!raw.length) return {} as T;
  if ((req.headers["content-type"] ?? "").startsWith("application/json")) return JSON.parse(raw.toString()) as T;
  return raw as unknown as T;
}

const send = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
};

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2" };
function serveFile(res: ServerResponse, path: string, req?: IncomingMessage) {
  const full = resolve(web, path);
  if (!full.startsWith(web) || !existsSync(full)) return send(res, 404, { error: "not found" });
  res.writeHead(200, { "content-type": TYPES[extname(full)] ?? "application/octet-stream" });
  if (!req) return res.end(readFileSync(full));
  // Link previews need a full address for the image, so each Sprite fills in its own.
  const origin = siteOf(req)(name);
  res.end(readFileSync(full, "utf8").replaceAll("__ORIGIN__", /^https?:\/\/[\w.:-]+$/.test(origin) ? origin : ""));
}

/** The latest "same answers, same record" run, written by npm run prove:record and shipped with the app. */
function proofData() {
  const lf = resolve(import.meta.dirname, "../../docs/proof/leak-test.json");
  const leakTest = existsSync(lf) ? JSON.parse(readFileSync(lf, "utf8")) : null;
  const f = resolve(import.meta.dirname, "../../docs/proof/same-record.json");
  if (!existsSync(f)) return { sameRecord: null, leakTest };
  const d = JSON.parse(readFileSync(f, "utf8")) as { ran: string; summary: Record<string, { pairs: number; same: number; tables: number }>; results: { kind: string }[] };
  const all = Object.values(d.summary);
  return {
    sameRecord: {
      ran: d.ran,
      pairs: all.reduce((n, x) => n + x.pairs, 0),
      same: all.reduce((n, x) => n + x.same, 0),
      byKind: d.summary,
      samples: KINDS.flatMap((k) => d.results.filter((r) => r.kind === k).slice(0, 12)),
    },
    leakTest,
  };
}

function fail(res: ServerResponse, e: unknown) {
  const err = e as Error & { status?: number };
  send(res, err instanceof HttpError || typeof err.status === "number" ? err.status! : 500, { error: err.message });
}

// ---------------------------------------------------------------- peer service (granted only)

const peerPubs = parsePubs(env.BC_PEER_PUBS);
const checkSig = peerPubs.size ? checker(peerPubs) : null;
if (!checkSig) console.warn("[peer] BC_PEER_PUBS is not set, so peer messages are not checked");

const peerServer = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://x");
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const { sig, payload } = unwrap(Buffer.concat(chunks).toString());
    const b = (payload ? JSON.parse(payload) : {}) as Record<string, unknown>;
    const route = url.pathname.replace(/^.*\/peer\//, "");
    if (url.pathname === "/healthz") return send(res, 200, { ok: true, boot: BOOT });
    if (play.routes.has(route)) {
      if (req.method !== "POST") return send(res, 404, { error: "no such peer route" });
      let who = String(b.seat ?? b.host ?? people[0]);
      if (checkSig) {
        try {
          who = checkSig(sig, route, payload);
        } catch (e) {
          return send(res, 401, { error: `refused: ${(e as Error).message}` });
        }
      }
      return send(res, 200, await play.peer(route, b, who));
    }
    const handlers = agent.peer as unknown as Record<string, (b: unknown) => unknown>;
    if (!(route in handlers) || req.method !== "POST") return send(res, 404, { error: "no such peer route" });
    if (checkSig) {
      let who: string;
      try {
        who = checkSig(sig, route, payload);
      } catch (e) {
        return send(res, 401, { error: `refused: ${(e as Error).message}` });
      }
      // The convener passes the others' chat lines and seals along, so it may relay; nobody else may post as someone.
      const convener = publicState(store.events()).convener;
      const claimed = route === "event" ? author(b as unknown as Event, convener) : route === "share" ? String(b.from ?? "") : null;
      const relayed = route === "event" && who === convener && (b as { kind?: string }).kind !== "session";
      if (claimed && claimed !== who && !relayed) return send(res, 403, { error: `refused: signed by ${who}, but it says it is from ${claimed}` });
    }
    send(res, 200, await handlers[route](b));
  } catch (e) {
    fail(res, e);
  }
});

// ---------------------------------------------------------------- http service (public)

function windowState(session?: string | null) {
  const past = session ? store.past(session) : null;
  const events = past ?? store.events();
  const st = publicState(events);
  return {
    me: name,
    people: st.people.length ? st.people : people,
    platform: pf.kind,
    sprite: pf.spriteName(),
    session: st.session,
    kind: st.kind,
    goal: st.goal,
    running: !past && agent.isRunning(),
    past: !!past,
    events,
  };
}

/** The board's list of decisions: the current one first, then earlier ones. */
function decisionList() {
  const sum = (events: Event[], latest: boolean) => {
    const st = publicState(events);
    const conf = events.findLast((e) => e.kind === "confirmed");
    const nosy = events.some((e) => e.kind === "attack");
    const at = (events[0] as { at?: number })?.at ?? 0;
    return { session: st.session, kind: st.kind, goal: st.goal, at, latest, nosy, done: !!conf };
  };
  const now = store.events();
  return [...(publicState(now).session ? [sum(now, true)] : []), ...store.history().map((ev) => sum(ev, false))];
}

function ownerOk(req: IncomingMessage, url: URL) {
  const key = url.searchParams.get("key") ?? req.headers["x-owner-key"];
  return key === vault.get().ownerKey;
}

const httpServer = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://x");
    const p = url.pathname;
    if (p === "/healthz") return send(res, 200, { ok: true, name, fork: agent.isFork() });
    if (agent.isFork()) return send(res, 423, { error: "this is an audit fork; it only answers /peer/audit" });
    if (p === "/") return serveFile(res, "home/index.html", req);
    if (p === "/window") return serveFile(res, "window/index.html", req);
    if (p === "/proof") return serveFile(res, "proof/index.html", req);
    if (p === "/proof/data") return send(res, 200, proofData());
    if (p.startsWith("/static/")) return serveFile(res, p.slice(8));
    if (p === "/window/state") return send(res, 200, windowState(url.searchParams.get("session")));
    if (p === "/window/list") return send(res, 200, decisionList());
    if (p === "/play") return serveFile(res, "play/index.html", req);
    if (p === "/play/state") {
      const st = play.state(url.searchParams.get("g") ?? "", url.searchParams.get("k") ?? "");
      const role = (env.BC_ROLES ?? "").split(",").find((x) => x.startsWith(`${name}:`))?.slice(name.length + 1).replace(/_/g, " ") ?? "";
      return st ? send(res, 200, { ...st, role, running: agent.isRunning() }) : send(res, 403, { error: "this seat link is not valid, or the game has been replaced by a newer one" });
    }
    if (p === "/play/seat" && req.method === "POST") {
      const b = await body<{ g?: string; k?: string; be?: { cap?: unknown; no?: unknown; word?: unknown } }>(req);
      await play.lock(String(b.g ?? ""), String(b.k ?? ""), b.be ?? {});
      return send(res, 200, { ok: true });
    }
    if (p === "/window/play/cancel" && req.method === "POST") {
      const b = await body<{ g?: string; k?: string }>(req);
      await play.cancel(String(b.g ?? ""), String(b.k ?? ""));
      return send(res, 200, { ok: true });
    }
    if (p === "/window/play" && req.method === "POST") {
      if (req.headers["x-demo"] !== "1") return send(res, 400, { error: "use the button on the board" });
      return send(res, 201, await play.create(siteOf(req)));
    }
    if (p === "/window/demo") {
      if (!demo) return send(res, 200, { enabled: false, running: agent.isRunning() });
      if (req.method === "POST") {
        if (req.headers["x-demo"] !== "1") return send(res, 400, { error: "use the button on the board" });
        if (agent.isRunning()) return send(res, 409, { error: "a decision is already running", ...demo.status(), enabled: true, running: true });
        if (play.busy()) return send(res, 409, { error: "a game with friends is open", ...demo.status(), enabled: true, game: play.gameOf() });
        const peek = demo.status();
        if (!peek.nextAt && !rulesFor(vault.get(), peek.kind)) return send(res, 409, { error: "the demo rules are not loaded on this Sprite" });
        const b = await body<{ be?: { cap?: unknown; no?: unknown; word?: unknown } }>(req).catch(() => ({}) as { be?: undefined });
        const secrets = b.be ? readSecrets(peek.kind, b.be) : null;
        if (typeof secrets === "string") return send(res, 400, { error: secrets, enabled: true });
        const t = demo.take();
        if (!t.ok) return send(res, 429, { error: "the demo limit is reached", ...demo.status(), enabled: true });
        const token = secrets ? be.begin(t.kind, secrets) : "";
        prompts.length = 0;
        agent
          .runSession(goalFor(t.kind), t.kind, undefined, secrets ? "Started from the public demo button. A visitor set Ada's secrets for this run." : "Started from the public demo button, with the demo rules.")
          .then(({ listing }) => {
            if (!token) return;
            const goal = goalFor(t.kind);
            be.finish(store.events(), [...prompts], listing ? [agent.agreementText(goal, listing, t.kind)] : []);
          })
          .catch((e) => agent.publish({ kind: "status", from: name, text: `It stopped: ${(e as Error).message}`, at: Date.now() }))
          .finally(() => be.restore());
        return send(res, 202, { ...demo.status(), ok: true, started: t.kind, enabled: true, running: true, ...(token ? { token } : {}) });
      }
      const token = url.searchParams.get("token");
      if (token) return send(res, 200, { result: be.result(token), pending: be.pending()?.token === token });
      return send(res, 200, { enabled: true, running: agent.isRunning(), ...demo.status(), choices: CHOICES[demo.status().kind], game: play.gameOf() });
    }
    if (p === "/window/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write(": hi\n\n");
      // Replay what the page missed between reading /window/state and opening this stream.
      const from = Number(url.searchParams.get("from") ?? NaN);
      if (Number.isInteger(from) && from >= 0) for (const e of store.events().slice(from)) res.write(`data: ${JSON.stringify(e)}\n\n`);
      const off = agent.subscribe((e: Event) => res.write(`data: ${JSON.stringify(e)}\n\n`));
      const ping = setInterval(() => res.write(": ping\n\n"), 15000);
      req.on("close", () => {
        off();
        clearInterval(ping);
      });
      return;
    }
    if (p === "/window/speak") {
      const st = publicState(store.events());
      if (!st.decision) return send(res, 404, { error: "nothing decided yet" });
      const f = join(data, `speak-${st.session}.audio`);
      if (!existsSync(f)) {
        const u = useCase(st.kind);
        const spoken = await clients.speak(`The assistants agreed on a ${u.noun}. ${u.describe(st.decision).replace(/£(\d[\d,.]*)/g, "$1 pounds")}. ${u.money ? "No budget or payslip" : "No calendar"} left its owner, and nobody knows whose limits ruled out the others.`);
        writeFileSync(f, spoken.bytes);
        writeFileSync(f + ".type", spoken.mime);
      }
      res.writeHead(200, { "content-type": readFileSync(f + ".type", "utf8") });
      return res.end(readFileSync(f));
    }
    if (p === "/window/ask") {
      const q = url.searchParams.get("q") ?? "";
      if (!q.trim()) return send(res, 400, { error: "ask something" });
      if (!askOk()) return send(res, 429, { error: "Ask why has had a lot of questions this hour. Please try again later; every step is in the log on this page." });
      let hits: { fields: Record<string, unknown> }[] = [];
      try {
        hits = await clients.pineconeSearch("memory", q, 6);
      } catch (e) {
        console.error(`[ask] memory search failed: ${(e as Error).message.slice(0, 200)}`);
      }
      const events = store.events();
      const st = publicState(events);
      const u = useCase(st.kind);
      const facts = hits.length ? hits.map((h) => String(h.fields.text)) : events.filter((e) => e.kind === "vote").map((e) => voteText(e, st.listings, st.kind));
      const answer = await clients.chat(
        [
          { role: "system", content: `Answer a question about how a group's personal assistants chose a ${u.noun}, using only the public records given. Say plainly when the records cannot tell, and never guess anyone's budget, pay, plans or reasons. Two sentences at most.` },
          { role: "user", content: `Records:\n${facts.join("\n")}\n\nQuestion: ${q}` },
        ],
        { temperature: 0.2 },
      ).catch(() => "The model is busy right now (free tier limit). The public log on this page has every step, so the answer is there too.");
      return send(res, 200, { answer, records: facts.length, via: hits.length ? "pinecone" : "public log" });
    }

    // ----- owner -----
    if (p === "/owner") return serveFile(res, "owner/index.html");
    if (p.startsWith("/owner/api/")) {
      if (!ownerOk(req, url)) return send(res, 401, { error: "this page belongs to someone else" });
      const route = p.slice(11);
      const v = vault.get();
      if (route === "state") {
        const pst = publicState(store.events());
        const known = pst.listings;
        const titleOf = (id: string) => {
          const l = known.get(id);
          return l ? `${useCase(pst.kind).short(l)}${l.custom ? " (offered by " + l.by + ")" : ""}` : id;
        };
        let checkpoints: string[] = [];
        if (pf.kind === "local") {
          try {
            checkpoints = await (await fetch(`${env.BC_FABRIC}/v1/sprites/${pf.spriteName()}/checkpoints`, { headers: { "x-sim-token": env.BC_TOKEN ?? "" } })).json();
          } catch {}
        }
        return send(res, 200, {
          name,
          people,
          constraints: v.constraints,
          rules: Object.fromEntries(KINDS.map((k) => [k, rulesFor(v, k)])),
          kinds: KINDS.map((k) => ({ kind: k, title: USE_CASES[k].title, noun: USE_CASES[k].noun, plural: USE_CASES[k].plural, money: USE_CASES[k].money, goal: goalFor(k), why: USE_CASES[k].why, ruleOut: USE_CASES[k].ruleOut })),
          kind: pst.kind,
          persona: v.persona,
          voice: v.voice ?? "",
          personaUsable: !v.persona || !v.constraints || check(v.constraints, v.persona).ok,
          approve: v.approve,
          pending: v.pendingApproval ? { ...v.pendingApproval, planId: titleOf(v.pendingApproval.planId) } : null,
          schedule: v.schedule ?? null,
          nosy: !!v.nosy,
          liar: !!v.liar,
          notes: v.notes.slice(-30).reverse(),
          privateNote: v.privateNote ?? null,
          votes: store.votes().slice(-6).map((r) => ({ phase: r.phase, ids: r.ids.map(titleOf), answers: r.answers, abstained: r.abstained })),
          checkpoints,
          platform: pf.kind,
          running: agent.isRunning(),
        });
      }
      if (route === "say" && req.method === "POST") {
        const b = await body<{ text: string; kind?: Kind }>(req);
        const k = kindOf(b.kind);
        const r = await parseConstraints(b.text ?? "", clients.chat, rulesFor(v, k) ?? v.constraints ?? DEFAULTS, k);
        return send(res, 200, r);
      }
      if (route === "payslip" && req.method === "POST") {
        // The payslip lives in the owner's own Box folder; only their connector can read it.
        const b = await body<{ text?: string }>(req);
        let text = b.text ?? "";
        let from = "pasted";
        if (!text) {
          const files = await clients.boxList(env.BC_BOX_PRIVATE ?? "");
          const f = files.find((x) => /payslip|pay slip|salary|bank/i.test(x.name)) ?? files.find((x) => /\.(txt|csv|md)$/i.test(x.name));
          if (!f) return send(res, 404, { error: "no payslip in your Box folder yet" });
          text = await clients.boxRead(f.id);
          from = `Box: ${f.name}`;
        }
        const p = parsePayslip(text);
        const suggested = p.netPay ? Math.round((p.netPay * RENT_SHARE_OF_PAY) / 10) * 10 : null;
        return send(res, 200, { ...p, suggested, from });
      }
      if (route === "voice" && req.method === "POST") {
        const audio = await body<Buffer>(req);
        const text = await clients.listen(audio, String(req.headers["content-type"] ?? "audio/webm"), url.searchParams.get("hint") ?? undefined);
        const k = kindOf(url.searchParams.get("kind"));
        const r = await parseConstraints(text, clients.chat, rulesFor(v, k) ?? v.constraints ?? DEFAULTS, k);
        return send(res, 200, { transcript: text, ...r });
      }
      if (route === "confirm" && req.method === "POST") {
        const b = await body<{ constraints: Constraints; persona?: string; voice?: string; kind?: Kind }>(req);
        if (publicState(store.events()).session && agent.isRunning()) return send(res, 409, { error: "sealed until this decision is over" });
        if (pf.kind === "local" && v.constraints) await pf.checkpoint(`before-edit-${Date.now().toString(36)}`).catch(() => undefined);
        const k = kindOf(b.kind);
        const c = b.constraints;
        // The description and voice are public. Checking them here, once, means no hunt ever has to drop
        // them because of a secret, which would itself say something about the secret.
        const persona = b.persona ?? v.persona;
        const voice = b.voice ?? v.voice ?? "";
        const all = [...KINDS.filter((x) => x !== k).map((x) => rulesFor(v, x)), c].filter((x): x is Constraints => !!x);
        const clash = all.flatMap((x) => [...check(x, persona).reasons, ...check(x, voice).reasons]);
        if (clash.length) return send(res, 409, { error: `What you said about yourself is shared with the others, and it mentions something you keep private (${[...new Set(clash)].join("; ")}). Change one of them.` });
        if (k === "flat") vault.update({ constraints: c, persona: b.persona ?? v.persona, voice: b.voice ?? v.voice });
        else vault.update({ rules: { ...v.rules, [k]: c }, persona: b.persona ?? v.persona, voice: b.voice ?? v.voice });
        const u = useCase(k);
        const limit = u.money ? `at most ${gbp(c.maxShare)}${k === "flat" ? " a month" : ""}` : `${c.dealbreakers.length} busy hour(s)`;
        vault.note(`${u.title}: you told your assistant ${limit}${u.money && c.dealbreakers.length ? ", never " + c.dealbreakers.join(", ") : ""}${u.money ? `, ${c.money.length} payslip lines kept private` : ""}, at most ${c.maxAnswers} answers per decision.`);
        return send(res, 200, { ok: true });
      }
      if (route === "settings" && req.method === "POST") {
        const b = await body<{ approve?: "auto" | "ask"; nosy?: boolean; liar?: boolean }>(req);
        vault.update({ ...(b.approve ? { approve: b.approve } : {}), ...(typeof b.nosy === "boolean" ? { nosy: b.nosy } : {}), ...(typeof b.liar === "boolean" ? { liar: b.liar } : {}) });
        return send(res, 200, { ok: true });
      }
      if (route === "answer" && req.method === "POST") {
        const b = await body<{ yes: boolean }>(req);
        if (!v.pendingApproval) return send(res, 409, { error: "nothing waiting" });
        vault.update({ pendingApproval: { ...v.pendingApproval, answer: !!b.yes } });
        return send(res, 200, { ok: true });
      }
      if (route === "start" && req.method === "POST") {
        const b = await body<{ goal?: string; kind?: Kind }>(req);
        const k = kindOf(b.kind);
        if (!rulesFor(v, k)) return send(res, 409, { error: `tell your assistant your rules for the ${useCase(k).title.toLowerCase()} first` });
        if (agent.isRunning()) return send(res, 409, { error: "a decision is already running" });
        const goal = b.goal?.trim() || goalFor(k);
        agent.runSession(goal, k).catch((e) => agent.publish({ kind: "status", from: name, text: `It stopped: ${(e as Error).message}`, at: Date.now() }));
        return send(res, 202, { ok: true });
      }
      if (route === "schedule" && req.method === "POST") {
        const b = await body<{ goal?: string; at?: number | null; kind?: Kind }>(req);
        const k = kindOf(b.kind);
        vault.update({ schedule: b.at ? { goal: b.goal?.trim() || goalFor(k), at: b.at, kind: k } : undefined });
        if (b.at) vault.note(`Your assistant will start the ${useCase(k).title.toLowerCase()} by itself at ${new Date(b.at).toLocaleString("en-GB")}.`);
        return send(res, 200, { ok: true });
      }
      if (route === "tick" && req.method === "POST") return send(res, 200, { started: tick() });
      if (route === "ideas" && req.method === "POST") return send(res, 200, { result: await watchIdeas() });
      if (route === "boxrules" && req.method === "POST") {
        // A rules.txt in the owner's own Box folder, one section per use case. Read without the model;
        // the owner checks the result on their page before anything is saved.
        const files = await clients.boxList(env.BC_BOX_PRIVATE ?? "");
        const f = files.find((x) => /rules/i.test(x.name));
        if (!f) return send(res, 404, { error: "no rules file in your Box folder yet (call it rules.txt)" });
        const sections = rulesSections(await clients.boxRead(f.id));
        const rules = Object.fromEntries(Object.entries(sections).map(([k, text]) => [k, heuristic(text ?? "", rulesFor(v, k as Kind) ?? v.constraints ?? DEFAULTS, k as Kind)]));
        return send(res, 200, { from: `Box: ${f.name}`, rules });
      }
      if (route === "audit" && req.method === "POST") {
        const b = await body<{ target: string }>(req);
        return send(res, 200, { result: await agent.requestAudit(b.target) });
      }
      if (route === "rewind" && req.method === "POST") {
        const b = await body<{ checkpoint: string }>(req);
        // Restoring restarts this process, so answer first.
        send(res, 202, { ok: true, restoring: b.checkpoint });
        if (pf.kind === "sprites") {
          setTimeout(() => void pf.restoreSelf(b.checkpoint).catch(() => undefined), 50);
          return;
        }
        setTimeout(() => {
          fetch(`${env.BC_FABRIC}/v1/sprites/${pf.spriteName()}/restore`, { method: "POST", headers: { "x-sim-token": env.BC_TOKEN ?? "", "content-type": "application/json" }, body: JSON.stringify({ id: b.checkpoint }) }).catch(() => undefined);
        }, 50);
        return;
      }
      return send(res, 404, { error: "no such owner route" });
    }
    send(res, 404, { error: "not found" });
  } catch (e) {
    fail(res, e);
  }
});

const port = Number(env.BC_PORT ?? 8080);
const peerPort = Number(env.BC_PEER_PORT ?? 8081);
const host = env.BC_HOST ?? (pf.kind === "sprites" ? "0.0.0.0" : "127.0.0.1");
httpServer.listen(port, host);
// On Sprites the peer port is private to this machine; relay.ts exposes it as the granted `peer` service.
if (pf.kind === "sprites") peerServer.listen(Number(env.BC_PEER_INNER ?? 9081), "127.0.0.1");
else peerServer.listen(peerPort, host);
process.on("SIGTERM", () => process.exit(0));
if (pf.kind === "local") {
  // The local fabric holds our stdin open; when it goes away, so do we.
  process.stdin.on("end", () => process.exit(0));
  process.stdin.resume();
}
