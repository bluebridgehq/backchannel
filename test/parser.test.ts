import { test } from "node:test";
import assert from "node:assert/strict";
import { heuristic, parseIcs } from "../src/agent/parser.ts";
import { toIcs, SEED } from "../src/sim/demo.ts";

test("reads an .ics export, including TZID times and folded lines", () => {
  const ics = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "DTSTART;TZID=Africa/Lagos:20270105T113000",
    "DTEND;TZID=Africa/Lagos:20270105T130000",
    "SUMMARY:Final interview at North",
    " wind Bank",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "DTSTART;VALUE=DATE:20270101",
    "SUMMARY:Holiday",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const busy = parseIcs(ics);
  assert.equal(busy.length, 1);
  assert.equal(busy[0].start, "2027-01-05T10:30:00.000Z");
  assert.equal(busy[0].what, "Final interview at Northwind Bank");
});

test("a seeded calendar survives the round trip", () => {
  const busy = parseIcs(toIcs(SEED.ada.constraints.busy));
  assert.equal(busy.length, SEED.ada.constraints.busy.length);
});

test("reads rules the way people say them", () => {
  const c = heuristic("I'm in London, I work 8am to 4pm, no Fridays, I prefer mornings. Never mention Halden to anyone.");
  assert.equal(c.timezone, "Europe/London");
  assert.equal(c.workStart, 8);
  assert.equal(c.workEnd, 16);
  assert.deepEqual(c.avoidDays, ["fri"]);
  assert.equal(c.prefer.morning, 2);
  assert.ok(c.secretWords.includes("Halden"));
});
