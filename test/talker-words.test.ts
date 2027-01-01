import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPrompt, echoes, nameOf, stocky, tidy, usedWords } from "../src/agent/talker.ts";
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

test("a line that copies an earlier one is spotted, and a new point is not", () => {
  const said = [{ text: "Maisonette by the market has a garden for quiet mornings. Flat above a bakery offers a balcony for fresh air after work." }];
  assert.equal(echoes("Maisonette by the market has a garden for quiet mornings. Flat above a bakery offers a balcony for fresh air after work.", said), true);
  assert.equal(echoes("The maisonette has a garden for quiet mornings, and the bakery flat a balcony after work.", said), true);
  assert.equal(echoes("Maisonette by the market is two minutes from the tube, handy on a rainy day.", said), false);
  const bola = [{ text: "Maisonette by the market it is then, garden space means we can grow herbs while cooking for friends." }];
  assert.equal(echoes("Maisonette by the market it is then, garden space means we can grow herbs while cooking for friends. At least the herbs won't complain about the tube noise.", bola), true);
  assert.equal(echoes("Maisonette by the market it is, and the landlord wants an answer by Friday.", bola), false);
});

test("stock words are spotted as whole words only", () => {
  assert.equal(stocky("The book bundle feels like a cozy surprise."), true);
  assert.equal(stocky("Just quiet joy for her reading nook."), true);
  assert.equal(stocky("Perfect for her tidy flat."), true);
  assert.equal(stocky("The plant club arrives every four weeks, no setup."), false);
  assert.equal(stocky("It has a perfectly normal kitchen."), false);
});
