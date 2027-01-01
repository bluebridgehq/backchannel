import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPrompt, talk } from "../src/agent/talker.ts";
import type { PublicContext } from "../src/shared/types.ts";

const ctx: PublicContext = {
  me: "ada",
  persona: "",
  goal: "A three bed flat in London",
  people: ["ada", "bola", "chidi"],
  transcript: [],
  candidates: [{ id: "walthamstow-maisonette", what: "Maisonette by the market, Walthamstow: £2,070 a month (£690 each), garden" }],
  results: [],
  chosen: null,
};

test("a busy model still gives a neutral line", async () => {
  const r = await talk(ctx, "open", async () => {
    throw new Error("model 429: rate limited");
  });
  assert.ok(r.text.length > 0);
  assert.doesNotMatch(r.text, /429|rate|model/i);
  assert.deepEqual(r.suggest, []);
});

test("only listing ids on the table are kept as suggestions", async () => {
  const r = await talk(ctx, "react", async () => '{"text":"The Walthamstow garden looks lovely.","suggest":["walthamstow-maisonette","shoreditch-top"]}');
  assert.equal(r.text, "The Walthamstow garden looks lovely.");
  assert.deepEqual(r.suggest, ["walthamstow-maisonette"]);
});

test("each assistant is told how its owner wants it to talk", () => {
  const sys = buildPrompt({ ...ctx, voice: "Calm and brief, a little dry" }, "open")[0].content;
  assert.match(sys, /How you talk: Calm and brief, a little dry/);
  assert.match(buildPrompt(ctx, "open")[0].content, /How you talk: plain and friendly/);
});

test("a reply with no usable text goes to the backup model", async () => {
  const { makeClients } = await import("../src/agent/connectors.ts");
  const asked: string[] = [];
  const reply = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
  const pf = { gateway: async (_p: string, conn: string) => (asked.push(conn), reply(conn === "first" ? '{"text":"","suggest":[]}' : '{"text":"The garden flat, then?","suggest":[]}')) };
  const env = { BC_CONN_LLM: "first", BC_LLM_MODEL: "m1", BC_CONN_LLM_BACKUP: "second", BC_LLM_BACKUP_MODEL: "m2" };
  const { chat } = makeClients(pf as never, env);
  const r = await talk(ctx, "open", chat);
  assert.deepEqual(asked, ["first", "second"]);
  assert.equal(r.text, "The garden flat, then?");
});

test("when no model gives a usable line, the three assistants still say different things", async () => {
  const lines = new Set<string>();
  for (const me of ctx.people) lines.add((await talk({ ...ctx, me }, "react", async () => "{}")).text);
  assert.equal(lines.size, 3);
  assert.doesNotMatch([...lines].join(" "), /text\s*:/);
});

test("once votes are in, an option that does not work for everyone is never pointed at", async () => {
  const voted: PublicContext = {
    ...ctx,
    candidates: [...ctx.candidates, { id: "brixton-terrace", what: "Terrace with a garden, Brixton" }],
    results: [{ id: "walthamstow-maisonette", everyone: true }, { id: "brixton-terrace", everyone: false }],
  };
  const r = await talk(voted, "react", async () => '{"text":"Walthamstow it is.","suggest":["brixton-terrace","walthamstow-maisonette"]}');
  assert.deepEqual(r.suggest, ["walthamstow-maisonette"]);
  const sys = buildPrompt({ ...voted, persona: "A PhD student, home a lot" }, "react");
  assert.match(sys[0].content, /first person/);
  assert.match(sys[0].content, /Do not recite it/);
  assert.match(sys[1].content, /never praise, suggest or bring back one that does not/);
});

test("after the vote the model is told, by name, only the options that work for everyone", () => {
  const voted: PublicContext = {
    ...ctx,
    candidates: [...ctx.candidates, { id: "brixton-terrace", what: "Terrace with a garden, Brixton: £2,550 a month" }],
    results: [{ id: "walthamstow-maisonette", everyone: true }, { id: "brixton-terrace", everyone: false }],
  };
  const [sys, user] = buildPrompt(voted, "react");
  assert.match(user.content, /and no others: Maisonette by the market\./);
  assert.doesNotMatch(user.content, /and no others:.*Terrace/);
  assert.match(sys.content, /Ids go only in suggest, not in text/);
  // The example names a real option, so no "no" word may share its sentence, or a visitor's dealbreaker would look leaked.
  const example = sys.content.split(/(?<=[.!?])\s+/).find((t) => t.includes('(like "'));
  assert.ok(example);
  assert.doesNotMatch(example, /\b(never|not|no|won't|can't|rules? out)\b/i);
});

test("the three openers get different options and different angles", async () => {
  const four: PublicContext = {
    ...ctx,
    candidates: ["a", "b", "c", "d"].map((id) => ({ id, what: `Option ${id}` })),
  };
  const tasks = ctx.people.map((me) => buildPrompt({ ...four, me }, "open")[1].content.split("\n").at(-1));
  assert.equal(new Set(tasks).size, 3);
  assert.match(tasks[0]!, /at no others: a, d\./);
  assert.match(tasks[1]!, /at no others: b\./);
  const r = await talk({ ...four, me: "bola" }, "open", async () => '{"text":"Which of these would Tolu use most?","suggest":["a","b"]}');
  assert.deepEqual(r.suggest, ["b"]);
});

test("a busy first model is asked again after a short wait before the backup is used", async () => {
  process.env.BC_RETRY_SCALE = "0";
  const { makeClients } = await import("../src/agent/connectors.ts?retry");
  const asked: string[] = [];
  let busy = 1;
  const pf = {
    gateway: async (_p: string, conn: string) => {
      asked.push(conn);
      if (conn === "first" && busy-- > 0) return new Response('{"error":"Too many concurrent requests"}', { status: 429, headers: { "retry-after": "1" } });
      return new Response(JSON.stringify({ choices: [{ message: { content: `{"text":"From ${conn}.","suggest":[]}` } }] }), { status: 200 });
    },
  };
  const { chat } = makeClients(pf as never, { BC_CONN_LLM: "first", BC_LLM_MODEL: "m1", BC_CONN_LLM_BACKUP: "second", BC_LLM_BACKUP_MODEL: "m2" });
  const r = await talk(ctx, "open", chat);
  assert.deepEqual(asked, ["first", "first"]);
  assert.equal(r.text, "From first.");
});

test("an option id written in a chat line is swapped for its plain name", async () => {
  const two: PublicContext = {
    ...ctx,
    candidates: [
      { id: "peckham-bakery", what: "Flat above a bakery, Peckham: £2,100 a month" },
      { id: "stratford-lower", what: "Lower ground flat, Stratford: £1,890 a month" },
      { id: "thu-eve", what: "Thursday 6pm, Thursday, in person" },
    ],
  };
  const r = await talk(two, "open", async () => '{"text":"Stratford-Lower is quiet, Peckham-bakery has a balcony, and thu-eve suits me. Peckham itself is lovely.","suggest":[]}');
  assert.equal(r.text, "Lower ground flat is quiet, Flat above a bakery has a balcony, and Thursday 6pm suits me. Peckham itself is lovely.");
});
