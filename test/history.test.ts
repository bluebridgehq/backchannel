import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openStore } from "../src/agent/store.ts";
import type { Event } from "../src/shared/types.ts";

const session = (id: string, at: number) => ({ kind: "session", session: id, usecase: "gift", goal: "g", people: ["ada"], convener: "ada", roles: {}, at }) as Event;

test("a new decision keeps the last one in history", () => {
  const s = openStore(mkdtempSync(join(tmpdir(), "bc-hist-")));
  s.append(session("sone", 1));
  s.append({ kind: "status", from: "ada", text: "hi", at: 2 } as Event);
  s.reset();
  s.append(session("stwo", 3));
  s.reset();
  s.append(session("sthree", 4));
  assert.equal(s.events().length, 1);
  assert.deepEqual(s.history().map((ev) => (ev[0] as { session: string }).session), ["stwo", "sone"]);
  assert.equal(s.past("sone")?.length, 2);
  assert.equal(s.past("../x"), null);
  assert.equal(s.past("snope"), null);
});
