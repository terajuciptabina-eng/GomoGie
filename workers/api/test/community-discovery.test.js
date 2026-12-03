import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const migration = await readFile(new URL("../sql/0053_community_discovery_categories.sql", import.meta.url), "utf8");
const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");

test("community discovery supports validated categories and stable sort modes", () => {
  assert.ok(migration.includes("ADD COLUMN category TEXT NOT NULL DEFAULT 'General'"));
  assert.ok(worker.includes('url.searchParams.get("category")'));
  assert.ok(worker.includes('url.searchParams.get("sort") === "newest"'));
  assert.ok(worker.includes("validCategories"));
  assert.ok(worker.includes("category:c.category||"));
});

test("community directory exposes category and sort controls", () => {
  assert.ok(frontend.includes("communityCategoryFilter"));
  assert.ok(frontend.includes("communitySort"));
  assert.ok(frontend.includes("community-category-chip"));
});
