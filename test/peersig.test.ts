import assert from "node:assert/strict";
import { test } from "node:test";
import { author, checker, newPeerKey, parsePubs, signer } from "../src/shared/peersig.ts";
import type { Event } from "../src/shared/types.ts";

const ada = newPeerKey(), bola = newPeerKey(), stranger = newPeerKey();
const pubs = parsePubs(`ada:${ada.pub},bola:${bola.pub}`);

test("a signed peer message is accepted once", () => {
  const check = checker(pubs);
  const body = JSON.stringify({ kind: "status", from: "ada", text: "hi", at: 1 });
  const h = signer("ada", ada.secret)("event", body);
  assert.equal(check(h, "event", body), "ada");
  assert.throws(() => check(h, "event", body), /replayed/);
});

test("changed, unsigned, or stranger messages are refused", () => {
  const check = checker(pubs);
  const body = JSON.stringify({ x: 1 });
  const h = signer("ada", ada.secret)("event", body);
  assert.throws(() => check(h, "event", JSON.stringify({ x: 2 })), /bad signature/);
  assert.throws(() => check(signer("ada", ada.secret)("event", body), "share", body), /bad signature/);
  assert.throws(() => check({}, "event", body), /unknown sender/);
  assert.throws(() => check(signer("ada", stranger.secret)("event", body), "event", body), /bad signature/);
  assert.throws(() => check(signer("carol", stranger.secret)("event", body), "event", body), /unknown sender/);
  assert.throws(() => check({ ...signer("ada", ada.secret)("event", body), "x-bc-ts": String(Date.now() - 600_000) }, "event", body), /too old|bad signature/);
});

test("events name who they come from", () => {
  const chat = { kind: "chat", msg: { from: "ada", text: "x", at: 1 } } as Event;
  assert.equal(author(chat, "bola"), "ada");
  assert.equal(author({ kind: "decision", listing: null, why: "", at: 1 } as Event, "bola"), "bola");
  assert.equal(author({ kind: "attack", attack: {} } as unknown as Event, "bola"), null);
});
