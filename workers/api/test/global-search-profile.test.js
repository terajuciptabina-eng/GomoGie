import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");

test("global search opens the selected result account, not the signed-in user's fallback profile", () => {
  assert.ok(frontend.includes('const person=globalSearchState.people.find(item=>String(item.id)===String(b.dataset.searchProfile))'));
  assert.ok(frontend.includes('const profileAccount={id:String(person.id),handle:String(person.username||""),username:String(person.username||"")'));
  assert.ok(frontend.includes('const accountIndex=accounts.findIndex(item=>String(item.id)===profileAccount.id)'));
  assert.ok(frontend.includes('selectedProfileId=profileAccount.id;profileTab="posts";editingProfile=false;profileDraft={};active="profile";render()'));
  assert.ok(frontend.includes('const a=selectedProfileId?accounts.find(x=>String(x.id)===String(selectedProfileId)):(currentUser&&accounts.find(x=>String(x.id)===String(currentUser.id)))'));
});
