import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const migration = await readFile(new URL("../sql/0061_post_playlist_attachments.sql", import.meta.url), "utf8");
const workflow = await readFile(new URL("../../../.github/workflows/cloudflare-worker.yml", import.meta.url), "utf8");
const workerCheckWorkflow = await readFile(new URL("../../../.github/workflows/worker-check.yml", import.meta.url), "utf8");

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

test("Production applies the playlist attachment schema before deploying the Worker", () => {
  const migrationStep = workflow.indexOf("Apply Feed embedded Public playlist attachment schema");
  const deployStep = workflow.indexOf("Deploy Worker before checking existing Push keys");
  assert.ok(migrationStep >= 0 && deployStep > migrationStep);
  assert.match(workflow, /sql\/0061_post_playlist_attachments\.sql/);
  assert.match(workflow, /playlist_music_schema_state/);
});

test("Worker check applies playlist attachment metadata before deploying", () => {
  const migrationStep = workerCheckWorkflow.indexOf("Apply Feed embedded Public playlist attachment schema");
  const deployStep = workerCheckWorkflow.indexOf("Deploy Worker to Cloudflare");
  assert.ok(migrationStep >= 0 && deployStep > migrationStep);
  assert.match(workerCheckWorkflow, /sql\/0061_post_playlist_attachments\.sql/);
});
