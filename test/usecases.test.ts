import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFabric, type Fabric } from "../src/sim/fabric.ts";
import { demoOptions, seed, ownerKey, OTHER_RULES, scriptedChat, PEOPLE } from "../src/sim/demo.ts";
import { fits } from "../src/agent/judge.ts";
import { USE_CASES, type Kind } from "../src/shared/usecases.ts";
import type { Event } from "../src/shared/types.ts";

let fabric: Fabric;

before(async () => {
  fabric = await startFabric(demoOptions(mkdtempSync(join(tmpdir(), "bc-uc-")), { port: 7780, quiet: true, chat: scriptedChat }));
  await seed(fabric.agentUrl);
});

after(async () => fabric?.close());

const owner = (p: string, route: string, body?: unknown) =>
  fetch(`${fabric.agentUrl(p)}/owner/api/${route}?key=${ownerKey(p)}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));

async function run(kind: Kind, by = "ada"): Promise<Event[]> {
  const r = await owner(by, "start", { kind });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  for (let i = 0; i < 300; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const st = await (await fetch(`${fabric.agentUrl(by)}/window/state`)).json();
    const ev: Event[] = st.events;
    const done = ev.some((e) => e.kind === "record" && e.what === "pinecone") || ev.some((e) => e.kind === "decision" && e.listing === null);
    if (done && !st.running) return ev;
  }
  throw new Error(`${kind} did not finish`);
}

const chosen = (ev: Event[]) => {
  const d = ev.filter((e) => e.kind === "decision").at(-1);
  return d && d.kind === "decision" ? d.listing : null;
};

test("group gift: the present fits everyone's secret share, and nobody's budget is said", async () => {
  const ev = await run("gift", "bola");
  const session = ev.find((e) => e.kind === "session");
  assert.ok(session && session.kind === "session" && session.usecase === "gift");
  const g = chosen(ev);
  assert.ok(g, "a gift was chosen");
  for (const p of PEOPLE) assert.ok(fits(OTHER_RULES[p].gift!, g!), `${p} can chip in for ${g!.id}`);
  assert.equal(g!.id, "plant-club");
  const said = JSON.stringify(ev.filter((e) => e.kind === "chat" || e.kind === "decision" || e.kind === "record"));
  for (const secret of ["£60", "£50 a", "£90", "Ibadan", "Halo", "stipend"]) assert.ok(!said.includes(secret), `public log has ${secret}`);
  const box = ((await (await fetch(`${fabric.url}/fabric/box`)).json()) as { folder: string; name: string }[]).filter((f) => f.folder === "f_shared").map((f) => f.name);
  assert.ok(box.some((n) => n.startsWith("Group gift ")), "agreed gift saved to the shared Box folder");
});

test("meeting time: an hour nobody is busy, and no reason for a busy hour is ever said", async () => {
  const ev = await run("meeting", "chidi");
  const t = chosen(ev);
  assert.ok(t, "a time was chosen");
  for (const p of PEOPLE) assert.ok(!OTHER_RULES[p].meeting!.dealbreakers.includes(t!.area), `${p} is free at ${t!.id}`);
  assert.equal(t!.id, "thu-eve");
  const firstVote = ev.find((e) => e.kind === "vote" && e.phase === "A");
  assert.ok(firstVote && firstVote.kind === "vote" && firstVote.everyone!.every((x) => !x), "no time in the first batch works for all three");
  const said = JSON.stringify(ev).toLowerCase();
  for (const secret of ["hospital", "interview", "therapy", "counsellor", "scan"]) assert.ok(!said.includes(secret), `public log has ${secret}`);
});

test("each owner's rules for one use case do not touch the others", async () => {
  const s = await owner("ada", "state");
  assert.equal(s.status, 200);
  assert.equal(s.body.rules.flat.maxShare, 720);
  assert.equal(s.body.rules.gift.maxShare, 60);
  assert.deepEqual(s.body.rules.meeting.dealbreakers, OTHER_RULES.ada.meeting!.dealbreakers);
  assert.equal(s.body.kinds.length, Object.keys(USE_CASES).length);
});

test("the audit replays a gift decision from the sealed checkpoint", async () => {
  await run("gift");
  const r = await owner("ada", "audit", { target: "bola" });
  assert.equal(r.status, 200);
  assert.equal(r.body.result, "PASS");
});

const drop = (folder: string, name: string, content: string) =>
  fetch(`${fabric.url}/fabric/box`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ folder, name, content }) });

test("an idea saved in the shared Box folder starts a decision with it on the table", async () => {
  await owner("bola", "ideas", {});
  assert.equal((await drop("f_shared", "gift idea pottery.txt", "Kind: gift\nWhat: A pottery class for two\nCost: £135\nTags: experience, art")).status, 201);
  const r = await owner("bola", "ideas", {});
  assert.match(r.body.result, /started gift/);
  for (let i = 0; i < 300; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const st = await (await fetch(`${fabric.agentUrl("bola")}/window/state`)).json();
    const ev: Event[] = st.events;
    if (!st.running && ev.some((e) => e.kind === "record" && e.what === "pinecone")) {
      assert.ok(ev.some((e) => e.kind === "status" && /gift idea pottery\.txt/.test(e.text)), "the board says which file started it");
      assert.ok(JSON.stringify(ev).includes("idea-a-pottery-class-for-two"), "the idea is on the table");
      assert.equal((await owner("bola", "ideas", {})).body.result, "nothing new", "each idea starts one decision only");
      return;
    }
  }
  assert.fail("the idea decision did not finish");
});

test("rules can come from a rules file in the owner's own Box folder", async () => {
  await drop("f_chidi", "rules.txt", "# Group gift\nat most £40, no alcohol\n\n# Meeting time\nI'm busy on tuesday morning and friday afternoon");
  const r = await owner("chidi", "boxrules", {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.rules.gift.maxShare, 40);
  assert.ok(r.body.rules.gift.dealbreakers.includes("alcohol"));
  assert.ok(r.body.rules.meeting.dealbreakers.includes("tue-am") && r.body.rules.meeting.dealbreakers.includes("fri-pm"));
  assert.equal((await owner("ada", "boxrules", {})).status, 404, "no rules file, nothing made up");
});
