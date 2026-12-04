import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");

test("global search does not fall back to the signed-in user's profile when opening another member", () => {
  const profileStart=frontend.indexOf("function profile(){");
  const profileEnd=frontend.indexOf("function ",profileStart+20);
  const profileRenderer=frontend.slice(profileStart,profileEnd);
  assert.ok(profileRenderer.includes('const a=selectedProfileId?accounts.find(x=>String(x.id)===String(selectedProfileId))'));
  assert.ok(!profileRenderer.includes('||(currentUser&&accounts.find(x=>String(x.id)===String(currentUser.id)))'));
});
test("global search fetches and validates the selected profile before navigating",()=>{
 const start=frontend.indexOf('view.querySelectorAll("[data-search-profile]").forEach');
 const end=frontend.indexOf('view.querySelectorAll("[data-search-post]")',start);
 const handler=frontend.slice(start,end);
 assert.ok(handler.includes('apiRequest("/v1/users/"+encodeURIComponent(username)+"/profile",{cacheTtlMs:0})'));
 assert.ok(handler.includes('String(payload.profile.id)!==String(person.id)'));
 assert.ok(handler.includes('profilePostsByUser.set(id,normalizeApiFeedItems(payload.items)'));
 assert.ok(handler.includes('profileDataLoaded.add(id)'));
 assert.ok(handler.includes('selectedProfileId=id;profileTab="posts";editingProfile=false;profileDraft={};active="profile";render()'));
 assert.ok(handler.includes('showGomoNotice(error.message||"Unable to load this member profile. Please try again.")'));
});
