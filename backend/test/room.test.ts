// The demo server's room rule: node --test test/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { roomPlan } from "../src/room.ts";

const MB = 1_000_000;
const base = { demos: 100, maxDemos: 500, size: 10 * MB, maxSize: 500 * MB, mark: 0 };

test("room: nothing to do below 80%", () => {
  assert.deepEqual(roomPlan(base), { remove: 0, mark: 0 });
  assert.deepEqual(roomPlan({ ...base, demos: 400, size: 400 * MB }), { remove: 0, mark: 0 }, "exactly 80% is fine");
});

test("room: past 80% of the demos, the oldest go back to 70%", () => {
  assert.equal(roomPlan({ ...base, demos: 401 }).remove, 51);
  assert.equal(roomPlan({ ...base, demos: 500 }).remove, 150);
  assert.equal(roomPlan({ ...base, demos: 9, maxDemos: 10 }).remove, 2);
});

test("room: past 80% of the database, the share of demos that brings it to 70% goes, once", () => {
  const first = roomPlan({ ...base, demos: 200, size: 450 * MB });
  assert.deepEqual(first, { remove: Math.ceil((200 * (450 - 350)) / 450), mark: 450 * MB });
  // The file doesn't shrink after the deletes: the same size again does nothing.
  assert.deepEqual(roomPlan({ ...base, demos: 156, size: 450 * MB, mark: first.mark }), { remove: 0, mark: first.mark });
  // It grew past the mark: the freed space is used up, so the next share goes.
  const again = roomPlan({ ...base, demos: 180, size: 460 * MB, mark: first.mark });
  assert.equal(again.mark, 460 * MB);
  assert.ok(again.remove > 0);
});

test("room: the bigger of the two rules wins; a smaller file (compacted) starts over", () => {
  const both = roomPlan({ ...base, demos: 480, size: 450 * MB });
  assert.equal(both.remove, Math.max(480 - 350, Math.ceil((480 * 100) / 450)));
  assert.deepEqual(roomPlan({ ...base, size: 300 * MB, mark: 450 * MB }), { remove: 0, mark: 0 });
});

test("room: an empty server has nothing to remove", () => {
  assert.deepEqual(roomPlan({ ...base, demos: 0, size: 450 * MB }), { remove: 0, mark: 0 });
});
