import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("Light and Dark theme controls are connected to Settings & Privacy", async () => {
  const html = await read("../../../index.html");
  const navigation = await read("../../../settings-navigation-v2-final.js");
  assert.match(html, /data-settings-target="appearance"/);
  assert.match(html, /id="settingsAppearance"/);
  for (const choice of ["light", "dark", "system"]) {
    assert.match(html, new RegExp('data-theme-choice="' + choice + '"'));
  }
  assert.match(navigation, /appearance:\{selector:"#settingsAppearance"/);
  assert.match(html, /appearance:\'<circle cx="12" cy="12" r="4"/);
  assert.match(html, /assets\/brand\/theme-system\.css/);
  assert.match(html, /theme-system\.js/);
  assert.match(html, /theme-bootstrap\.js/);
});

test("Theme preference persists and System follows the operating-system setting", async () => {
  const source = await read("../../../theme-system.js");
  const store = new Map();
  const buttons = ["light", "dark", "system"].map(choice => ({
    dataset: { themeChoice: choice }, attributes: {}, classList: { toggle() {} },
    setAttribute(name, value) { this.attributes[name] = value; }
  }));
  const listeners = {};
  const mediaListeners = {};
  const meta = { setAttribute(name, value) { this[name] = value; } };
  const root = { dataset: {} };
  const document = {
    documentElement: root,
    getElementById() { return null; },
    querySelector(selector) { return selector === 'meta[name="theme-color"]' ? meta : null; },
    querySelectorAll(selector) { return selector === "[data-theme-choice]" ? buttons : []; },
    addEventListener(name, callback) { listeners[name] = callback; },
    dispatchEvent() {}
  };
  const media = {
    matches: true,
    addEventListener(name, callback) { mediaListeners[name] = callback; }
  };
  const window = { matchMedia: () => media };
  const context = {
    document, window, localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } }
  };
  vm.runInNewContext(source, context);
  assert.equal(root.dataset.theme, "dark");
  assert.equal(root.dataset.themePreference, "system");
  assert.equal(meta.content, "#0d151c");

  const darkButton = { dataset: { themeChoice: "dark" }, closest(selector) { return selector === "[data-theme-choice]" ? this : null; } };
  let prevented = false;
  listeners.click({ target: darkButton, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(store.get("gomogie-theme"), "dark");
  assert.equal(root.dataset.theme, "dark");
  assert.equal(buttons[1].attributes["aria-pressed"], "true");

  const lightButton = { dataset: { themeChoice: "light" }, closest() { return this; } };
  listeners.click({ target: lightButton, preventDefault() {} });
  assert.equal(root.dataset.theme, "light");
  assert.equal(meta.content, "#10202d");
  assert.equal(store.get("gomogie-theme"), "light");

  const systemButton = { dataset: { themeChoice: "system" }, closest() { return this; } };
  listeners.click({ target: systemButton, preventDefault() {} });
  assert.equal(root.dataset.theme, "dark");
  media.matches = false;
  mediaListeners.change();
  assert.equal(root.dataset.theme, "light");
  assert.equal(root.dataset.themePreference, "system");
});

test("Dark theme includes semantic surfaces and readable form controls without media filters", async () => {
  const css = await read("../../../assets/brand/theme-system.css");
  assert.match(css, /html\[data-theme="dark"\] body/);
  for (const selector of [".top", ".card", ".panel", ".settings-dialog", ".thread-dialog", ".notification-panel", ".music-playlist-card", ".discover-market-card", ".chat-composer"]) {
    assert.ok(css.includes(selector), "Dark theme coverage missing " + selector);
  }
  assert.match(css, /input::placeholder/);
  assert.doesNotMatch(css, /filter:\s*(?:invert|brightness)\(/i);
});

test("Every fixed-white application surface has an explicit Dark Mode counterpart", async () => {
  const html = await read("../../../index.html");
  const css = await read("../../../assets/brand/theme-system.css");
  const blocks = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map(match => match[1]).join("\n");
  let checked = 0;
  for (const match of blocks.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/background(?:-color)?\s*:\s*(?:#fff(?:fff)?\b|white\b)/i.test(match[2])) continue;
    for (const selector of match[1].trim().replace(/\s+/g, " ").split(",")) {
      const normalized = selector.trim();
      if (!normalized) continue;
      assert.ok(css.includes(normalized), "Missing Dark Mode mapping for fixed-white surface: " + normalized);
      checked++;
    }
  }
  assert.ok(checked > 100, "The surface audit must inspect the real application stylesheet");
});

test("Install guide follows the saved appearance preference", async () => {
  const install = await read("../../../install.html");
  assert.match(install, /theme-system\.css/);
  assert.match(install, /theme-bootstrap\.js/);
  assert.match(install, /theme-system\.js/);
});

test("Conference reads and shares the saved appearance preference", async () => {
  const conference = await read("../../../conference.html");
  assert.match(conference, /assets\/brand\/theme-system\.css/);
  assert.match(conference, /theme-system\.js/);
  assert.match(conference, /theme-bootstrap\.js/);
  const bootstrap = await read("../../../theme-bootstrap.js");
  assert.match(bootstrap, /localStorage/);
});

test("Service worker precaches theme assets and advances the shell cache", async () => {
  const worker = await read("../../../sw.js");
  assert.match(worker, /CACHE_NAME=CACHE_PREFIX\+"v81"/);
  assert.match(worker, /theme-system\.css/);
  assert.match(worker, /theme-system\.js/);
  assert.match(worker, /theme-bootstrap\.js/);
});

test("Music module and Listen Together surfaces follow Light appearance", async () => {
  const css = await read("../../../assets/brand/theme-system.css");
  assert.match(css, /html\[data-theme="light"\] \.music-hero/);
  assert.match(css, /html\[data-theme="light"\] \.music-player-dock/);
  assert.match(css, /html\[data-theme="light"\] \.listen-together-dialog/);
  assert.match(css, /html\[data-theme="light"\] \.listen-together-body/);
  assert.match(css, /html\[data-theme="light"\] \.listen-together-close/);
  assert.match(css, /html\[data-theme="light"\] \.music-playlist-card/);
  assert.match(css, /html\[data-theme="light"\] \.music-track/);
  assert.doesNotMatch(css, /html\[data-theme="light"\] \.music-player-dock\.post-inline-mode\s*\{/);
});


test("Music page dedicated Premium Dark skin is fully reset in Light Mode", async () => {
  const css = await read("../../../assets/brand/theme-system.css");
  assert.match(css, /html\[data-theme="light"\] \.music-page\s*\{/);
  for (const selector of [
    ".music-page .music-section-title", ".music-page .music-chip",
    ".music-page .music-chip.active", ".music-page .music-add-track",
    ".music-page .music-search input", ".music-page .music-search button",
    ".music-page .music-track", ".music-page .music-end-of-results",
    ".music-page .music-load-more", ".music-page .music-official-links a"
  ]) assert.ok(css.includes('html[data-theme="light"] ' + selector),
    "Missing Light Mode override for " + selector);
  assert.match(css, /--surface:#ffffff!important/);
  assert.match(css, /background:linear-gradient\(155deg,#ffffff/);
});


test("Premium Dark playlist library components switch to Light Mode", async () => {
  const css = await read("../../../assets/brand/theme-system.css");
  for (const selector of [
    ".music-playlist-library", ".music-playlist-heading h2",
    ".music-playlist-search", ".music-playlist-create-panel",
    ".music-playlist-card", ".music-playlist-meta strong",
    ".music-playlist-meta small", ".music-playlist-visibility",
    ".music-playlist-actions button", ".music-playlist-menu button",
    ".music-playlist-track", ".music-playlist-track button"
  ]) assert.ok(css.includes('html[data-theme="light"] .music-page ' + selector),
    "Missing playlist Light Mode override for " + selector);
  assert.match(css, /\.music-playlist-card\{\s*background:#ffffff!important;color:#243740!important/);
  assert.match(css, /\.music-playlist-meta strong,\s*html\[data-theme="light"\] \.music-page \.music-playlist-meta small/);
});


test("GomoGie header wordmark selects a high-contrast asset for each theme", async () => {
  const css = await read("../../../assets/brand/theme-system.css");
  assert.match(css, /html\[data-theme="light"\] \.top \.logo[\s\S]*?content:url\("\/assets\/brand\/GomoGie-wordmark-transparent\.svg"\)/);
  assert.match(css, /html\[data-theme="dark"\] \.top \.logo[\s\S]*?content:url\("\/assets\/brand\/GomoGie-wordmark-inverse\.svg"\)/);
});


test("notification cards remain readable in both appearance themes and logo assets resolve from site root", async () => {
  const css = await read("../../../assets/brand/theme-system.css");
  assert.match(css, /content:url\("\/assets\/brand\/GomoGie-wordmark-transparent\.svg"\)/);
  assert.match(css, /content:url\("\/assets\/brand\/GomoGie-wordmark-inverse\.svg"\)/);
  assert.match(css, /html\[data-theme="dark"\] \.notification-row,[\s\S]*?background:#1d2b35!important;color:#e6edf2!important/);
  assert.match(css, /html\[data-theme="dark"\] \.notification-message,[\s\S]*?color:#e6edf2!important/);
});


test("Studio analytics and Settings surfaces use readable Dark Mode colors", async () => {
 const css = await read("../../../assets/brand/theme-system.css");
 for (const selector of [".studio-metric", ".studio-analytics-panel", ".settings-dialog", ".settings-header", ".settings-profile-card", ".settings-item", ".settings-detail", ".developer-console-nav"]) {
  assert.match(css, new RegExp('html\\[data-theme="dark"\\] ' + selector.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')));
 }
 assert.match(css, /html\[data-theme="dark"\] \.studio-metric,[\s\S]*?background:#17232d!important;color:#e6edf2!important/);
 assert.match(css, /html\[data-theme="dark"\] \.settings-dialog\{[\s\S]*?background:#101c25!important;color:#e6edf2!important/);
 assert.match(css, /html\[data-theme="dark"\] \.settings-profile-card\{[\s\S]*?background:linear-gradient/);
});


test("expanded and collapsed Music players use dark surfaces in Dark Mode", async () => {
 const css = await read("../../../assets/brand/theme-system.css");
 assert.match(css, /html\[data-theme="dark"\] \.music-player-dock,[\s\S]*?background:rgba\(18,31,41,.98\)!important/);
 assert.match(css, /html\[data-theme="dark"\] \.music-player-reopen\{/);
 assert.match(css, /html\[data-theme="dark"\] \.music-player-dock \.music-player-info strong,[\s\S]*?color:#f1f6f8!important/);
});


test("Studio trend chart cards and chart labels use Dark Mode colors", async () => {
 const css = await read("../../../assets/brand/theme-system.css");
 assert.match(css, /html\[data-theme="dark"\] \.studio-trend-card\{/);
 assert.match(css, /html\[data-theme="dark"\] \.studio-trend-card h4\{color:#edf4f6!important\}/);
 assert.match(css, /html\[data-theme="dark"\] \.studio-trend-gridline\{stroke:#344651!important\}/);
 assert.match(css, /html\[data-theme="dark"\] \.studio-trend-axis\{fill:#9aabb5!important\}/);
});
