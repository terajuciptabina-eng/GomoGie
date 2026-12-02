import test from "node:test";
import assert from "node:assert/strict";
import { normalizeGroupTitle } from "../src/index.js";

test("group titles are stored as trimmed strings, not validation booleans", () => {
  assert.equal(normalizeGroupTitle("Family"), "Family");
  assert.equal(normalizeGroupTitle("  Family  "), "Family");
});

test("group title validation rejects empty, non-string and overlong values", () => {
  assert.equal(normalizeGroupTitle(""), null);
  assert.equal(normalizeGroupTitle("   "), null);
  assert.equal(normalizeGroupTitle(true), null);
  assert.equal(normalizeGroupTitle(123), null);
  assert.equal(normalizeGroupTitle("x".repeat(61)), null);
  assert.equal(normalizeGroupTitle("x".repeat(60)), "x".repeat(60));
});
