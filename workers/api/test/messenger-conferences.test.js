import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("call-only Conference schema, API authorization and isolated realtime routing are wired", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const migration = await readFile(new URL("../sql/0048_gomogie_conferences.sql", import.meta.url), "utf8");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const workerWorkflow = await readFile(new URL("../../../.github/workflows/worker-check.yml", import.meta.url), "utf8");
  const deployWorkflow = await readFile(new URL("../../../.github/workflows/cloudflare-worker.yml", import.meta.url), "utf8");

  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_conference_sessions/);
  assert.match(migration, /source_call_id TEXT NOT NULL UNIQUE/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_conference_tickets/);
  assert.match(workerWorkflow, /sql\/0048_gomogie_conferences\.sql/);
  assert.match(deployWorkflow, /sql\/0048_gomogie_conferences\.sql/);
  assert.match(worker, /source\.status!=="answered"/);
  assert.match(worker, /gomogie_conference_sessions/);
  assert.match(worker, /conferenceInviteMatch/);
  assert.match(worker, /conference_invites_require_friends/);
  assert.match(worker, /conference_participant_limit/);
  assert.match(worker, /gomogie_conference_tickets/);
  assert.match(worker, /conferenceSocketMatch/);
  assert.match(worker, /x-gomogie-conference-id/);
  assert.match(worker, /url\.pathname==="\/conference"/);
  assert.match(worker, /if\(attachment\.conferenceId\)event\.conferenceId=attachment\.conferenceId/);
  assert.match(worker, /validConferenceStarted/);

  assert.match(frontend, /id="chatCallAddPeople"/);
  assert.match(frontend, /gomogie-dialog input:not\(\[type="checkbox"\]\)/,
    "dialog text/search input sizing must not inflate friend checkboxes");
  assert.match(frontend, /gomogie-friend-option input\[type="checkbox"\]/,
    "Conference friend selection must use compact checkbox controls");
  assert.match(frontend, /p\.avatarUrl\?'<img src="/,
    "Conference friend picker must render each friend's profile image");
  assert.match(frontend, /gomogie-conference-friends\{display:grid;gap:8px;max-height:min\(48dvh,520px\)/,
    "Conference friend list must scroll inside a viewport-bounded dialog");
  assert.match(frontend, /startConferenceFromPersonalCall/);
  assert.match(frontend, /inviteMoreConferencePeople/);
  assert.match(frontend, /connectConferenceRealtime/);
  assert.match(frontend, /restorePendingConference/);
  assert.match(frontend, /gomogiePendingConferenceId/);
  assert.match(frontend, /conference\.started/);

  const inlineScripts = [...frontend.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs]) => !/\btype\s*=\s*["']application\//i.test(attrs))
    .map(([, , source]) => source)
    .filter(source => source.trim());
  assert.ok(inlineScripts.length > 0);
  for (const source of inlineScripts) {
    assert.doesNotThrow(() => new Function(source), "frontend inline script must parse");
  }
});

test("Conference room identities are separate from Messenger conversation identities", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /const roomKey="conference-"\+conferenceId/);
  assert.match(worker, /env\.MESSAGE_ROOMS\.idFromName\(roomKey\)/);
  assert.match(worker, /conversationId!=="conference-"\+conferenceId/);
  assert.match(worker, /SELECT initiator_id,status FROM gomogie_group_calls WHERE call_id=\? AND conversation_id=\?/);
});


test("standalone Conference can start without Messenger and persists isolated meeting chat", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const migration = await readFile(new URL("../sql/0049_conference_meeting_messages.sql", import.meta.url), "utf8");
  assert.match(worker, /conferenceStandaloneCreate/);
  assert.ok(worker.includes('path==="/v1/conferences/instant"'));
  assert.match(worker, /sourceCallId="standalone-"\+uuid\(\)/);
  assert.match(worker, /conferenceMessagesMatch/);
  assert.match(worker, /gomogie_conference_messages/);
  assert.match(worker, /conference\.chat\.message/);
  assert.match(worker, /validConferenceChat/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_conference_messages/);
  assert.match(migration, /conference_id, created_at DESC/);
});


test("standalone Conference browser client provides responsive meeting, screen-share and chat flows", async () => {
  const { readFile } = await import("node:fs/promises");
  const page = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(page, /getDisplayMedia/);
  assert.match(page, /iPhone\|iPad\|iPod/);
  assert.match(page, /navigator\.maxTouchPoints>1/);
  assert.match(page, /env\(safe-area-inset-top\)/);
  assert.match(page, /env\(safe-area-inset-bottom\)/);
  assert.match(page, /Screen broadcasting is not available in this iPhone\/iPad browser session/);
  assert.match(page, /conference\.chat\.message/);
  assert.match(page, /v1\/conferences\/.*\/messages/);
  assert.match(page, /v1\/realtime\/turn-credentials/);
  assert.ok(page.includes('&&/^turns?:/i.test(url)'),
    "Conference must verify both TURN and secure TURNS relay URLs");
  assert.match(page, /TURN relay unavailable\. Conference video may fail between different networks/,
    "Conference must visibly warn when it falls back to STUN without TURN");
  assert.match(page, /@media\(max-width:900px\)/);
  assert.match(page, /@media\(max-width:680px\)/);
  assert.doesNotMatch(page, /window\.(alert|confirm|prompt)\s*\(/);
  const script = page.match(/<script>([\s\S]*?)<\/script>/i)?.[1];
  assert.ok(script, "Conference client script must exist");
  assert.doesNotThrow(() => new Function(script), "Conference client script must parse");
});


test("Conference realtime queues short-lived SDP/ICE when a target socket is offline and replays on connect", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /const pendingKey="conference-signals:"\+userId/);
  assert.match(worker, /const pendingKey="conference-signals:"\+payload\.targetUserId/);
  assert.match(worker, /this\.state\.storage\.transaction/);
  assert.match(worker, /\["group\.call\.offer","group\.call\.answer","group\.call\.ice"\]/);
  assert.match(worker, /now-item\.queuedAt>20000/);
  assert.match(worker, /pending\.slice\(-96\)/);
  assert.match(worker, /queued signal delivery failed/i);
  assert.match(worker, /roster\/state events are[\s\S]*?not queued/);
});


test("Conference realtime publishes participant online/offline presence and client waits for an active peer", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const page = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(worker, /conference\.participant\.online/);
  assert.match(worker, /conference\.participant\.offline/);
  assert.match(worker, /alreadyConnected/);
  assert.match(worker, /sameUserStillConnected/);
  assert.match(page, /onlineParticipants:new Set\(\)/);
  assert.match(page, /setParticipantOnline\(message\.userId,true(?:,message\.connectionId\|\|null)?\)/);
  assert.match(page, /setParticipantOnline\(message\.userId,false(?:,message\.connectionId\|\|null)?\)/);
  assert.match(page, /Waiting for participant to connect:/);
  assert.match(page, /Waiting for media:/);
  assert.match(page, /if\(!state\.onlineParticipants\.has\(id\)\)\{offline\.push\(name\);continue\}/);
});


test("Conference exports privacy-safe WebRTC connection diagnostics for remote peer troubleshooting", async () => {
  const page = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(page, /id="copyDiagnosticsBtn"/);
  assert.match(page, /async function collectConferenceDiagnostics\(\)/);
  assert.match(page, /pc\.getStats\(\)/);
  assert.match(page, /localCandidateType/);
  assert.match(page, /remoteCandidateType/);
  assert.match(page, /bytesReceived/);
  assert.match(page, /framesDecoded/);
  assert.match(page, /copyConferenceDiagnostics/);
  const diagnosticsBlock = page.slice(page.indexOf("async function collectConferenceDiagnostics"), page.indexOf("async function copyConferenceDiagnostics"));
  assert.doesNotMatch(diagnosticsBlock, /candidate\.address|candidate\.ip|sdp/i);
});


test("Conference diagnostics capture realtime WebSocket lifecycle and presence events", async () => {
  const page = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(page, /realtimeDiagnostics:\{openedAt:null,closedAt:null,closeCode:null,closeReason:null,error:null/);
  assert.match(page, /readyState:state\.socket\?\.readyState/);
  assert.match(page, /diag\.readyReceived=true/);
  assert.match(page, /diag\.onlineEvents\+\+/);
  assert.match(page, /diag\.offlineEvents\+\+/);
  assert.match(page, /state\.realtimeDiagnostics\.closeCode=event\.code/);
  assert.match(page, /state\.realtimeDiagnostics\.error="websocket_error"/);
  assert.match(page, /messageCounts:state\.realtimeDiagnostics\.messageCounts/);
});


test("Conference realtime diagnostics verify ticket, participant, session, origin and Durable Object prerequisites", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const page = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(worker, /realtime-diagnostics/);
  assert.match(worker, /originAllowed/);
  assert.match(worker, /messageRoomsAvailable/);
  assert.match(worker, /ticketValid/);
  assert.match(worker, /Conference WebSocket handshake/);
  assert.match(page, /origin:location\.origin/);
  assert.match(page, /realtime-diagnostics/);
  assert.match(page, /preflightError/);
});


test("Conference WebSocket forwarding preserves authenticated identity headers for the Durable Object", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /new Request\(new URL\("\/conference",request\.url\),\{method:request\.method,headers\}\)/);
  assert.doesNotMatch(worker, /new Request\(new URL\("\/conference",request\.url\),request,\{headers\}\)/);
  assert.match(worker, /headers\.set\("x-gomogie-user-id",row\.user_id\)/);
  assert.match(worker, /headers\.set\("x-gomogie-conference-id",conferenceId\)/);
});

test("Conference presence events identify individual sockets and client ignores stale offline events during reconnect", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const page = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(worker, /const connectionId=uuid\(\);server\.serializeAttachment\(\{userId,conversationId,conferenceId,connectionId\}\)/);
  assert.match(worker, /type:"conference\.participant\.online",conferenceId,userId,connectionId/);
  assert.match(worker, /type:"conference\.participant\.offline",conferenceId:attachment\.conferenceId,userId:attachment\.userId,connectionId:attachment\.connectionId/);
  assert.match(page, /onlineConnectionIds:new Map\(\),offlineGraceTimers:new Map\(\)/);
  assert.match(page, /connectionId!==currentConnectionId\)return/);
  assert.match(page, /},7000\);state\.offlineGraceTimers\.set\(userId,timer\)/);
  assert.match(page, /setParticipantOnline\(message\.userId,false,message\.connectionId\|\|null\)/);
});


test("Conference media capture failures are explicit and cannot be mistaken for connected media", async () => {
  const page = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(page, /mediaDiagnostics:\{mode:"checking",errors:\[\]\}/);
  assert.match(page, /mode:"audio-video",constraints:\{audio:true,video:true\}/);
  assert.match(page, /mode:"audio-only",constraints:\{audio:true,video:false\}/);
  assert.match(page, /mode:"video-only",constraints:\{audio:false,video:true\}/);
  assert.match(page, /state\.mediaDiagnostics=\{mode:"unavailable",errors\}/);
  assert.match(page, /Joined without camera or microphone/);
  assert.match(page, /receiver\.track\?\.readyState==="live"&&!receiver\.track\.muted/,
    "muted placeholder receiver tracks must not be treated as received media");
  assert.match(page, /mediaCapture:state\.mediaDiagnostics/);
  assert.match(page, /async function recoverMediaTrack\(kind\)/, "users can retry camera or microphone capture after changing browser permissions");
  assert.match(page, /transceiver\.sender\.replaceTrack\(track\)/, "recovered local media must be attached to already-negotiated peer connections");
  assert.match(page, /mediaRecovery:new Set\(\)/, "duplicate recovery requests for the same media kind must be prevented");
  assert.match(page, /recoverMediaTrack\("video"\)/, "camera control must retry capture when no live camera track exists");
  assert.match(page, /recoverMediaTrack\("audio"\)/, "microphone control must retry capture when no live microphone track exists");
  assert.match(page, /pc\.addTransceiver\(track\|\|kind,\{direction:"sendrecv"/,
    "keep bidirectional media sections so remote media and later screen-share/camera recovery remain possible");
});


test("Conference integrated remote track selection and camera recovery preserve active screen sharing", async () => {
  const page = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.ok(page.includes("remoteTrackCandidates:new Map()"));
  assert.ok(page.includes("function syncRemoteTracks(remoteId)"));
  assert.ok(page.includes("available.find(track=>!track.muted)||available[0]"));
  assert.ok(page.includes('if(!(kind==="video"&&state.screen))'));
  assert.ok(page.includes('const camera=state.stream?.getVideoTracks().find(track=>track.readyState==="live")'));
  assert.ok(page.includes("state.remoteTrackCandidates.delete(remoteId)"));
  const scriptStart = page.indexOf("<script>") + "<script>".length;
  const scriptEnd = page.indexOf("</script>", scriptStart);
  const script = scriptEnd >= 0 ? page.slice(scriptStart, scriptEnd) : "";
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script));
});


test("Conference answerer binds local tracks to offered media sections instead of creating orphan transceivers", async () => {
  const page = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(page, /if\(state\.user\.id\.localeCompare\(remoteId\)<0\)\{const localTracks=state\.stream\?\.getTracks\(\)\|\|\[\];for\(const kind of \["audio","video"\]\)/,
    "only the deterministic offerer should create the initial media transceivers");
  assert.match(page, /await pc\.setRemoteDescription\(\{type:"offer",sdp:m\.sdp\}\);await flushRemoteCandidates\(peer\);for\(const kind of \["audio","video"\]\)/,
    "the answerer must bind tracks after remote offer media sections exist");
  assert.match(page, /item\.mid!==null&&item\.receiver\?\.track\?\.kind===kind/);
  assert.match(page, /transceiver\.direction="sendrecv";await transceiver\.sender\.replaceTrack\(track\)/,
    "the answer SDP must advertise bidirectional media with the actual local track attached");
});

test("Conference iOS WebView restores remote video playback after app visibility and page lifecycle changes", async () => {
  const page = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(page, /function refreshConferenceVideoPlayback\(\)/);
  assert.match(page, /document\.addEventListener\("visibilitychange"/);
  assert.match(page, /window\.addEventListener\("pageshow"/);
  assert.match(page, /window\.addEventListener\("focus"/);
  assert.match(page, /video\.play\(\)\.catch/);
});


test("Conference mobile screen sharing is capability-detected and stops cleanly without corrupting the icon", async () => {
  const page = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(page, /typeof navigator\.mediaDevices\.getDisplayMedia===\"function\"/);
  assert.doesNotMatch(page, /getDisplayMedia\)\&\&!iosDevice/);
  assert.match(page, /function setScreenShareButtonState\(active\)/);
  assert.match(page, /button\.querySelector\(\"\.control-label\"\)/);
  assert.doesNotMatch(page, /querySelector\(\"span\"\)\.textContent=\"(?:Stop sharing|Share screen)\"/);
  assert.match(page, /track\.addEventListener\(\"ended\",\(\)=>\{void stopScreen\(\"track-ended\"\)\}/);
  assert.match(page, /state\.screen=null;const screenTracks=old\.getTracks\(\)/);
  assert.match(page, /replaceTrack\(camera\)/);
  assert.match(page, /setScreenShareButtonState\(false\)/);
  assert.match(page, /screenStarting:false/);
  assert.match(page, /ReplayKit integration/);
});

test("Conference mobile presenter focus uses a full-viewport grid and safe-area-aware controls", async () => {
  const page = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(page, /body\.presenter-focus \.stage\{display:grid;height:100%;min-height:0;grid-template-rows:minmax\(0,1fr\) auto/);
  assert.match(page, /body\.presenter-focus main\{height:100dvh;height:100svh/);
  assert.match(page, /body\.presenter-focus \.controls\{position:fixed;left:50%;bottom:calc\(8px \+ env\(safe-area-inset-bottom\)\)/);
});


test("Conference account-free guest access is scoped, persisted, realtime-capable and isolated from account APIs", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const migration = await readFile(new URL("../sql/0066_conference_guest_access.sql", import.meta.url), "utf8");
  const page = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  const workflow = await readFile(new URL("../../../.github/workflows/worker-check.yml", import.meta.url), "utf8");
  const deployWorkflow = await readFile(new URL("../../../.github/workflows/cloudflare-worker.yml", import.meta.url), "utf8");

  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_conference_guest_invites/);
  assert.match(migration, /token_hash TEXT NOT NULL UNIQUE/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_conference_guests/);
  assert.match(migration, /session_token_hash TEXT NOT NULL UNIQUE/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_conference_guest_messages/);
  assert.match(workflow, /0066_conference_guest_access\.sql/);
  assert.match(deployWorkflow, /0066_conference_guest_access\.sql/);
  assert.ok(deployWorkflow.indexOf("0066_conference_guest_access.sql") < deployWorkflow.indexOf("Deploy Worker before checking existing Push keys"), "guest schema must be applied before Worker deploy");

  assert.match(worker, /guest-join/);
  assert.match(worker, /guest-session/);
  assert.match(worker, /guest-realtime-ticket/);
  assert.match(worker, /guest-turn-credentials/);
  assert.match(worker, /guest-messages/);
  assert.match(worker, /guest-leave/);
  assert.match(worker, /oauthSha256\(token\)/);
  assert.match(worker, /oauthSha256\(bearer\)/);
  assert.match(worker, /session\.status!==\"active\"/);
  assert.match(worker, /conference_participant_limit/);
  assert.match(worker, /conference-\"\+conferenceId/);
  assert.match(worker, /guest\?\.status!==\"joined\"/);
  assert.match(worker, /conference\.ended/);
  assert.match(worker, /gomogie_conference_guest_messages/);
  assert.match(worker, /gomogie_conference_guests WHERE conference_id=\? AND status='joined'/);

  assert.match(page, /guestJoinBox/);
  assert.match(page, /Join conference/);
  assert.match(page, /guestInviteDetected=!!fromUrl&&!!params\.get\("guest"\)/);
  assert.match(page, /You are invited as a guest\. Enter your name to join — no GomoGie account is needed\./);
  assert.match(page, /location\.replace\("\/"\)/);
  assert.match(page, /href="\/">Back to GomoGie/);
  assert.doesNotMatch(page, /location\.href="\.\/"/);
  assert.match(page, /openGuestMeeting/);
  assert.match(page, /guest-realtime-ticket/);
  assert.match(page, /guest-turn-credentials/);
  assert.match(page, /guest-messages/);
  assert.match(page, /guest-leave/);
  assert.doesNotMatch(page, /copyGuestInviteBtn/);
  assert.match(page, /copyGuestInviteInModal/);
  assert.match(page, /Copy guest link · No account required/);
  assert.match(page, /function handleConferenceEnded\(\)/);
  assert.match(page, /async function finishConference\(\{reason="host-ended",notifyServer=false,message=""\}=\{\}\)/,
    "all conference exit paths must share one lifecycle function");
  assert.match(page, /if\(state\.exitPromise\)return state\.exitPromise/,
    "exit must be idempotent when the event and socket close race");
  assert.match(page, /m\.type==="group\.call\.end"\)\{void finishConference\(\{reason:"host-ended",message:"The host has ended this conference\."\}\);return\}/,
    "legacy host-end signaling must use the shared exit lifecycle");
  assert.match(page, /message\.type==="conference\.ended"&&message\.conferenceId===state\.id\)\{handleConferenceEnded\(\);return\}/,
    "authoritative server end event must use the same lifecycle");
  assert.match(page, /event\.reason==="conference_ended"\)\{handleConferenceEnded\(\)/,
    "WebSocket close reason must use the same lifecycle");
  assert.match(page, /async function leaveMeeting\(\)\{return finishConference\(\{reason:state\.host\?"host-end":"participant-leave",notifyServer:true\}\)\}/,
    "manual leave and host end must delegate to the same lifecycle");
  assert.doesNotMatch(page, /Meeting ended by the host";\["micBtn","cameraBtn"/,
    "do not retain a second inline host-end cleanup implementation");

  assert.match(page, /event\.reason===\"conference_ended\"/);
  assert.match(page, /handleConferenceEnded\(\);if\(!opened\)reject/);
  assert.match(page, /Conference ended by the host/);
  const script = page.match(/<script>([\s\S]*?)<\/script>/i)?.[1];
  assert.ok(script, "Conference guest client script must exist");
  assert.doesNotThrow(() => new Function(script), "Conference guest client script must parse");
});


test("Conference friend invitations always render a branded default avatar when profile media is missing or broken", async () => {
  const page = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(page, /function renderFriendAvatar\(person\)/);
  assert.match(page, /class="friend-avatar-fallback"/);
  assert.match(page, /<circle cx="12" cy="8" r="3\.5"><\/circle>/);
  assert.match(page, /onerror="this\.hidden=true;this\.nextElementSibling\.hidden=false"/);
  assert.match(page, /friend-avatar-fallback svg\{display:block;width:22px;height:22px/);
  const invite = page.slice(page.indexOf("async function invitePeople()"), page.indexOf("\nasync function resumeGuestMeeting"));
  assert.match(invite, /renderFriendAvatar\(p\)/);
  assert.doesNotMatch(invite, /esc\(p\.avatarUrl\|\|""\)/,
    "missing profile photos must not create an empty image source");
  assert.doesNotMatch(invite, /onerror="this\.style\.display=/,
    "failed profile photos must reveal the branded fallback instead of disappearing");
  const script = page.match(/<script>([\s\S]*?)<\/script>/i)?.[1];
  assert.ok(script, "Conference client script must exist");
  assert.doesNotThrow(() => new Function(script), "Conference avatar renderer must parse");
});
