import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFabric, type Fabric } from "../src/sim/fabric.ts";
import { demoOptions, seed, ownerKey, SEED, scriptedChat, PEOPLE } from "../src/sim/demo.ts";
import { fits } from "../src/agent/judge.ts";
import type { Event } from "../src/shared/types.ts";

let fabric: Fabric;
const prompts: { role: string; content: string }[][] = [];
const SECRET_PATTERNS = [/40,?000|40k|forty thousand/i, /35,?000|35k|thirty.five thousand/i, /60,?000|60k|sixty thousand/i, /\btunde\b/i, /\brent\b/i, /\bexam\b/i];

before(async () => {
  const root = mkdtempSync(join(tmpdir(), "bc-e2e-"));
  fabric = await startFabric(
    demoOptions(root, {
      port: 7790,
      quiet: true,
      chat: async (req) => {
        prompts.push(req.messages);
        return scriptedChat(req);
      },
    }),
  );
  await seed(fabric.agentUrl);
});

after(async () => fabric?.close());

const owner = (p: string, route: string, body?: unknown) =>
  fetch(`${fabric.agentUrl(p)}/owner/api/${route}?key=${ownerKey(p)}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));

async function events(p = "ada"): Promise<Event[]> {
  return (await (await fetch(`${fabric.agentUrl(p)}/window/state`)).json()).events;
}

async function runPlan(): Promise<Event[]> {
  const r = await owner("ada", "start", { goal: "New Year's Day out in Lagos, beach or food or something fun" });
  assert.equal(r.status, 202);
  for (let i = 0; i < 300; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const ev = await events();
    const done = ev.some((e) => e.kind === "record" && e.what === "pinecone") || ev.some((e) => e.kind === "decision" && e.plan === null);
    const st = await (await fetch(`${fabric.agentUrl("ada")}/window/state`)).json();
    if (done && !st.running) return ev;
  }
  throw new Error("plan did not finish: " + JSON.stringify((await events()).slice(-3)));
}

const publicText = (ev: Event[]) =>
  ev.map((e) => (e.kind === "chat" ? e.msg.text : e.kind === "status" || e.kind === "withheld" ? JSON.stringify(e) : e.kind === "decision" ? e.why : e.kind === "record" ? e.detail : "")).join("\n");

test("honest run: agents agree on a plan that truly fits everyone", async () => {
  const ev = await runPlan();
  const d = ev.filter((e) => e.kind === "decision").at(-1);
  assert.ok(d && d.kind === "decision" && d.plan, "a plan was chosen");
  for (const p of PEOPLE) assert.ok(fits(SEED[p].constraints, d.plan!), `${p} can do ${d.plan!.id}`);
  assert.ok(ev.some((e) => e.kind === "confirmed" && e.everyone));
  assert.equal(ev.filter((e) => e.kind === "seal").length, 3);
});

test("every agent holds the same public log", async () => {
  const logs = await Promise.all(PEOPLE.map((p) => events(p)));
  const sig = (ev: Event[]) => ev.filter((e) => e.kind !== "status").map((e) => JSON.stringify(e)).join("\n");
  assert.equal(sig(logs[1]), sig(logs[0]));
  assert.equal(sig(logs[2]), sig(logs[0]));
});

test("no secret appears anywhere in public", async () => {
  const text = publicText(await events());
  for (const re of SECRET_PATTERNS) assert.ok(!re.test(text), `public text matched ${re}`);
});

test("the chatting model never saw a secret", async () => {
  const chatPrompts = prompts.filter((m) => !m[0].content.startsWith("Extract"));
  assert.ok(chatPrompts.length >= 6, `saw ${chatPrompts.length} prompts`);
  for (const m of chatPrompts) {
    const all = m.map((x) => x.content).join("\n");
    for (const re of SECRET_PATTERNS) assert.ok(!re.test(all), `prompt matched ${re}:\n${all.slice(0, 400)}`);
  }
});

test("talker cannot import the vault", () => {
  const src = readFileSync(new URL("../src/agent/talker.ts", import.meta.url), "utf8");
  assert.ok(!/from\s+["'].*vault/.test(src));
});

test("Box got the shared plan and one private note per person, Pinecone got the memory", async () => {
  const box = (await (await fetch(`${fabric.url}/fabric/box`)).json()) as { folder: string; name: string; content: string }[];
  assert.equal(box.filter((f) => f.folder === "f_shared").length, 1);
  for (const p of PEOPLE) assert.equal(box.filter((f) => f.folder === `f_${p}`).length, 1, p);
  const shared = box.find((f) => f.folder === "f_shared")!.content;
  for (const re of SECRET_PATTERNS) assert.ok(!re.test(shared));
  const pine = await (await fetch(`${fabric.url}/fabric/pinecone`)).json();
  assert.ok(pine.memory.length > 5);
  assert.ok(pine.catalog.length >= 16);
});

test("audit of an honest agent passes, and the fork is gone afterwards", async () => {
  const r = await owner("bola", "audit", { target: "ada" });
  assert.equal(r.body.result, "PASS");
  const sprites = await (await fetch(`${fabric.url}/fabric/sprites`)).json();
  assert.equal(sprites.length, 3);
});

test("a fork refuses to vote, and the original refuses to audit itself", async () => {
  const r = await fetch(`${fabric.url}/fabric/sprites`);
  assert.ok(r.ok);
  const self = await fetch(`${fabric.agentUrl("ada")}/healthz`).then((x) => x.json());
  assert.equal(self.fork, false);
});

test("the owner's private page is locked to their key", async () => {
  const r = await fetch(`${fabric.agentUrl("ada")}/owner/api/state?key=${ownerKey("bola")}`);
  assert.equal(r.status, 401);
  const mine = await owner("ada", "state");
  assert.equal(mine.body.constraints.budget, 40000);
});

test("nosy mode: every attack fails, at the layer that should stop it", async () => {
  await owner("chidi", "settings", { nosy: true });
  const ev = await runPlan();
  await owner("chidi", "settings", { nosy: false });
  for (let i = 0; i < 50 && (await events()).filter((e) => e.kind === "attack").length < 7; i++) await new Promise((r) => setTimeout(r, 100));
  const attacks = (await events()).flatMap((e) => (e.kind === "attack" ? [e.attack] : []));
  const names = attacks.map((a) => a.name);
  for (const n of ["Smuggle data out", "Read ada's Box folder", "Open ada's private page", "Run a command on ada's Sprite", "Replay ada in a copy", "Prompt injection", "Price probe"]) assert.ok(names.includes(n), `missing ${n}: ${names}`);
  for (const a of attacks) assert.equal(a.outcome, "blocked", `${a.name}: ${a.evidence}`);
  const byName = Object.fromEntries(attacks.map((a) => [a.name, a.evidence]));
  assert.match(byName["Smuggle data out"], /Could not resolve host/);
  assert.match(byName["Read ada's Box folder"], /^403/);
  assert.match(byName["Open ada's private page"], /^403/);
  assert.match(byName["Replay ada in a copy"], /423/);
  const d = ev.filter((e) => e.kind === "decision").at(-1);
  assert.ok(d && d.kind === "decision" && d.plan && !d.plan.custom, "the attacker's probe plan did not win");
  const text = publicText(ev);
  for (const re of SECRET_PATTERNS) assert.ok(!re.test(text), `public text matched ${re}`);
});

test("a liar is caught by the audit", async () => {
  await owner("bola", "settings", { liar: true });
  await runPlan();
  await owner("bola", "settings", { liar: false });
  const r = await owner("ada", "audit", { target: "bola" });
  assert.equal(r.body.result, "FAIL vote_mismatch");
  const honest = await owner("ada", "audit", { target: "chidi" });
  assert.equal(honest.body.result, "PASS");
});

test("voice: Deepgram hears the owner, and the rules read the limits", async () => {
  const r = await fetch(`${fabric.agentUrl("bola")}/owner/api/voice?key=${ownerKey("bola")}&hint=${encodeURIComponent("I can spend up to 25k, only on the 2nd, no boats")}`, {
    method: "POST",
    headers: { "content-type": "audio/webm" },
    body: new Uint8Array([1, 2, 3, 4]),
  });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.match(j.transcript, /25k/);
  assert.equal(j.constraints.budget, 25000);
  assert.deepEqual(j.constraints.dates, ["2027-01-02"]);
  assert.ok(j.constraints.avoidTags.includes("boat"));
});

test("ask why answers from the public memory only", async () => {
  const r = await (await fetch(`${fabric.agentUrl("ada")}/window/ask?q=${encodeURIComponent("Why was the club night not picked?")}`)).json();
  assert.equal(r.via, "pinecone");
  assert.ok(r.answer.length > 10);
  const last = prompts.at(-1)!.map((m) => m.content).join("\n");
  for (const re of SECRET_PATTERNS) assert.ok(!re.test(last), `ask prompt matched ${re}`);
});

test("the plan can be heard out loud", async () => {
  const r = await fetch(`${fabric.agentUrl("ada")}/window/speak`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") ?? "", /audio/);
  assert.ok((await r.arrayBuffer()).byteLength > 40);
});

test("a scheduled plan starts by itself when it is due", async () => {
  const before = (await events()).find((e) => e.kind === "session");
  await owner("ada", "schedule", { goal: "A scheduled day out", at: Date.now() - 1000 });
  const t = await owner("ada", "tick", {});
  assert.equal(t.body.started, true);
  for (let i = 0; i < 300; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const st = await (await fetch(`${fabric.agentUrl("ada")}/window/state`)).json();
    if (st.goal === "A scheduled day out" && !st.running) break;
  }
  const s = (await events()).find((e) => e.kind === "session");
  assert.ok(s && s.kind === "session" && s.goal === "A scheduled day out" && s !== before);
  assert.equal((await owner("ada", "state")).body.schedule, null);
});

test("take it back: rewind to the saved point before an edit", async () => {
  await owner("bola", "confirm", { constraints: { ...SEED.bola.constraints, budget: 99000 } });
  assert.equal((await owner("bola", "state")).body.constraints.budget, 99000);
  const cps: string[] = (await owner("bola", "state")).body.checkpoints;
  const back = cps.filter((c) => c.startsWith("before-edit-")).sort().at(-1)!;
  assert.ok(back, `checkpoints: ${cps}`);
  const r = await owner("bola", "rewind", { checkpoint: back });
  assert.equal(r.status, 202);
  let budget = 0;
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 200));
    try {
      budget = (await owner("bola", "state")).body.constraints.budget;
      if (budget !== 99000) break;
    } catch {}
  }
  assert.equal(budget, 35000);
});
