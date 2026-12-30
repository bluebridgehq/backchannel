import { test } from "node:test";
import assert from "node:assert/strict";
import { talk } from "../src/agent/talker.ts";
import type { PublicContext } from "../src/shared/types.ts";

const ctx: PublicContext = {
  me: "ada",
  persona: "",
  goal: "Partnership kickoff, 60 minutes",
  people: ["ada", "bola", "chidi"],
  transcript: [],
  candidates: [{ id: "wed-06-1300", when: "Wed 6 Jan, 14:00" }],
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

test("only slot ids on the table are kept as suggestions", async () => {
  const r = await talk(ctx, "react", async () => '{"text":"Wednesday looks good to me.","suggest":["wed-06-1300","tue-05-1000"]}');
  assert.equal(r.text, "Wednesday looks good to me.");
  assert.deepEqual(r.suggest, ["wed-06-1300"]);
});
