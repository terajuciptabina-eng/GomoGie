import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("Music page uses the approved Premium Dark playlist layout", () => {
  assert.match(html, /class="music-playlist-library"/);
  assert.match(html, /id="musicPlaylistHeading">My Playlists/);
  assert.match(html, /Manage your music playlists/);
  assert.match(html, /id="musicPlaylistSearch"/);
  assert.match(html, /id="musicCreatePlaylist"/);
  assert.match(html, /id="musicPlaylistCreatePanel"/);
  assert.match(html, /id="musicCreatePlaylistConfirm"/);
  assert.match(html, /id="music-playlists-premium-dark"/);
  assert.match(html, /radial-gradient\(ellipse at 82% 4%/);
});

test("Playlist cards stay compact, single-column and responsive", () => {
  const css = html.match(/<style id="music-playlists-premium-dark">([\s\S]*?)<\/style>/)?.[1] || "";
  assert.match(css, /\.music-playlists\{display:grid;grid-template-columns:minmax\(0,1fr\)/);
  assert.match(css, /\.music-playlist-summary\{display:grid;grid-template-columns:76px minmax\(0,1fr\) auto/);
  assert.match(css, /\.music-playlist-cover\{display:block;width:76px;height:76px/);
  assert.match(css, /@media\(max-width:700px\)/);
  assert.match(css, /@media\(max-width:390px\)/);
  assert.match(css, /\.music-playlist-visibility\.is-private/);
  assert.match(css, /\.music-playlist-visibility:before/);
});

test("Playlist search and creation are wired without changing ownership flow", () => {
  assert.match(html, /musicPlaylistFilter=""/);
  assert.match(html, /musicPublicPlaylists\.filter\(matchesPlaylist\)/);
  assert.match(html, /playlistSearch\?\.addEventListener\("input"/);
  assert.match(html, /registerAndCreateMusicPlaylist\(name\)/);
  assert.match(html, /musicPlaylistCreatePanel/);
  assert.match(html, /data-playlist-public-tap/);
  assert.match(html, /data-copy-playlist/);
  assert.match(html, /data-share-playlist/);
});

test("Existing music playback modes remain in the source", () => {
  assert.match(html, /music-player-dock\.video-mode/);
  assert.match(html, /music-player-dock\.youtube-compact-mode/);
  assert.match(html, /music-player-reopen/);
  assert.match(html, /function playMusicPlaylist\(id\)/);
  assert.match(html, /function playNextMusic\(/);
});


test("Playlist Share attaches a Public playlist to the Post Composer instead of redirecting", () => {
  const share = html.slice(html.indexOf("function shareMusicPlaylist(idOrToken)"), html.indexOf("async function copyMusicPlaylistLink"));
  assert.match(share, /resolveShareableMusicPlaylist\(idOrToken\)/);
  assert.match(share, /composerMusicPlaylistAttachment=/);
  assert.match(share, /active="home"/);
  assert.match(share, /postComposer/);
  assert.doesNotMatch(share, /location\.assign/);
  assert.match(html, /music:\{type:"playlist",shareToken:composerMusicPlaylistAttachment\.shareToken\}/);
  assert.match(html, /data-post-playlist-play=/);
  assert.match(html, /data-post-playlist-prev=/);
  assert.match(html, /data-post-playlist-next=/);
  assert.match(html, /data-open-music-playlist=/);
  assert.match(html,/location\.assign\(musicPlaylistAppUrl\(\{shareToken:token\}\)\)/);
});

test("Public playlist posts use the shared Feed audio controller", () => {
  assert.match(html, /function postPlaylistCard\(p\)/);
  assert.match(html, /postMusicAutoplayController/);
  assert.match(html, /apiRequest\("\/v1\/music\/playlists\/public\//);
  assert.match(html, /data-post-playlist-progress=/);
  assert.match(html, /if\(track\.mediaType==="video"\)/);
  assert.match(html, /const videoId=String\(track\.videoId/);
  assert.match(html, /youtube:\(\[a-zA-Z0-9_-\]\{11\}\)/);
  assert.match(html, /This Public playlist has no playable audio or video tracks/);
  assert.match(html, /playlistCache=new Map\(\)/);
  assert.match(html, /if\(!fromSharedPost\)postMusicAutoplayController\.stop\(\);ensureMusicPlayer\(\)/);
});

test("Shared post playlists are prefetched before user activation and cached for track changes", () => {
  const controller=html.slice(html.indexOf("const postMusicAutoplayController=(()=>{"),html.indexOf("function postPrivacyMarkup("));
  assert.match(controller,/playlistCache=new Map\(\)/);
  assert.match(controller,/const prefetch=id=>/);
  assert.match(controller,/rootMargin:"420px 0px"/);
  assert.match(controller,/if\(tracks&&cached\?\.ready\)\{startTrack\(id,tracks\[0\],0,tracks,false,false\);return\}/);
  assert.doesNotMatch(controller,/await loadPlaylist\(getPost\(id\)\)/);
  assert.match(controller,/button\.disabled=loading/);
  assert.match(controller,/if\(hasYouTube\)\{const player=await prepareYouTubePlayer\(\);if\(!player\|\|!musicYouTubePlayerReady\)throw new Error/);
  assert.match(controller,/entry\.ready=true;entry\.error=""/);
  assert.doesNotMatch(controller,/\.finally\(\(\)=>\{entry=playlistCache\.get\(token\)\|\|entry;if\(entry\)entry\.ready=true/);
  assert.match(controller,/entry\.ready=false;entry\.error=String/);
});

test("Shared post playback delegates every track to the existing Mini Player lifecycle", () => {
  const controller=html.slice(html.indexOf("const postMusicAutoplayController=(()=>{"),html.indexOf("function postPrivacyMarkup("));
  assert.match(controller,/void playMusic\(index,true,true\)/);
  assert.match(controller,/musicDock\?\.querySelector\("#musicDockPlay"\)\?\.click\(\)/);
  assert.match(html,/async function playMusic\(index,preserveMinimized=false,fromSharedPost=false\)/);
  assert.match(html,/if\(!fromSharedPost\)postMusicAutoplayController\.stop\(\)/);
  assert.match(html,/if\(musicQueueMode==="shared-post"\)\{void postMusicAutoplayController\.next\(step,automatic\);return\}/);
  assert.match(controller,/const step=\(id,direction,automatic=false,preserveMinimized=false\)=>/);
  assert.doesNotMatch(controller,/await loadPlaylist/);
});

test("Shared playlist YouTube preparation fails closed and exposes the actual player error in the post", () => {
  const controller=html.slice(html.indexOf("const postMusicAutoplayController=(()=>{"),html.indexOf("function postPrivacyMarkup("));
  assert.match(controller,/const setStatus=\(id,message,kind="info"\)=>/);
  assert.match(controller,/syncStatus:\(trackId,message,kind="info"\)=>/);
  assert.match(html,/data-post-playlist-status role="status" aria-live="polite"/);
  assert.match(html,/if\(!player\|\|!musicYouTubePlayerReady\)throw new Error/);
  assert.match(html,/reason\+" \(code "\+code\+"\)","error"/);
  assert.match(html,/Safari blocked automatic playback/);
});

test("Shared post video keeps the existing YouTube iframe in its stable Mini Player host", () => {
  const controller=html.slice(html.indexOf("const postMusicAutoplayController=(()=>{"),html.indexOf("function postPrivacyMarkup("));
  assert.match(controller,/const positionInlineDock=\(\)=>/);
  assert.match(controller,/musicDock\.style\.setProperty\("position","fixed","important"\)/);
  assert.match(controller,/window\.addEventListener\("scroll",scheduleInlineDockPosition/);
  assert.match(controller,/if\(alreadyInline&&activeId&&activeId!==id\)setVideoMountVisible\(activeId,false\)/);
  assert.doesNotMatch(controller,/mount\.append\(musicDock\)/);
  assert.match(controller,/observeInlineMount\(id\);[\s\S]*?void playMusic\(index,true,true\)/);
  assert.match(html,/if\(musicDock\.classList\.contains\("post-inline-mode"\)\)postMusicAutoplayController\.refreshInlinePosition\(\)/);
  assert.match(controller,/if\(alreadyInline\)detachInlineDock\(\);musicDockMinimized=true/);
});

test("Shared post video can minimize and restore through the existing Mini Player controls", () => {
  const controller=html.slice(html.indexOf("const postMusicAutoplayController=(()=>{"),html.indexOf("function postPrivacyMarkup("));
  assert.match(html,/\.music-player-dock\.post-inline-mode\[hidden\]\{display:none!important\}/);
  assert.match(html,/\.music-player-dock\.post-inline-mode\{position:fixed!important;/);
  assert.match(html,/data-post-playlist-minimize=/);
  assert.match(html,/musicMiniExpand/);
  assert.match(controller,/musicDockMinimized=true;musicDock\.hidden=true;setVideoMountVisible\(activeId,false\)/);
  assert.match(controller,/restoreInlineDock:\(\)=>\{[\s\S]*?setVideoMountVisible\(activeId,true\)/);
});

test("Public playlist Copy link uses the crawler preview route while Open in Music keeps the app deep link", () => {
  assert.match(html,/function musicPlaylistAppUrl\(p\)\{return location\.origin\+location\.pathname\+"\?page=music&playlist="/);
  assert.ok(html.includes('return SHARE_BASE+"/p/"+code;'));
  assert.match(html,/const bytes=token\.slice\(8\)\.match\(\/.\{2\}\/g\)/);
  assert.ok(html.includes("btoa(binary).replace("));
  assert.ok(html.includes('replace(/=+$/g,"")'));
  const copy=html.slice(html.indexOf("async function copyMusicPlaylistLink(idOrToken)"),html.indexOf("async function openSharedMusicPlaylist(token)"));
  assert.match(copy,/const url=musicPlaylistShareUrl\(p\)/);
  assert.match(html,/location\.assign\(musicPlaylistAppUrl\(\{shareToken:token\}\)\)/);
  assert.match(html,/return \{\.\.\.playlist,[\s\S]*?updatedAt:data\.updatedAt\|\|null\}/);
});
test("Shared playlist deep links still expand the playlist in the existing Music library", () => {
  assert.match(html, /const params=new URLSearchParams\(location\.search\),sharedToken=params\.get\("playlist"\)/);
  assert.match(html, /if\(sharedToken&&active==="music"\)\{[\s\S]*?void openSharedMusicPlaylist\(sharedToken\)[\s\S]*?\}else\{/);
  assert.match(html, /async function openSharedMusicPlaylist\(token\)[\s\S]*?\/v1\/music\/playlists\/public\/[\s\S]*?musicSharedLinkPlaylist=\{\.\.\.p,visibility:"public",shareToken:p\.shareToken\|\|token\}[\s\S]*?renderMusicPlaylists\(\)/);
  assert.match(html, /root\.closest\("\.music-playlist-library"\)\?\.scrollIntoView\(\{behavior:"smooth",block:"start"\}\)/);
});

test("Every Public playlist can be shared regardless of ownership; Private playlists cannot", () => {
  assert.ok(html.includes("function findShareableMusicPlaylist(idOrToken)"));
  assert.ok(html.includes("const candidates=[...musicPlaylists,...musicPublicPlaylists"));
  assert.ok(html.includes('item?.visibility==="public"'));
  assert.ok(html.includes("async function shareMusicPlaylist(idOrToken)"));
  assert.ok(html.includes("async function copyMusicPlaylistLink(idOrToken)"));
  const share = html.slice(html.indexOf("function shareMusicPlaylist(idOrToken)"), html.indexOf("async function openSharedMusicPlaylist"));
  assert.doesNotMatch(share, /isMusicPlaylistOwner/);
  assert.ok(html.includes("data-share-playlist="));
  assert.ok(html.includes('gomogieIcon("share")'));
  assert.ok(html.includes("data-copy-playlist="));
  assert.ok(html.includes('gomogieIcon("copy")'));
  assert.ok(html.includes("data-toggle-playlist-menu="));
  assert.ok(html.includes('gomogieIcon("more")'));
  const copyHandler = html.slice(html.indexOf('root.querySelectorAll("[data-copy-playlist]")'));
  assert.ok(copyHandler.includes("copyMusicPlaylistLink"));
  assert.doesNotMatch(copyHandler.slice(0, copyHandler.indexOf('root.querySelectorAll("[data-delete-playlist]")')), /isMusicPlaylistOwner/);
  assert.ok(html.includes("This playlist is unavailable or is no longer Public."));
  assert.ok(html.includes("async function resolveShareableMusicPlaylist(idOrToken)"));
});

test("Music mobile canvas and bottom navigation use the Premium Dark surface", () => {
  const css = html.match(/<style id="music-playlists-premium-dark">([\s\S]*?)<\/style>/)?.[1] || "";
  assert.match(css, /body:has\(\.music-page\)\{background:#07131a!important/);
  assert.match(css, /\.layout:has\(\.music-page\)\{margin:0 auto!important;padding:0 0/);
  assert.match(css, /body:has\(\.music-page\) \.mobile-nav\{background:rgba\(10,24,33,\.96\)!important/);
  assert.match(css, /body:has\(\.music-page\) \.mobile-nav button\.active\{color:#35e1d0!important/);
});


test("Music Add to playlist control uses the dark teal action style, not white", () => {
  const css = html.match(/<style id="music-playlists-premium-dark">([\s\S]*?)<\/style>/)?.[1] || "";
  assert.match(css, /\.music-page \.music-add-track\{[^}]*background:rgba\(12,191,174,\.16\)[^}]*color:#46e6d5/);
  assert.match(css, /\.music-page \.music-add-track:focus-visible/);
  assert.doesNotMatch(html, /\.music-playlist-track button,\.music-add-track\{[^}]*background:#fff/);
});

test("Music mobile content keeps a consistent 16px side gutter", () => {
  assert.match(html, /\.music-page\{padding:2px 16px 150px\}/);
});

test("Inline JavaScript remains syntactically valid", () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  let parsed = 0;
  for (const [, attributes, source] of scripts) {
    if (!source.trim() || /type=["']application\/(?:ld\+)?json["']/i.test(attributes)) continue;
    new vm.Script(source, { filename: "index.html:inline-script" });
    parsed++;
  }
  assert.ok(parsed > 0, "Expected at least one inline JavaScript block to validate.");
});


test("Shared post inline media strictly respects the hidden state of inactive media elements", () => {
  assert.match(html, /\.music-player-dock\.post-inline-mode #musicDockVideo:not\(\[hidden\]\)/);
  assert.match(html, /\.music-player-dock\.post-inline-mode #musicDockYoutube:not\(\[hidden\]\)/);
  assert.match(html, /\.music-player-dock\.post-inline-mode \.music-dock-media-stage\[hidden\],\.music-player-dock\.post-inline-mode #musicDockVideo\[hidden\],\.music-player-dock\.post-inline-mode #musicDockYoutube\[hidden\],\.music-player-dock\.post-inline-mode #musicDockYoutube iframe\[hidden\]\{display:none!important\}/);
  assert.match(html, /void playMusic\(index,true,true\)/);
  assert.match(html, /musicDock\.hidden=musicDockMinimized;/);
});

test("Shared post video dock stays in the stable host and overlays the 16:9 post anchor", () => {
  const inlineCss = html.match(/\.music-player-dock\.post-inline-mode\{([^}]*)\}/)?.[1] || "";
  assert.match(inlineCss, /position:fixed!important/);
  assert.match(inlineCss, /z-index:10020!important/);
  assert.match(inlineCss, /width:100%!important/);
  assert.match(html, /mount\.style\.aspectRatio="16 \/ 9"/);
  assert.match(html, /musicDock\.style\.setProperty\("height",rect\.height\+"px","important"\)/);
  assert.match(html, /ytHost\.style\.width="100%"/);
  assert.match(html, /playerFrame\.style\.width="100%"/);
});

test("Shared post video shows playing only after media confirms playback and offers a user-gesture resume", () => {
  assert.match(html, /syncPlayback:\(trackId,playing\)=>\{if\(activeId&&musicCurrent\?\.id===trackId\)\{setPlaying\(activeId,playing\);setStatus\(activeId,playing\?/);
  assert.match(html, /event\.data===1\)\{if\(musicQueueMode==="shared-post"\)\{postMusicAutoplayController\.syncPlayback\(musicCurrent\.id,true\);postMusicAutoplayController\.refreshInlinePosition\(\)\}/);
  assert.match(html, /event\.data===2\)\{[\s\S]*?postMusicAutoplayController\.syncPlayback\(musicCurrent\.id,false\)/);
  const controller=html.slice(html.indexOf("const postMusicAutoplayController=(()=>{"),html.indexOf("function postPrivacyMarkup("));
  assert.match(controller,/musicDock\?\.querySelector\("#musicDockPlay"\)\?\.click\(\)/);
  assert.match(html,/musicYouTubePlayer\.unMute\(\);musicYouTubePlayer\.setVolume\(100\)/);
  assert.match(html,/musicYouTubePlayer\.playVideo\(\)/);
  assert.match(html, /Tap Play on the playlist to start this video with sound/);
});


test("Public playlist video tracks recover legacy YouTube IDs and never send YouTube pages to native video", () => {
  const controller = html.slice(html.indexOf("const postMusicAutoplayController=(()=>{"), html.indexOf("function postPrivacyMarkup("));
  assert.match(controller, /const youtubeVideoId=value=>/);
  assert.match(controller, /youtubeVideoId\(track\.id\)\|\|youtubeVideoId\(track\.url\)\|\|youtubeVideoId\(track\.stream\)/);
  assert.match(controller, /host==="youtu\.be"/);
  assert.match(controller, /url\.searchParams\.get\("v"\)/);
  assert.match(controller, /(?:embed\|shorts\|live\|v)/);
  assert.match(controller, /if\(isYouTube\)return videoId\?\{\.\.\.track,source:"YouTube",videoId,stream:""\}:null/);
  assert.match(controller, /if\(track\.mediaType==="video"\)/);
  assert.match(controller, /source=String\(track\.source\|\|""\)/);
});


test("Shared-post minimize collapses the video anchor and restores the same Mini Player", () => {
  const controller=html.slice(html.indexOf("const postMusicAutoplayController=(()=>{"),html.indexOf("function postPrivacyMarkup("));
  assert.ok(controller.includes('setVideoMountVisible(activeId,false)'));
  assert.ok(controller.includes('setVideoMountVisible(id,!preserveMinimized)'));
  assert.ok(controller.includes('restoreInlineDock:()=>'));
  assert.ok(controller.includes('scheduleInlineDockPosition();startProgress()'));
  assert.ok(html.includes('musicQueueMode==="shared-post"&&typeof postMusicAutoplayController?.restoreInlineDock==="function"'));
});

test("Shared-post progress follows YouTube IFrame current time and duration without replacing the Mini Player", () => {
  const controller=html.slice(html.indexOf("const postMusicAutoplayController=(()=>{"),html.indexOf("function postPrivacyMarkup("));
  assert.ok(controller.includes('musicYouTubePlayer.getCurrentTime?.()'));
  assert.ok(controller.includes('musicYouTubePlayer.getDuration?.()'));
  assert.ok(controller.includes('const tickProgress=()=>'));
  assert.ok(controller.includes('progressFrame=requestAnimationFrame(tickProgress)'));
  assert.ok(controller.includes('if(bar)bar.style.width="0%";startProgress()'));
});

 
test("Shared-post playback status is synchronized by track ID to the owning post", () => {
  const controller=html.slice(html.indexOf("const postMusicAutoplayController=(()=>{"),html.indexOf("function postPrivacyMarkup("));
  assert.match(controller,/syncPlayback:\(trackId,playing\)=>\{if\(activeId&&musicCurrent\?\.id===trackId\)\{setPlaying\(activeId,playing\)/);
  assert.match(controller,/setStatus\(id,"Starting playback…","loading"\)/);
});

test("Shared-post video repositions when its mount or YouTube player changes size", () => {
  const controller=html.slice(html.indexOf("const postMusicAutoplayController=(()=>{"),html.indexOf("function postPrivacyMarkup("));
  assert.match(controller,/new ResizeObserver\(\(\)=>scheduleInlineDockPosition\(\)\)/);
  assert.match(controller,/observeInlineMount\(id\)/);
  assert.match(html,/onReady:\(\)=>\{musicYouTubePlayerReady=true;if\(musicQueueMode==="shared-post"\)postMusicAutoplayController\.refreshInlinePosition\(\)/);
  assert.match(html,/postMusicAutoplayController\.syncPlayback\(musicCurrent\.id,true\);postMusicAutoplayController\.refreshInlinePosition\(\)/);
});

test("Refreshing an existing home feed playlist post preserves the current page", () => {
  assert.match(html,/requested=params\.get\("page"\);if\(requested&&\[[\s\S]*?return requested;try\{const saved=sessionStorage\.getItem\("gomogie-current-page"\)/);
  assert.match(html,/return params\.has\("playlist"\)\?"music":"home"/);
  assert.match(html,/function musicPlaylistAppUrl\(p\)\{return location\.origin\+location\.pathname\+"\?page=music&playlist="/);
});


test("Feed scrolling only prefetches playlist metadata and never starts or stops playback", () => {
  const controller=html.slice(html.indexOf("const postMusicAutoplayController=(()=>{"),html.indexOf("function postPrivacyMarkup("));
  assert.match(controller,/Scrolling is discovery\/prefetch only/);
  assert.match(controller,/if\(!entry\.isIntersecting\)continue/);
  assert.match(controller,/prefetch\(id\)/);
  assert.doesNotMatch(controller,/chooseVisible|userEnabledPlayback|visiblePosts/);
  assert.doesNotMatch(controller,/play\(getButton\(.*?,true\)/);
  assert.match(controller,/const play=node=>/);
  assert.match(controller,/if\(playlist\)\{event\.preventDefault\(\);window\.gomogieFeedSoundEnabled=true;play\(playlist\);return\}/);
});


test("Shared-post video updates do not clear the fixed inline dock coordinates", () => {
  const update=html.slice(html.indexOf("function updateMusicDock()"),html.indexOf("function musicPlayerMessage("));
  assert.match(update,/if\(!musicDock\.classList\.contains\("post-inline-mode"\)\)\{musicDock\.style\.position=""/);
  assert.doesNotMatch(update,/musicDock\.style\.position="";musicDock\.style\.left="";musicDock\.style\.top="";musicDock\.style\.width="";musicDock\.style\.opacity="";musicDock\.style\.pointerEvents="";musicDock\.querySelector/);
});

test("Backgrounding a shared playlist suspends only Feed UI work and preserves the existing media session", () => {
  const controller = html.slice(html.indexOf("const postMusicAutoplayController=(()=>{"), html.indexOf("function postPrivacyMarkup("));
  const lifecycle = controller.slice(controller.indexOf("const suspendForBackground="), controller.indexOf("if(document.body){observe()"));
  assert.match(lifecycle, /const suspendForBackground=\(\)=>\{stopProgress\(\);if\(inlinePositionFrame\)\{cancelAnimationFrame\(inlinePositionFrame\);inlinePositionFrame=0\}\}/);
  assert.match(lifecycle, /const resumeFromBackground=\(\)=>\{if\(!activeId\|\|musicQueueMode!=="shared-post"\)return;updateProgress\(\);scheduleInlineDockPosition\(\);startProgress\(\)\}/);
  assert.match(lifecycle, /document\.addEventListener\("visibilitychange",\(\)=>\{if\(document\.hidden\)suspendForBackground\(\);else resumeFromBackground\(\)\}\)/);
  assert.match(lifecycle, /window\.addEventListener\("pagehide",suspendForBackground\)/);
  assert.match(lifecycle, /window\.addEventListener\("pageshow",resumeFromBackground\)/);
  assert.doesNotMatch(lifecycle, /\bstop\(\)/);
  assert.doesNotMatch(lifecycle, /musicAudio\.(?:pause|load)\(|removeAttribute\("src"\)/);
  assert.match(controller, /const stop=\(\)=>\{stopProgress\(\);detachInlineDock\(\);if\(musicAudio&&musicQueueMode==="shared-post"\)\{musicAudio\.pause\(\);musicAudio\.removeAttribute\("src"\);musicAudio\.load\(\)/);
  assert.match(html, /document\.body\.append\(musicAudio,musicDock\)/);
});

test("Media Session clears stale metadata on close without exposing unsupported Lock Screen Stop", () => {
  const setup = html.slice(html.indexOf("function setupMusicMediaSession()"), html.indexOf("function clearMusicMediaSession()"));
  assert.match(setup, /bind\("play",\(\)=>/);
  assert.match(setup, /bind\("nexttrack",/);
  assert.match(setup, /bind\("previoustrack",/);
  assert.match(setup, /bind\("seekto",/);
  assert.doesNotMatch(setup, /bind\("stop",pausePlayback\)/);
  assert.match(setup, /if\(listenTogetherRole==="listener"\)return/);
  const clear = html.slice(html.indexOf("function clearMusicMediaSession()"), html.indexOf("function updateMusicMediaSession("));
  assert.match(clear, /session\.metadata=null/);
  assert.match(clear, /session\.playbackState="none"/);
  assert.match(clear, /session\.setPositionState\(\)/);
  const close = html.slice(html.indexOf('musicDock.querySelector("#musicDockClose").onclick='), html.indexOf("let musicSwipeStart=null"));
  assert.match(close, /musicCurrent=null;clearMusicMediaSession\(\);musicQueueIndex=-1/);
  assert.match(html, /session\.metadata=new MediaMetadata\(\{title:musicCurrent\.title/);
  assert.match(html, /sizes:"512x512"/);
});

test("YouTube diagnostics trace every player command and mobile document lifecycle transition", () => {
  assert.match(html, /const methods=\["playVideo","pauseVideo","stopVideo","loadVideoById","cueVideoById","seekTo","mute","unMute","setVolume"\]/);
  assert.match(html, /recordYouTubePlaybackDiagnostic\("player-command"/);
  assert.match(html, /stack:new Error\("YouTube "\+method\+" call"\)\.stack/);
  assert.match(html, /installYouTubeLifecycleDiagnostics\(\)/);
  assert.match(html, /\["focus","blur","pagehide","pageshow","freeze","resume"\]/);
  assert.match(html, /document-"\+name/);
  assert.match(html, /playerInstanceId:musicYouTubePlayer\?\.__gomogieDiagnosticInstanceId/);
  assert.match(html, /iframeConnected:!!frame\?\.isConnected/);
  assert.match(html, /iframe-"\+name/);
});
