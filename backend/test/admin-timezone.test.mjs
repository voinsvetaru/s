import test from "node:test";
import assert from "node:assert/strict";
import { dateTimeMoscow, dateTimeLocalMoscow } from "../../assets/js/server-workspace.js";

test("datetime-local input becomes an explicit Moscow-offset timestamp", () => {
  assert.equal(dateTimeMoscow("2026-12-16T18:30"), "2026-12-16T18:30:00+03:00");
});

test("datetime-local input with seconds is kept on Moscow wall time", () => {
  assert.equal(dateTimeMoscow("2026-12-16T18:30:00"), "2026-12-16T18:30:00+03:00");
});

test("UTC timestamp is rendered as Moscow date and time independently of host timezone", () => {
  assert.equal(dateTimeLocalMoscow("2026-12-16T15:30:00.000Z"), "2026-12-16T18:30");
});

test("timestamp with another offset is normalized to Moscow local date and time", () => {
  assert.equal(dateTimeLocalMoscow("2026-12-16T10:00:00-05:00"), "2026-12-16T18:00");
});

test("empty or invalid timestamps render as empty value", () => {
  assert.equal(dateTimeLocalMoscow(null), "");
  assert.equal(dateTimeLocalMoscow("not-a-date"), "");
});
