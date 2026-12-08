import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const frontend = readFileSync(new URL("../../../index.html", import.meta.url), "utf8");
const worker = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const swSource = readFileSync(new URL("../../../sw.js", import.meta.url), "utf8");
const conferenceSource = readFileSync(new URL("../../../conference.html", import.meta.url), "utf8");

function extract(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `Missing source marker: ${startMarker}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, `Missing end marker: ${endMarker}`);
  return source.slice(start, end);
}

const resolverSource = extract(frontend, "function resolveNotificationDestination(", "async function openNotificationPost(");
const resolveNotificationDestination = vm.runInNewContext(`(${resolverSource})`);

const workerLinkSource = extract(worker, "function notificationDeepLink(", "\nasync function notifyPushDevices(");
const notificationDeepLink = vm.runInNewContext(`${workerLinkSource}; notificationDeepLink`, { URLSearchParams });

test("Marketplace order push deep links preserve orderId and resolve the exact My Orders item", () => {
  const url = new URL(notificationDeepLink({ type: "marketplace_order_request", orderId: "order-42" }), "https://gomogie.test");
  const destination = resolveNotificationDestination({
    type: url.searchParams.get("gomogieNotification"),
    entityId: url.searchParams.get("entity") || "",
    orderId: url.searchParams.get("order") || ""
  });
  assert.equal(destination.kind, "marketplace-order");
  assert.equal(destination.orderId, "order-42");
  const clickedOrder = resolveNotificationDestination({
    type: "marketplace_order_request",
    entityId: "legacy-entity-id",
    orderId: "order-42"
  });
  assert.equal(clickedOrder.orderId, "order-42", "notification-centre clicks must prefer the explicit orderId");
  assert.equal(resolveNotificationDestination({
    type: "marketplace_order_request",
    entityId: "legacy-order-id"
  }).orderId, "legacy-order-id", "older notifications must retain entityId fallback");
});

test("Marketplace auction push deep links preserve listing identity and Live Auction type", () => {
  const url = new URL(notificationDeepLink({ type: "marketplace_live_bid_received", entityId: "listing-9", marketplaceType: "live" }), "https://gomogie.test");
  const destination = resolveNotificationDestination({
    type: url.searchParams.get("gomogieNotification"),
    entityId: url.searchParams.get("listing") || "",
    listingId: url.searchParams.get("listing") || "",
    marketplaceType: url.searchParams.get("marketplace") || ""
  });
  assert.deepEqual(JSON.parse(JSON.stringify(destination)), {
    kind: "marketplace-listing",
    listingId: "listing-9",
    marketplaceType: "live"
  });
});

test("Message and call push deep links retain the conversation destination", () => {
  for (const type of ["message", "call", "call_missed", "message_request_accepted"]) {
    const url = new URL(notificationDeepLink({ type, conversationId: "conversation-7" }), "https://gomogie.test");
    const destination = resolveNotificationDestination({
      type: url.searchParams.get("gomogieNotification"),
      conversationId: url.searchParams.get("entity") || "",
      entityId: url.searchParams.get("entity") || ""
    });
    assert.equal(destination.kind, "conversation", type);
    assert.equal(destination.conversationId, "conversation-7", type);
  }
});

test("Notification center and startup deep links share one destination resolver and opener", () => {
  const clickHandler = extract(frontend, "list.onclick=async e=>{", "\n try{await load()}catch(error)");
  const deepLinkHandler = extract(frontend, "function handleNotificationDeepLink(){", '\nwindow.addEventListener("focus",()=>{refreshNotificationBadge()');
  assert.match(clickHandler, /openNotificationDestination\(resolveNotificationDestination\(\{\.\.\.n,actorName\}\)\)/);
  assert.match(deepLinkHandler, /openNotificationDestination\(resolveNotificationDestination\(notification\)\)/);
  assert.doesNotMatch(clickHandler, /if\(String\(type\|\|"\)\.startsWith\("marketplace_order"\)\)/);
  assert.doesNotMatch(deepLinkHandler, /if\(String\(type\|\|"\)\.startsWith\("marketplace_order"\)\)/);
});

test("Comment notifications preserve the exact comment target for in-app and push navigation", () => {
  const notification = {
    type: "comment",
    entityId: "comment-9",
    postId: "post-3",
    commentPreview: "A comment",
  };
  assert.deepEqual(JSON.parse(JSON.stringify(resolveNotificationDestination(notification))), {
    kind: "post",
    postId: "post-3",
    commentId: "comment-9",
  });
  const url = new URL(notificationDeepLink({
    type: "comment",
    postId: "post-3",
    commentId: "comment-9",
  }), "https://gomogie.test");
  assert.equal(url.searchParams.get("post"), "post-3");
  assert.equal(url.searchParams.get("comment"), "comment-9");
});

test("Notification post clicks open the Conversation dialog directly, without Home feed rendering", async () => {
  const opener = extract(frontend, "async function openNotificationPost(destination){", "function openNotificationDestination(destination){");
  assert.match(opener, /apiRequest\("\/v1\/posts\/"\+encodeURIComponent\(postId\)\)/);
  assert.match(opener, /normalizeApiFeedItems\(\[result\.post\]\)/);
  assert.match(opener, /posts=\[post,\.\.\.posts\.filter\(item=>String\(item\.id\)!==postId\)\]/, "Fetched posts must be available to the conversation renderer without a Home feed render");
  assert.ok(opener.includes('await openThread(postId,String(destination.commentId||""));' ), "The exact comment target must be passed to the Conversation dialog");
  assert.doesNotMatch(opener, /active="home"|render\(\)|post-"\+postId|scrollIntoView/, "Notification navigation must not depend on a Home feed DOM element");
  const liveToast = extract(frontend, "function showLiveNotificationToast(item){", "async function refreshLiveNotifications()");
  assert.match(liveToast, /openNotificationDestination\(resolveNotificationDestination\(notification\)\)/, "Live notification toasts must open the same exact destination");
  assert.doesNotMatch(liveToast, /openNotificationCenter\(\)/, "A live notification toast must not make users search the notification centre again");
  const thread = extract(frontend, "async function openThread(postId,focusCommentId=\"\"){", "function bindMentionAutocomplete");
  assert.match(thread, /role="dialog" aria-modal="true" aria-label="Post conversation"/);
  assert.match(thread, /data-thread-comment-id/);
  assert.match(thread, /target\.scrollIntoView\(\{behavior:"smooth",block:"center"\}\)/);

  const state = { opened: [], notices: [], fetches: 0 };
  const context = {
    posts: [],
    findPostById(id) { return context.posts.find(item => String(item.id) === String(id)) || null; },
    apiRequest: async path => { state.fetches++; assert.equal(path, "/v1/posts/post-42"); return { post: { id: "post-42", content: "Exact post", author: { id: "author-1" }, createdAt: "2026-12-06T00:00:00Z" } }; },
    normalizeApiFeedItems: items => items.map(item => ({ id: item.id, text: item.content, authorId: item.author?.id, createdAt: item.createdAt })),
    showGomoNotice: message => state.notices.push(message),
    openThread: async (...args) => state.opened.push(args),
    encodeURIComponent,
    Date
  };
  const openNotificationPost = vm.runInNewContext("(" + opener + ")", context);
  const opened = await openNotificationPost({ postId: "post-42", commentId: "comment-9" });
  assert.equal(opened, true);
  assert.equal(state.fetches, 1);
  assert.equal(context.posts[0].id, "post-42");
  assert.deepEqual(state.opened, [["post-42", "comment-9"]]);
  assert.deepEqual(state.notices, []);
});

test("Request notifications and post interactions resolve to their intended destinations", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(resolveNotificationDestination({ type: "message_request" }))), {
    kind: "requests", tab: "requests", scrollTarget: "connect-message-requests"
  });
  assert.deepEqual(JSON.parse(JSON.stringify(resolveNotificationDestination({ type: "friend_request" }))), {
    kind: "requests", tab: "requests", scrollTarget: "connect-friend-requests"
  });
  assert.deepEqual(JSON.parse(JSON.stringify(resolveNotificationDestination({ type: "comment", postId: "post-3" }))), {
    kind: "post", postId: "post-3"
  });
});


test("Conference invitation notifications open the exact meeting instead of Messenger or Home", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(resolveNotificationDestination({
    type: "conference_invite",
    entityId: "meeting-123",
  }))), {
    kind: "conference",
    conferenceId: "meeting-123",
  });
  assert.match(frontend, /destination\.kind==="conference"\)\{window\.location\.href="\.\/conference\.html\?meeting="/);
});


test("Incoming Conference push carries an actionable meeting identity", () => {
  const sender = extract(worker, "async function notifyPushDevices(", "\nfunction validPostMusic(");
  assert.match(sender, /conferenceId:notification\.type==="conference_invite"\?\(notification\.conferenceId\|\|notification\.groupCallId\|\|null\):null/);
  assert.match(sender, /\["call","conference_invite"\]\.includes\(notification\.type\)/);
  assert.match(sender, /action:"answer",title:"Accept"/);
  assert.match(sender, /action:"decline",title:"Decline"/);
  assert.match(swSource, /data\.conferenceId\|\|null/);
  assert.match(swSource, /targetUrl\.searchParams\.set\("meeting",notificationData\.conferenceId\)/);
  assert.match(swSource, /targetUrl\.searchParams\.set\("gomogieCallAction",event\.action\)/);
  assert.match(conferenceSource, /action==="answer"\?fromUrl/);
  assert.match(conferenceSource, /body:\{action:"decline"\}/);
});

test("Push alerts request vibration for ordinary notifications and stronger vibration for calls", () => {
  assert.match(swSource, /vibrate:isCall\?\[250,120,250,120,500\]:\[120,70,120\]/);
  assert.match(swSource, /silent:false/);
  assert.match(swSource, /requireInteraction:isCall/);
});
