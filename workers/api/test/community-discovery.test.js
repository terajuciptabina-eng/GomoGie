import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const migration = await readFile(new URL("../sql/0053_community_discovery_categories.sql", import.meta.url), "utf8");
const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");

test("community discovery supports validated categories and stable sort modes", () => {
  assert.match(migration, /ADD COLUMN category TEXT NOT NULL DEFAULT 'General'/);
  assert.match(worker, /url.searchParams.get("category")/);
  assert.match(worker, /url.searchParams.get("sort") === "newest"/);
  assert.match(worker, /validCategories/);
  assert.match(worker, /category:s*c.category/);
});

test("community directory exposes category and sort controls", () => {
  assert.match(frontend, /communityCategoryFilter/);
  assert.match(frontend, /communitySort/);
  assert.match(frontend, /data-community-category/);
});
