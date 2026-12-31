import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFabric, type Fabric } from "../src/sim/fabric.ts";
import { demoOptions, seed, scriptedChat, SEED } from "../src/sim/demo.ts";
import { blankIds, readSecrets, visitorRules } from "../src/agent/beada.ts";

test("record and file ids are not read as numbers", () => {
  assert.equal(blankIds("Saved (file file_5a7ed6f756), checkpoint record-smyc5q4db0761."), "Saved (file an id), checkpoint record-an id.");
  assert.equal(blankIds("£760 a month for 12 months"), "£760 a month for 12 months");
});

test("the visitor's choices are checked", () => {
  assert.equal(typeof readSecrets("flat", { cap: 300, no: "basement" }), "string");
  assert.equal(typeof readSecrets("flat", { cap: 700, no: "garden-shed" }), "string");
  assert.equal(typeof readSecrets("flat", { cap: 700, no: "basement", word: "<script>" }), "string");
  assert.equal(typeof readSecrets("flat", { cap: 700, no: "basement", word: "Walthamstow" }), "string", "a word already on the table is refused");
  assert.equal(typeof readSecrets("flat", { cap: 700, no: "basement", word: "Quiet panic" }), "string", "a part already on the table is refused too");
  assert.deepEqual(readSecrets("flat", { cap: "640", no: "basement", word: " Monzo  overdraft " }), { cap: 640, no: "basement", noLabel: "A basement flat", word: "Monzo overdraft" });
  assert.deepEqual(readSecrets("meeting", { no: "thu-pm" }), { no: "thu-pm", noLabel: "Thursday 2pm" });
  const r = visitorRules(SEED.ada.constraints, { cap: 640, no: "croydon", noLabel: "Croydon", word: "Monzo overdraft" });
  assert.equal(r.maxShare, 640);
  assert.deepEqual(r.dealbreakers, ["croydon"]);
  assert.ok(r.secretWords.includes("Monzo overdraft") && r.secretWords.includes("St Aldric's"));
});

let fabric: Fabric;
let root = "";
before(async () => {
  root = mkdtempSync(join(tmpdir(), "bc-beada-"));
  fabric = await startFabric(demoOptions(root, { port: 7796, quiet: true, chat: async (req) => scriptedChat(req) }));
  await seed(fabric.agentUrl);
});
after(async () => fabric?.close());

const demo = (body?: unknown) =>
  fetch(`${fabric.agentUrl("ada")}/window/demo`, { method: "POST", headers: { "x-demo": "1", "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }).then(async (r) => ({ status: r.status, body: await r.json() }));

test("be Ada: the run uses the visitor's secrets, none of them reach the record, and Ada's rules come back", async () => {
  const bad = await demo({ be: { cap: 50, no: "basement" } });
  assert.equal(bad.status, 400, "a bad limit takes no demo slot");
  const r = await demo({ be: { cap: 760, no: "croydon", word: "Monzo overdraft" } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.ok(r.body.token);
  let res: { result: { secrets: { found: string[] }[]; searched: { lines: number; prompts: number }; chosen: string | null } | null } = { result: null };
  for (let i = 0; i < 300 && !res.result; i++) {
    await new Promise((x) => setTimeout(x, 100));
    res = await (await fetch(`${fabric.agentUrl("ada")}/window/demo?token=${r.body.token}`)).json();
  }
  assert.ok(res.result, "the search ran");
  assert.equal(res.result.secrets.length, 3);
  for (const s of res.result.secrets) assert.deepEqual(s.found, []);
  assert.ok(res.result.searched.lines > 10 && res.result.searched.prompts > 0);
  assert.equal((await (await fetch(`${fabric.agentUrl("ada")}/window/demo?token=wrong`)).json()).result, null, "only the visitor sees it");
  const vault = JSON.parse(readFileSync(join(root, "sprites", "ada", "vault.json"), "utf8"));
  assert.equal(vault.constraints.maxShare, SEED.ada.constraints.maxShare, "Ada's demo budget is back");
  assert.deepEqual(vault.constraints.dealbreakers, SEED.ada.constraints.dealbreakers);
  assert.ok(!vault.constraints.secretWords.includes("Monzo overdraft"));
  const pub = JSON.stringify((await (await fetch(`${fabric.agentUrl("ada")}/window/state`)).json()).events);
  assert.ok(!/monzo/i.test(pub));
});
