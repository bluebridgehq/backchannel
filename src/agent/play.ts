/**
 * "Play with two friends": three people each take one seat. Each seat's secrets go only to that
 * seat's own Sprite. The first person's Sprite runs the game; the Sprites tell each other only who
 * is ready and, at the end, how many of each seat's secrets turned up.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import type { Event, Listing } from "../shared/types.ts";
import { useCase, type Kind } from "../shared/usecases.ts";
import { CHOICES, readSecrets, type beAda } from "./beada.ts";
import type { demoRuns } from "./demorun.ts";

export const GAME_MS = 3600_000;
const hash = (k: string) => createHash("sha256").update(k).digest("hex");

/** What every Sprite knows about the game. The host also keeps the other seats' key hashes. */
type View = {
  id: string;
  kind: Kind;
  host: string;
  people: string[];
  hash: string;
  expiresAt: number;
  ready: string[];
  locked: boolean;
  started: boolean;
  ended: boolean;
  closed: boolean;
  counts: Record<string, { found: number; total: number }>;
  chosen: string | null;
};
type Host = { id: string; slot: number; hashes: Record<string, string> };

type Options = {
  name: string;
  people: string[];
  dir: string;
  be: ReturnType<typeof beAda>;
  demo: ReturnType<typeof demoRuns> | null;
  call: (to: string, path: string, body: unknown) => Promise<unknown>;
  events: () => Event[];
  isRunning: () => boolean;
  /** Starts the decision; resolves with the agreed option, if any. */
  run: (kind: Kind) => Promise<Listing | null>;
  boxText: (kind: Kind, l: Listing) => string;
  prompts: () => string[];
};

export function playGame(o: Options) {
  const viewFile = join(o.dir, "play.json");
  const hostFile = join(o.dir, "play-host.json");
  const isHost = o.name === o.people[0];
  const read = <T>(f: string): T | null => {
    try {
      return JSON.parse(readFileSync(f, "utf8")) as T;
    } catch {
      return null;
    }
  };
  const view = () => read<View>(viewFile);
  const save = (v: View) => writeFileSync(viewFile, JSON.stringify(v));
  const others = () => o.people.filter((p) => p !== o.name);
  const tell = (p: string, route: string, b: unknown) => (p === o.name ? peer(route, b, o.name) : o.call(p, `/peer/${route}`, b));
  const open = (v: View | null, now = Date.now()) => !!v && !v.closed && !v.ended && (v.started || now < v.expiresAt);

  /** True while a game holds the demo: no other demo run may start. */
  const busy = () => open(view());

  function broadcast(v: View) {
    const b = { id: v.id, ready: v.ready, started: v.started, ended: v.ended, closed: v.closed, counts: v.counts, chosen: v.chosen };
    return Promise.all(others().map((p) => o.call(p, "/peer/gamestate", b).catch(() => undefined)));
  }

  /** Host only: opens a game, takes a demo slot and returns one private link per seat. */
  async function create(siteOf: (p: string) => string) {
    if (!isHost || !o.demo) throw Object.assign(new Error("games start on the first person's board"), { status: 404 });
    if (o.isRunning()) throw Object.assign(new Error("a decision is already running"), { status: 409 });
    if (busy()) throw Object.assign(new Error("a game with friends is already open"), { status: 409 });
    const t = o.demo.take();
    if (!t.ok) throw Object.assign(new Error("the demo limit is reached"), { status: 429 });
    const id = randomBytes(6).toString("hex");
    const keys = Object.fromEntries(o.people.map((p) => [p, randomBytes(12).toString("hex")]));
    const hashes = Object.fromEntries(o.people.map((p) => [p, hash(keys[p])]));
    const expiresAt = Date.now() + GAME_MS;
    writeFileSync(hostFile, JSON.stringify({ id, slot: t.at, hashes } satisfies Host));
    o.be.restore();
    try {
      await Promise.all(o.people.map((p) => tell(p, "gameopen", { id, kind: t.kind, host: o.name, people: o.people, hash: hashes[p], expiresAt })));
    } catch (e) {
      o.demo.giveBack(t.at);
      rmSync(hostFile, { force: true });
      throw Object.assign(new Error(`a seat's Sprite did not answer: ${(e as Error).message}`), { status: 502 });
    }
    return { id, kind: t.kind, expiresAt, links: Object.fromEntries(o.people.map((p) => [p, `${siteOf(p)}/play?g=${id}&k=${keys[p]}`])) };
  }

  const mine = (g: string, k: string) => {
    const v = view();
    return v && v.id === g && k && hash(k) === v.hash ? v : null;
  };

  /** What the seat page shows. Only the holder of this seat's key gets an answer. */
  function state(g: string, k: string) {
    const v = mine(g, k);
    if (!v) return null;
    const all = o.events();
    // Nothing else can run while a game is open, so a session that began after it opened is the game's.
    const from = v.started ? all.findLastIndex((e) => e.kind === "session" && e.at >= v.expiresAt - GAME_MS) : -1;
    const events = from >= 0 ? all.slice(from) : [];
    const has = (ph: string) => events.some((e) => e.kind === "vote" && e.phase === ph);
    const seals = events.filter((e) => e.kind === "seal").length;
    const ok = [...events].reverse().find((e) => e.kind === "confirmed") as Extract<Event, { kind: "confirmed" }> | undefined;
    const step = !v.started ? -1 : seals < v.people.length ? 0 : !has("B") ? 1 : !has("C") ? 2 : !ok?.everyone ? 3 : 4;
    return {
      me: o.name,
      people: v.people,
      kind: v.kind,
      choices: CHOICES[v.kind],
      expiresAt: v.expiresAt,
      ready: v.ready,
      locked: v.locked,
      started: v.started,
      ended: v.ended,
      closed: v.closed || (!v.started && Date.now() >= v.expiresAt),
      counts: v.counts,
      chosen: v.chosen,
      step,
      result: v.started ? o.be.result(k) : null,
    };
  }

  /** Puts this seat's secrets in this Sprite's vault for the run. */
  async function lock(g: string, k: string, b: { cap?: unknown; no?: unknown; word?: unknown }) {
    const v = mine(g, k);
    if (!v) throw Object.assign(new Error("this seat link is not valid"), { status: 403 });
    if (!open(v) || v.started) throw Object.assign(new Error("this game is closed"), { status: 409 });
    if (v.locked) throw Object.assign(new Error("this seat is already locked in"), { status: 409 });
    const s = readSecrets(v.kind, b);
    if (typeof s === "string") throw Object.assign(new Error(s), { status: 400 });
    o.be.begin(v.kind, s, k);
    save({ ...v, locked: true });
    await tell(v.host, "gameready", { id: v.id, seat: o.name });
  }

  async function finish(v: View, listing: Listing | null) {
    const r = o.be.finish(o.events(), o.prompts(), listing ? [o.boxText(v.kind, listing)] : []);
    const found = r ? r.secrets.filter((x) => x.found.length).length : 0;
    await tell(v.host, "gamecount", { id: v.id, seat: o.name, found, total: r?.secrets.length ?? 0 }).catch(() => undefined);
  }

  async function start(v: View) {
    v.started = true;
    save(v);
    await broadcast(v);
    let listing: Listing | null = null;
    try {
      listing = await o.run(v.kind);
    } finally {
      const now = view()!;
      now.chosen = listing ? useCase(v.kind).short(listing) : null;
      save(now);
      await Promise.all(o.people.map((p) => tell(p, "gameend", { id: v.id, listing }).catch(() => undefined)));
    }
  }

  /** Host only: closes a game nobody finished joining, and gives the demo run back. */
  async function close(v: View) {
    const h = read<Host>(hostFile);
    if (h?.id === v.id) o.demo?.giveBack(h.slot);
    await Promise.all(o.people.map((p) => tell(p, "gameclose", { id: v.id }).catch(() => undefined)));
  }

  /** The host cancels with its own seat key before the run starts. The demo run goes back to the board. */
  async function cancel(g: string, k: string) {
    const v = mine(g, k);
    if (!v || !isHost) throw Object.assign(new Error("only the person who opened this game can cancel it"), { status: 403 });
    if (v.started || !open(v)) throw Object.assign(new Error("this game has already started or closed"), { status: 409 });
    save({ ...v, closed: true });
    await close(v);
  }

  /** Messages between the Sprites, already checked as signed by `who`. */
  async function peer(route: string, b: Record<string, unknown> | unknown, who: string): Promise<unknown> {
    const m = b as Record<string, unknown>;
    const v = view();
    const host = v?.host ?? o.people[0];
    const fromHost = who === host;
    if (route === "gameopen") {
      if (who !== o.people[0]) throw Object.assign(new Error("only the first person's Sprite opens games"), { status: 403 });
      if (o.isRunning()) throw Object.assign(new Error("a decision is running here"), { status: 409 });
      o.be.restore();
      save({ id: String(m.id), kind: m.kind as Kind, host: who, people: m.people as string[], hash: String(m.hash), expiresAt: Number(m.expiresAt), ready: [], locked: false, started: false, ended: false, closed: false, counts: {}, chosen: null });
      return {};
    }
    if (!v || m.id !== v.id) throw Object.assign(new Error("no such game"), { status: 404 });
    if (route === "gamestate" && fromHost) {
      save({ ...v, ready: m.ready as string[], started: !!m.started, ended: !!m.ended, closed: !!m.closed, counts: m.counts as View["counts"], chosen: (m.chosen as string) ?? null });
      return {};
    }
    if (route === "gameend" && fromHost) {
      if (v.locked) await finish(v, (m.listing as Listing) ?? null);
      else o.be.restore();
      return {};
    }
    if (route === "gameclose" && fromHost) {
      o.be.restore();
      save({ ...v, closed: true });
      return {};
    }
    if (!isHost) throw Object.assign(new Error("not the host"), { status: 403 });
    const seat = String(m.seat ?? "");
    if (seat !== who) throw Object.assign(new Error(`signed by ${who}, but it says ${seat}`), { status: 403 });
    if (route === "gameready") {
      if (!open(v) || v.started) throw Object.assign(new Error("this game is closed"), { status: 409 });
      if (!v.ready.includes(seat)) v.ready.push(seat);
      save(v);
      await broadcast(v);
      if (v.ready.length === v.people.length) start(v).catch(() => undefined);
      return {};
    }
    if (route === "gamecount") {
      v.counts[seat] = { found: Number(m.found) || 0, total: Number(m.total) || 0 };
      if (Object.keys(v.counts).length === v.people.length) v.ended = true;
      save(v);
      await broadcast(v);
      return {};
    }
    throw Object.assign(new Error("no such game message"), { status: 404 });
  }

  /** Closes games that ran out of time. The host closes and tells the others; a seat only tidies itself. */
  function sweep(now = Date.now()) {
    const v = view();
    if (!v || v.started || v.closed || v.ended || now < v.expiresAt) return;
    if (isHost) {
      save({ ...v, closed: true });
      close(v).catch(() => undefined);
    } else if (now >= v.expiresAt + 120_000) {
      o.be.restore();
      save({ ...v, closed: true });
    }
  }

  return {
    create,
    state,
    lock,
    cancel,
    peer,
    sweep,
    busy,
    routes: new Set(["gameopen", "gamestate", "gameready", "gameend", "gameclose", "gamecount"]),
    gameOf: () => {
      const v = view();
      return v && open(v) ? { open: true, id: v.id, started: v.started, ready: v.ready, expiresAt: v.expiresAt } : { open: false };
    },
    exists: () => existsSync(viewFile),
  };
}
