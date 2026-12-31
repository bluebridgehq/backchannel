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
