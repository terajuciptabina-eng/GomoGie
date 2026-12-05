import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Settings & Privacy 2.0 exposes category navigation and responsive transitions", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const navigation = await readFile(new URL("../../../settings-navigation-v2-final.js", import.meta.url), "utf8");
  const styles = await readFile(new URL("../../../settings-navigation-v2.css", import.meta.url), "utf8");
  assert.ok(frontend.includes('id="settingsHome"'));
  assert.ok(frontend.includes('id="settingsBack"'));
  assert.ok(frontend.includes('id="settingsPageTitle"'));
  assert.ok(frontend.includes('href="settings-navigation-v2.css"'));
  assert.ok(frontend.includes('src="settings-navigation-v2-final.js"'));
  for (const key of ["profile","username","password","sessions","notifications","call-sounds","email","privacy","deactivate","delete"]) {
    assert.ok(frontend.includes('data-settings-target="' + key + '"'), "Missing settings category: " + key);
  }
  assert.match(navigation, /function showTarget/);
  assert.match(navigation, /back\.addEventListener\("click",reset\)/);
  assert.match(navigation, /prefers-reduced-motion/);
  assert.match(styles, /settings-page-enter/);
  assert.doesNotThrow(() => new Function(navigation), "Settings navigation script must parse");
});

test("Settings navigation preserves the existing account forms and call-sound handlers", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const navigation = await readFile(new URL("../../../settings-navigation-v2-final.js", import.meta.url), "utf8");
  for (const id of ["settingsCallSounds","settingsNotifications","passwordSettingsForm","revokeSessionsForm","privacySettingsForm","deactivateSettingsForm","deleteSettingsForm"]) {
    assert.ok(frontend.includes('id="' + id + '"'), "Existing account settings control was removed: " + id);
  }
  assert.match(navigation, /syncSettingsProfileCard\(\)/);
  assert.match(navigation, /syncAccountSettingsFields\(\)/);
  assert.match(navigation, /syncDeveloperSettingsEntry\(\)/);
  assert.match(navigation, /window\.closeAccountSettings=close/);
});
