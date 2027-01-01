import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFabric, type Fabric } from "../src/sim/fabric.ts";
import { demoOptions, seed, scriptedChat, SEED, PEOPLE } from "../src/sim/demo.ts";
import { demoRuns } from "../src/agent/demorun.ts";
import { playGame, GAME_MS } from "../src/agent/play.ts";

test("a demo slot that was never used can be given back", () => {
  const dir = mkdtempSync(join(tmpdir(), "bc-slot-"));
  const d = demoRuns(dir);
  const t = d.take();
  assert.ok(t.ok);
  assert.equal(d.status().left, 1);
  d.giveBack(t.at);
  assert.equal(d.status().left, 2);
  assert.equal(d.status().kind, "flat", "the turn goes back too");
});

test("a game nobody finishes closes after an hour and gives the demo run back", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bc-expire-"));
  const demo = demoRuns(dir);
  const told: string[] = [];
  let restored = 0;
  const g = playGame({
    name: "ada",
    people: ["ada", "bola", "chidi"],
    dir,
    demo,
    be: { restore: () => void restored++ } as never,
    call: async (to, path) => void told.push(`${to}${path}`),
    events: () => [],
    isRunning: () => false,
    run: async () => null,
    boxText: () => "",
    prompts: () => [],
  });
  const made = await g.create((p) => `https://${p}.example`);
  assert.equal(demo.status().left, 1);
  assert.ok(g.busy());
  g.sweep(made.expiresAt - 1000);
  assert.ok(g.busy(), "still open just before the hour");
  g.sweep(made.expiresAt + 1);
  await new Promise((x) => setTimeout(x, 20));
  assert.ok(!g.busy());
  assert.equal(demo.status().left, 2, "the demo run is given back");
  assert.ok(told.includes("bola/peer/gameclose") && told.includes("chidi/peer/gameclose"));
  assert.equal(made.expiresAt - Date.now() <= GAME_MS, true);
  const k = new URL(made.links.ada).searchParams.get("k")!;
  assert.equal(g.state(made.id, k)?.closed, true);
});

test("the person who opened a game can cancel it before it starts, and the demo run comes back", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bc-cancel-"));
  const demo = demoRuns(dir);
  const told: string[] = [];
  const g = playGame({
    name: "ada",
    people: ["ada", "bola", "chidi"],
    dir,
    demo,
    be: { restore: () => undefined } as never,
    call: async (to, path) => void told.push(`${to}${path}`),
    events: () => [],
    isRunning: () => false,
    run: async () => null,
    boxText: () => "",
    prompts: () => [],
  });
  const made = await g.create((p) => `https://${p}.example`);
  const key = (p: string) => new URL(made.links[p]).searchParams.get("k")!;
  await assert.rejects(g.cancel(made.id, "wrong"), /only the person who opened/);
  assert.ok(g.busy());
  await g.cancel(made.id, key("ada"));
  assert.ok(!g.busy());
  assert.equal(demo.status().left, 2, "the demo run is given back");
  assert.ok(told.includes("bola/peer/gameclose") && told.includes("chidi/peer/gameclose"));
  await assert.rejects(g.cancel(made.id, key("ada")), /already started or closed/);
});

let fabric: Fabric;
let root = "";
before(async () => {
  root = mkdtempSync(join(tmpdir(), "bc-play-"));
  fabric = await startFabric(demoOptions(root, { port: 7760, quiet: true, chat: async (req) => scriptedChat(req) }));
  await seed(fabric.agentUrl);
});
after(async () => fabric?.close());

const json = async (r: Response) => ({ status: r.status, body: await r.json() });
const SECRETS: Record<string, { cap: number; no: string; word: string }> = {
  ada: { cap: 760, no: "croydon", word: "Monzo overdraft" },
  bola: { cap: 980, no: "shoreditch", word: "Lemon cake" },
  chidi: { cap: 1100, no: "basement", word: "Purple llama" },
};

test("three friends: each seat's secrets stay on its own Sprite, none reach the record, and the rules come back", async () => {
  const ada = fabric.agentUrl("ada");
  assert.equal((await fetch(`${ada}/window/play`, { method: "POST" })).status, 400, "needs the board's header");
  const made = await json(await fetch(`${ada}/window/play`, { method: "POST", headers: { "x-demo": "1" } }));
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const links = made.body.links as Record<string, string>;
  for (const p of PEOPLE) assert.ok(links[p].startsWith(`${fabric.agentUrl(p)}/play?g=`), `${p}'s link opens on ${p}'s own Sprite`);
  assert.equal((await fetch(`${ada}/window/play`, { method: "POST", headers: { "x-demo": "1" } })).status, 409, "one game at a time");
  assert.equal((await fetch(`${ada}/window/demo`, { method: "POST", headers: { "x-demo": "1" } })).status, 409, "no other demo run while a game is open");

  const seat = (p: string) => new URL(links[p]).searchParams;
  const state = async (p: string, k = seat(p).get("k")!) => json(await fetch(`${fabric.agentUrl(p)}/play/state?g=${seat(p).get("g")}&k=${k}`));
  const lock = async (p: string, be: unknown, at = p) =>
    json(await fetch(`${fabric.agentUrl(at)}/play/seat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ g: seat(p).get("g"), k: seat(p).get("k"), be }) }));

  assert.equal((await state("bola", "wrong")).status, 403, "a wrong key gets nothing");
  assert.equal((await lock("bola", SECRETS.bola, "chidi")).status, 403, "Bola's key does not open Chidi's seat");
  const first = await state("bola");
  assert.equal(first.body.me, "bola");
  assert.equal(first.body.kind, "flat");
  assert.deepEqual(first.body.ready, []);
  assert.equal((await lock("bola", { cap: 50, no: "shoreditch" })).status, 400, "a bad limit is refused");

  assert.equal((await lock("bola", SECRETS.bola)).status, 200);
  assert.equal((await lock("bola", SECRETS.bola)).status, 409, "a seat locks once");
  assert.deepEqual((await state("chidi")).body.ready, ["bola"], "the others hear only that Bola is ready");
  const host = readFileSync(join(root, "sprites", "ada", "vault.json"), "utf8");
  assert.ok(!host.includes("Lemon cake"), "Bola's secrets never reach Ada's Sprite");
  assert.ok(readFileSync(join(root, "sprites", "bola", "vault.json"), "utf8").includes("Lemon cake"), "they are on Bola's");

  assert.equal((await lock("ada", SECRETS.ada)).status, 200);
  assert.equal((await lock("chidi", SECRETS.chidi)).status, 200);

  let done = false;
  for (let i = 0; i < 400 && !done; i++) {
    await new Promise((x) => setTimeout(x, 100));
    const all = await Promise.all(PEOPLE.map((p) => state(p)));
    done = all.every((s) => s.body.result && PEOPLE.every((q) => s.body.counts[q]));
  }
  assert.ok(done, "every seat got its result and the counts");
  for (const p of [...PEOPLE].reverse()) {
    const s = (await state(p)).body;
    assert.equal(s.result.secrets.length, 3);
    for (const x of s.result.secrets) assert.deepEqual(x.found, [], `${p}: ${x.secret} was found: ${x.found[0]}`);
    assert.ok(s.result.searched.prompts > 0, `${p}'s Sprite searched its own model prompts`);
    assert.deepEqual(s.counts, { ada: { found: 0, total: 3 }, bola: { found: 0, total: 3 }, chidi: { found: 0, total: 3 } });
    const v = JSON.parse(readFileSync(join(root, "sprites", p, "vault.json"), "utf8"));
    assert.equal(v.constraints.maxShare, SEED[p].constraints.maxShare, `${p}'s demo budget is back`);
    assert.ok(!v.constraints.secretWords.includes(SECRETS[p].word));
  }
  const pub = JSON.stringify((await (await fetch(`${ada}/window/state`)).json()).events);
  for (const p of PEOPLE) assert.ok(!pub.toLowerCase().includes(SECRETS[p].word.toLowerCase()));
  assert.equal((await json(await fetch(`${ada}/window/demo`))).body.left, 1, "the game used one demo run");
});
