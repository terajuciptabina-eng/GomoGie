import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const migration = await readFile(new URL("../sql/0061_post_playlist_attachments.sql", import.meta.url), "utf8");

test("Feed playlist attachments are resolved only from verified Public playlist ownership", () => {
  assert.match(worker, /async function resolvePublicMusicPlaylist\(env,shareToken\)/);
  assert.match(worker, /pp\.visibility='public'/);
  assert.match(worker, /po\.ownership_status='verified'/);
  assert.match(worker, /pp\.share_token=\?/);
  assert.match(worker, /input\?\.music\?\.type==="playlist"/);
  assert.match(worker, /postPlaylist\|\|postMusic/);
  assert.match(worker, /!input\.content\.trim\(\) && !requestedMedia\.length && !input\.music/);
});

test("Playlist attachment metadata is additive and preserves existing track rows", () => {
  for (const column of ["music_type", "playlist_share_token", "playlist_title", "playlist_owner_username", "playlist_cover_url", "playlist_track_count"]) {
    assert.match(migration, new RegExp("ADD COLUMN "+column));
  }
  assert.match(migration, /DEFAULT 'track'/);
  assert.match(worker, /playlist_share_token,playlist_title,playlist_owner_username,playlist_cover_url,playlist_track_count/);
});

test("Feed and post detail return the embedded playlist reference", () => {
  assert.ok(worker.includes("music: postMusicPayload(musicByPost.get(row.id) || null)"));
  assert.ok(worker.includes("music:postMusicPayload(musicRow)"));
  assert.ok((worker.match(/music_type,playlist_share_token/g)||[]).length>=3,"Home, profile and mention feeds must select playlist metadata");
});
