import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const conference = readFileSync(new URL("../conference.html", import.meta.url), "utf8");

test("starting screen share automatically opens the presentation in presenter focus", () => {
  assert.match(conference, /addTile\("screen","Your presentation",display,true,true\);setMaximizedTile\("screen"\)/);
  assert.match(conference, /body\.presenter-focus \.tile\.presenter-primary/);
});

test("presenter focus can be restored from the global and per-tile controls", () => {
  assert.match(conference, /id="focusViewBtn"/);
  assert.match(conference, /setMaximizedTile\(state\.maximizedTileId===id\?null:id\)/);
  assert.match(conference, /setMaximizedTile\(state\.maximizedTileId\?null:/);
  assert.match(conference, /button\.textContent=active\?"Restore view":"Maximise"/);
});

test("stopping screen share restores the meeting gallery when the shared screen was focused", () => {
  assert.match(conference, /if\(state\.maximizedTileId==="screen"\)setMaximizedTile\(null\)/);
});

test("presenter focus hides side panels and keeps meeting controls accessible", () => {
  assert.match(conference, /body\.presenter-focus \.top,body\.presenter-focus \.toolbar,body\.presenter-focus \.notice,body\.presenter-focus \.side\{display:none!important\}/);
  assert.match(conference, /body\.presenter-focus \.controls\{position:fixed/);
});
