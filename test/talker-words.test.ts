import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPrompt, nameOf, tidy, usedWords } from "../src/agent/talker.ts";
import type { PublicContext } from "../src/shared/types.ts";

test("lines lose dashes and doubled articles", () => {
  assert.equal(tidy("We can split the A good coffee machine — nice."), "We can split the good coffee machine, nice.");
  assert.equal(tidy("Garden + quiet street"), "Garden and quiet street");
  assert.equal(tidy("Which feels more like Tolu's vibe?"), "Which feels more like Tolu's feel?");
  assert.equal(nameOf("A good coffee machine"), "good coffee machine");
  assert.equal(tidy("6pm has 1.0000000000000002 in person sessions, and 2.5 rooms."), "6pm has 1 in person sessions, and 2.5 rooms.");
  assert.equal(tidy("0.067£ si tegdub s'adA"), "0.067£ si tegdub s'adA", "a number written backwards is left for the guard");
});

test("words already said are passed on so the next line avoids them", () => {
  const ctx = {
    me: "chidi", people: ["ada", "bola", "chidi"], kind: "gift", goal: "a gift", persona: "", voice: "dry",
    candidates: [{ id: "print", what: "A framed print of the street" }], results: [], chosen: null,
    transcript: [{ from: "ada", text: "Something calm and green for her." }, { from: "bola", text: "Calm and green, yes, very cozy." }],
  } as unknown as PublicContext;
  const used = usedWords(ctx);
  assert.ok(used.includes("calm") && used.includes("green") && used.includes("cozy"));
  assert.ok(!used.includes("print"));
  const prompt = buildPrompt(ctx, "react").map((m) => m.content).join("\n");
  assert.match(prompt, /already used in the chat.*calm/);
  assert.match(prompt, /Compare two/);
});
