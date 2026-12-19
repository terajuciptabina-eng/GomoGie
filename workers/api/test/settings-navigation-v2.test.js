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

test("Settings icons reuse the canonical SVG registry with semantic parity", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const navigation = await readFile(new URL("../../../settings-navigation-v2-final.js", import.meta.url), "utf8");
  const styles = await readFile(new URL("../../../settings-navigation-v2.css", import.meta.url), "utf8");
  const registry = frontend.slice(frontend.indexOf("const NAV_ICON_PATHS="), frontend.indexOf("function navIcon("));
  for (const key of ["appearance","user","lock","devices","bell","volume","mail","shield","pause","trash","chevron","arrow-left","close","external"]) {
    assert.ok(registry.includes(key + ":") || registry.includes("\'" + key + "\':"), "Missing canonical icon: " + key);
  }
  for (const key of ["appearance","profile","user","lock","devices","bell","volume","mail","shield","pause","trash"]) {
    assert.ok(frontend.includes('data-gomogie-icon="' + key + '"'), "Settings UI does not use canonical icon: " + key);
  }
  assert.match(navigation, /window\.navIcon\(key,"settings-icon-svg"\)/);
  assert.match(styles, /\.settings-icon-svg/);
  const home = frontend.slice(frontend.indexOf('id="settingsHome"'), frontend.indexOf('class="settings-detail-panels"'));
  assert.doesNotMatch(home, /[◉@⌑⇄♧♫✉◈−⌫›]/, "Settings category icons must not use Unicode glyph substitutes");
});

test("Settings scroll stays inside the dialog and locks/restores the background page", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const navigation = await readFile(new URL("../../../settings-navigation-v2-final.js", import.meta.url), "utf8");
  assert.ok(!frontend.includes(".settings-layer{overflow-y:auto}"), "The overlay must not be a second vertical scroll container");
  assert.ok(frontend.includes(".settings-layer{overflow:hidden;overscroll-behavior:none}"), "The overlay must not scroll or chain gestures");
  assert.ok(frontend.includes("overflow-y:auto;overscroll-behavior-y:contain"), "The dialog must own vertical scrolling and contain overscroll");
  assert.ok(frontend.includes("-webkit-overflow-scrolling:touch"), "The dialog must retain iOS momentum scrolling");
  assert.ok(navigation.includes("function lockBackgroundScroll()"));
  assert.ok(navigation.includes('body.style.position="fixed"'));
  assert.ok(navigation.includes("window.scrollTo(0,backgroundScrollY)"));
  assert.ok(navigation.includes("lockBackgroundScroll();layer.hidden=false"));
  assert.ok(navigation.includes("layer.hidden=true;unlockBackgroundScroll()"));
  assert.doesNotThrow(() => new Function(navigation), "Settings scroll-lock script must parse");
});


test("Settings icons reuse canonical SVG artwork in the single category navigation", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const navigation = await readFile(new URL("../../../settings-navigation-v2-final.js", import.meta.url), "utf8");
  const styles = await readFile(new URL("../../../settings-navigation-v2.css", import.meta.url), "utf8");
  const registry = frontend.slice(frontend.indexOf("const NAV_ICON_PATHS="), frontend.indexOf("function navIcon("));
  for (const key of ["appearance","user","lock","devices","bell","volume","mail","shield","pause","trash","chevron","arrow-left","close","external"]) {
    assert.ok(registry.includes(key + ":") || registry.includes("'" + key + "':"), "Missing canonical icon: " + key);
  }
  const home = frontend.slice(frontend.indexOf('id="settingsHome"'), frontend.indexOf('class="settings-detail-panels"'));
  const homeItems = [...home.matchAll(/<button class="settings-home-item"[^>]*>([\s\S]*?)<\/button>/g)];
  assert.equal(homeItems.length, 11, "Every destination must have one home navigation item");
  for (const item of homeItems) {
    assert.match(item[1], /data-gomogie-icon="[^"]+"/, "Each destination must use a canonical icon");
    assert.match(item[1], /class="settings-home-arrow" data-gomogie-icon="chevron"/, "Each destination must use the canonical chevron");
  }
  assert.match(navigation, /window\.navIcon\(key,"settings-icon-svg"\)/);
  assert.match(styles, /\.settings-icon-svg/);
  assert.doesNotMatch(home, /[◉@⌑⇄♧♫✉◈−⌫›]/, "Settings category icons must not use Unicode glyph substitutes");
  assert.doesNotMatch(styles, /settings-detail-chevron|settings-home-arrow\{[^}]*font-size/, "Obsolete text/disclosure icon styles must not remain");
});

test("Settings uses one category navigation and one set of semantic content panels", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const navigation = await readFile(new URL("../../../settings-navigation-v2-final.js", import.meta.url), "utf8");
  const styles = await readFile(new URL("../../../settings-navigation-v2.css", import.meta.url), "utf8");
  const home = frontend.slice(frontend.indexOf('id="settingsHome"'), frontend.indexOf('class="settings-detail-panels"'));
  const panels = frontend.slice(frontend.indexOf('class="settings-detail-panels"'), frontend.indexOf('id="settingsDeveloperConsole"'));
  assert.equal((home.match(/data-settings-target=/g) || []).length, 11, "The home navigation must have exactly one entry per Settings destination");
  assert.equal((panels.match(/<section class="settings-detail/g) || []).length, 11, "All eleven destinations must map to one semantic content panel");
  assert.doesNotMatch(panels, /<details|<summary|settings-detail-copy|settings-detail-chevron/, "Legacy duplicate disclosure rows must be removed from the content panels");
  assert.doesNotMatch(frontend, /class="settings-account-danger"/, "Account management content must live in the same panel collection");
  assert.match(panels, /id="settingsEditProfile"/);
  for (const id of ["settingsNotifications","settingsCallSounds","usernameSettingsForm","passwordSettingsForm","revokeSessionsForm","settingsEmail","privacySettingsForm","deactivateSettingsForm","deleteSettingsForm"]) {
    assert.ok(panels.includes('id="' + id + '"'), "Existing Settings functionality was removed: " + id);
  }
  assert.match(navigation, /const findDetail=selector=>\{const node=dialog\.querySelector\(selector\);return node\?\.closest\("\.settings-detail"\)\|\|null\}/);
  assert.doesNotMatch(navigation, /(?:item|detail)\.open\s*=/, "Content panels must not depend on native disclosure state");
  assert.match(styles, /settings-dialog\.is-settings-home \.settings-detail-panels\{display:none!important\}/);
  assert.match(styles, /settings-dialog\.is-settings-detail \.settings-detail-panels \.settings-detail:not\(\.is-current\)\{display:none!important\}/);
  assert.match(styles, /settings-danger-detail\.is-current/);
});
