import test from "node:test";
import assert from "node:assert/strict";
import { bandFor, photoProblem, sortForFollowUp, statusOf } from "../web/cases.js";

const now = Date.parse("2027-01-20T10:00:00Z");
const ago = (d) => new Date(now - d * 864e5).toISOString();
const c = (id, result, days, extra = {}) => ({ id, result, created_at: ago(days), referred: result === "red", ...extra });
const key = (x, all = [x], ev = []) => statusOf(x, all, ev, now).key;

test("score limits", () => {
  const l = { amber_from: 0.3, red_from: 0.7 };
  assert.deepEqual([0.29, 0.3, 0.69, 0.7].map((s) => bandFor(s, l)), ["green", "amber", "amber", "red"]);
});
test("referral becomes overdue on day 7 and closes only when seen", () => {
  assert.equal(key(c("a", "red", 6)), "waiting");
  assert.equal(key(c("a", "red", 7)), "overdue");
  assert.equal(key(c("a", "red", 9), undefined, [{ case_id: "a", type: "reason", value: "cost" }]), "overdue");
  assert.equal(key(c("a", "red", 9), undefined, [{ case_id: "a", type: "seen" }]), "seen");
  assert.equal(key(c("a", "red", 9), undefined, [{ case_id: "b", type: "seen" }]), "overdue");
});
test("a worried health worker can refer a green result", () => assert.equal(key(c("a", "green", 8, { referred: true })), "overdue"));
test("amber needs a second check after 14 days", () => {
  const a = c("a", "amber", 14);
  assert.equal(key(c("a", "amber", 13)), "planned");
  assert.equal(key(a), "recheck");
  assert.equal(key(a, [a, c("b", "green", 0, { previous_id: "a" })]), "done");
});
test("overdue first, oldest first", () => {
  const all = [c("g", "green", 30), c("w", "red", 1), c("o1", "red", 8), c("o2", "red", 12)];
  assert.deepEqual(sortForFollowUp(all, [], now).map((r) => r.case.id), ["o2", "o1", "w", "g"]);
});
test("photo check", () => {
  const limits = { min_brightness: 40, max_brightness: 225, min_sharpness: 5 };
  const img = (f) => Uint8ClampedArray.from({ length: 32 * 32 * 4 }, (_, i) => f(Math.floor(i / 4)));
  assert.match(photoProblem(img(() => 5), 32, limits), /dark/);
  assert.match(photoProblem(img(() => 250), 32, limits), /bright/);
  assert.match(photoProblem(img(() => 120), 32, limits), /blurred/);
  assert.equal(photoProblem(img((p) => (p % 2 ? 80 : 160)), 32, limits), null);
});
test("status text is a plain sentence", () => {
  const text = (x) => statusOf(x, [x], [], now).text;
  assert.deepEqual([0, 6, 7, 8, 12].map((d) => text(c("a", "red", d))),
    ["7 days left to see a doctor", "1 day left to see a doctor", "Must see a doctor today", "1 day late to see a doctor", "5 days late to see a doctor"]);
  assert.deepEqual([13, 14, 15].map((d) => text(c("a", "amber", d))), ["New photo needed in 1 day", "New photo needed today", "New photo is 1 day late"]);
});
