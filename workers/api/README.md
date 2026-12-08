# GomoGie Cloudflare Workers API

This Worker targets the existing `gomogie-db` D1 schema. It does not create, drop, or rename the user's existing tables.

## Implemented routes

## Group conversations and calling

Messenger now has an initial group conversation and group calling implementation:
- Create a group with 3–6 total participants; members must be accepted friends of the creator.
- The creator can add or remove members; non-creators can leave the group.
- Group conversations appear in the Messenger inbox and group messages notify all members.
- `GET /v1/conversations/{id}/members` lists participants; `POST` adds members and `DELETE` removes a member or lets a member leave.
- `POST /v1/conversations/{id}/group-call` creates a voice/video invitation session; `GET` returns the signed-in member's active/invited session; `PATCH` accepts, declines, leaves, or ends a session (only the initiator can end the whole session).
- Group WebRTC offers, answers, ICE and lifecycle events are target-addressed to one participant in the same conversation.
- The current media topology is peer-to-peer mesh with a six-participant ceiling, not an SFU.

The schema is in `workers/api/sql/0047_messenger_group_calls.sql` and the Worker deployment workflow applies it only outside pull-request validation.

**Release gates:** group-call peers request short-lived Cloudflare TURN credentials from the authenticated `/v1/realtime/turn-credentials` endpoint and fall back to public STUN only when TURN is unavailable. Configure `REALTIME_TURN_TOKEN_ID` and `REALTIME_TURN_TOKEN_SECRET` as Worker secrets, then verify relay candidates and restrictive-NAT connectivity before production release. Real iPhone/iPad Safari and desktop testing is still required for restrictive NATs, background/foreground transitions, notification Answer/Decline actions, camera/microphone permissions, reconnect/rejoin, and sustained multi-party video. Mesh load increases with every participant, so retain the six-person cap until device testing supports a change. Group-call history rendering is not yet included.

## Schema verified from Cloudflare D1 Console screenshots

The API uses the existing table/column names:

- `users`: id, email, username, password_hash, status, created_at, updated_at
- `profiles`: user_id, display_name, bio, avatar_url, cover_url, website, location, is_private, created_at, updated_at
- `posts`: id, user_id, content, visibility, status, comments_enabled, created_at, updated_at
- `reactions`: user_id, post_id, reaction_type, created_at
- `comments`: id, post_id, user_id, parent_id, content, status, created_at, updated_at
- `follows`: follower_id, following_id, status, created_at
- `conversations`: id, type, title, created_by, created_at
- `conversation_members`: conversation_id, user_id, joined_at, last_read_at
- `messages`: id, conversation_id, sender_id, content, media_id, status, created_at, edited_at
- `media_assets`, `post_media`, `notifications`, `reports`

The D1 screenshots show these are SQLite/D1 tables. The PostgreSQL migration under `backend/migrations` is a separate, unused alternative and must not be applied to this D1 database.

## Friends, followers and message requests (migration 0019)

Apply `sql/0019_relationships_and_message_requests.sql` to the existing `gomogie-db` D1 database before using the relationship endpoints. This migration is additive and safe to re-run.

- Friendships are explicit two-way relationships: a request becomes a friendship only after the recipient accepts it (or reciprocates an existing pending request).
- Follows remain independent one-way relationships. Mutual follows do not automatically create friendships, and removing a friend does not silently change either follow.
- Non-friends may start a direct conversation as a Message Request. The sender can send one introductory message; the recipient must accept before either side can continue.
- Existing direct conversations are treated as accepted and remain in the Messages inbox.
- Friends can start accepted direct conversations immediately.
- Connect UI groups Friends, Requests and Messages; friend requests and message requests are kept separate from the normal inbox.

## Communities

Additive D1 migrations: `sql/0013_communities.sql` and `sql/0053_community_discovery_categories.sql`. The Worker exposes authenticated directory/search, create, detail/update/delete, join/leave, member directory and role/status moderation, posts, rules, events and report routes. Public communities are discoverable; private communities are disclosed only to members/owners; approval-required communities are discoverable but require an owner/moderator to approve membership. Owners can assign or remove moderators; owners and moderators can approve/reject requests and process community reports. Discovery supports the categories Architecture, Business, Education, Entertainment, Lifestyle, Music, Photography, Sports, Technology, Travel, Other and General, with Popular (member-count) and Newest sorting. Existing communities default to General. The directory category migration is applied idempotently by the Cloudflare Worker deployment workflow. Post publishing currently supports text content; richer media, polls, post reactions and pinned-post controls remain future work.

## Media uploads

See [Media Upload — Implementation & Operations Guide](../../docs/MEDIA_UPLOAD.md) for the R2 architecture, additive D1 migration, upload API, security checks, deployment and acceptance tests. Image uploads require the configured MEDIA_BUCKET R2 binding and the 0002_media_storage.sql migration.

Implemented image routes:

- POST /v1/media — authenticated multipart image upload (avatar, cover, post; JPEG/PNG/WebP/GIF; maximum 8 MiB).
- GET /v1/media/:mediaId — public delivery for media marked ready.
- POST /v1/posts accepts an owned mediaId and attaches the uploaded image to the post.

## Developer Console operations

The authenticated Developer Console exposes role-gated operations:

- `GET /v1/developer/system` — Super Admin-only D1 and R2 dependency checks.
- `GET /v1/developer/news/sources` — Admin/Moderator/Super Admin read-only Pulse source monitor, including feed URL, active state, last attempt/success, HTTP status, ingestion counts, published count and last error.
- `POST /v1/developer/news/sources/:id/action` — Test a feed without ingestion, activate/deactivate it, or retire it while preserving historical articles. Three consecutive HTTP 404/410 responses automatically deactivate a source; other failures remain visible for review.
- `GET /v1/developer/settings` — Super Admin-only safe runtime configuration summary and persisted Auto Posting schedule; secrets are never returned.
- `PATCH /v1/developer/settings` — Super Admin-only validation and audit-logged Auto Posting configuration update.
- `POST /v1/developer/auto-post/publish-now` — Super Admin-only manual Pulse/Watch discovery publishing with duplicate protection and the scheduler run lock.
- `GET /v1/developer/users?q=&status=&limit=&offset=` — Admin/Support/Super Admin account directory; returns public operational fields only, never email or credential hashes.
- `PATCH /v1/developer/users/:id/status` — Admin/Super Admin activate or deactivate a member account, revoking existing sessions and writing an audit record. Self-status changes and changes to another Developer account by non-Super-Admin roles are blocked; accounts pending deletion cannot be changed.
- `PATCH /v1/developer/users/:id/username` — Super Admin-only username change for any existing account, including other developer accounts and the Super Admin account; validates the 3–24 character username format, enforces case-insensitive uniqueness, preserves the account ID and relationships, and records old/new usernames in the developer audit log.
- `GET /v1/developer/reports?status=open|reviewed|dismissed|actioned|all` — Admin/Moderator/Super Admin community-report queue.
- `PATCH /v1/developer/reports/:id` — Admin/Moderator/Super Admin report workflow status update, recorded in the developer audit log.
- `GET /v1/developer/analytics` — Admin/Analyst/Super Admin aggregate totals and 14-day user/post activity.
- `GET /v1/developer/audit?q=&action=&limit=&offset=` — Admin/Analyst/Super Admin searchable, paginated audit history.
  - Supports actor username/ID search, action, current administrator role, target type and inclusive date-range filters; returns actor identity, current role and daily summary counts.
  - CSV export is bounded to the latest 5,000 matching records. Failed-action totals include only failures explicitly recorded by the application; role filtering reflects the actor's current role, not a historical role snapshot.
  - Audit records are append-only through the application API and cannot be edited or deleted through Developer Console.
- `GET/POST /v1/developer/admins`, role update and revoke — Super Admin-only access governance.

The frontend surfaces User Management, Community Reports, Platform Analytics, System Health and a safe runtime Platform Settings view according to the server-returned role capabilities. Auto Posting is configurable by Super Admin. The configuration controls when and which eligible discoveries are shared, but every generated post is published only by the dedicated active `GomoGie` platform account; the signed-in Super Admin never becomes the post author. The scheduler defaults to the existing hourly cadence and both Pulse/Watch sections, and is evaluated by the every-minute Worker Cron against D1's persisted due time; an atomic lock prevents overlapping scheduled/manual runs. User Management supports account search and controlled activate/deactivate actions for Admin/Super Admin. Super Admin can also change any account username; this does not change the account ID or expose email, password hashes or permanent deletion controls. The community report queue updates report workflow status only; it does not itself remove content or ban accounts. The system check is a dependency probe, not full observability or an uptime guarantee.

## Configure and deploy

1. Create/select the Worker named `gomogie-api` in Cloudflare Workers & Pages.
2. Add a D1 database binding named `DB` pointing to the existing `gomogie-db` database. If using Wrangler, copy the database ID from the D1 database details into `wrangler.toml`.
3. Set `ALLOWED_ORIGINS` to the exact production frontend origin: `https://hellogomogie.com`. Do not include the legacy GitHub Pages origin or insecure HTTP origin.
4. Set a strong secret named `JWT_SECRET` (at least 32 characters) through Cloudflare Worker Secrets. Never commit it to Git.
5. Deploy this Worker from this directory using Wrangler after authenticating the Cloudflare account.

Example commands from this directory:

```sh
npm install --save-dev wrangler
npx wrangler login
npx wrangler secret put JWT_SECRET
npx wrangler deploy
```

Do not paste credentials, API tokens, database IDs containing secrets, or the JWT secret into chat or Git.

## Security hardening applied

The current Worker source validates JWT structure and claims, checks that the account is still active in D1 on protected requests, bounds JSON request bodies to 64 KiB, and adds baseline response security headers. See [API security audit](../../docs/API_SECURITY_AUDIT.md) for the exact scope and remaining release blockers.

## Current limits

- Public registration is controlled by the deployment owner through `ALLOW_REGISTRATION`; do not change the configured value without the owner's explicit instruction.

- Email verification and password reset are not implemented.
- Access JWTs currently have a 30-day expiry and are renewed through the authenticated `/v1/auth/remember` endpoint. This is not a refresh-token rotation or server-side revocable session system.
- The public feed returns public posts. The authenticated Following feed returns the signed-in user's own posts and posts from accepted follow relationships; pending private-account requests do not expose posts. A complete privacy/visibility audit across every endpoint and surface is still required.
- Image upload and R2 delivery are implemented in the Worker source. They require the additive D1 media migration and an existing R2 bucket bound as MEDIA_BUCKET; see the media guide. Video upload and byte-range delivery are implemented in source and require migration 0003 plus Worker deployment; video transcoding, codec inspection, thumbnail generation, moderation, resizing, EXIF stripping, quota enforcement and orphan cleanup are not implemented. Direct messaging supports text, multiple image/video/file attachments, recorded voice messages, and authenticated real-time message-created events over a per-conversation Durable Object WebSocket room. The browser obtains a single-use, 60-second ticket through the authenticated API before opening the socket; the Worker consumes the ticket and verifies conversation membership before upgrading. The room broadcasts message IDs only, and clients reload the authoritative message history through the existing authenticated endpoint. Message notifications continue through the existing in-app/Web Push pipeline. Group conversations and peer-to-peer group voice/video calling are implemented in the current draft branch but are not deployed; group-call history, TURN relay configuration and real-device validation remain release gates. Message editing/deletion, typing indicators and full group presence are not implemented yet.
- Configure Cloudflare rate limiting before public exposure. The current Worker code does not yet bind to a rate-limiting namespace.
- Do not expose this API to public registration until security review, abuse controls and account recovery are complete.

A successful readiness response proves only that the Worker can query D1. It does not mean the whole social platform is production-ready.


## Viral News

- `GET /v1/news?mode=global` — global discovery feed.
- `GET /v1/news?mode=for-you` — personalised region/interests feed for signed-in members; anonymous requests receive global stories.
- `GET /v1/news/preferences` and `PUT /v1/news/preferences` — read/update member region and category interests.
- Cloudflare Cron Trigger ingests the configured BERNAMA English RSS source every 15 minutes.
- Additive D1 migration: `sql/0004_viral_news.sql`.
- News cards are attributed and link to the publisher. The system stores only RSS headlines and short descriptions; it does not copy full articles or publisher images. Confirm publisher rights before public/commercial launch.


## Account management (migration 0015)

Apply `sql/0015_account_management.sql` and then `sql/0016_session_revocation.sql` to the existing `gomogie-db` D1 database before deploying the updated Worker.

- `PUT /v1/account/username` — change username with current-password confirmation and uniqueness check.
- `PUT /v1/account/password` — change password after verifying the current password; other issued sessions are revoked.
- `POST /v1/account/logout-all` — revoke all other sessions after current-password confirmation; the current device receives a replacement token.
- `POST /v1/account/deactivate` — deactivate the account; a successful password login reactivates it.
- `POST /v1/account/delete` — schedule deletion after 30 days; a successful password login during the recovery window cancels the request.
- `PUT /v1/auth/me` now accepts `isPrivate` to update public/private profile visibility.

The existing 15-minute Cron Trigger also processes due deletion requests. At the end of the recovery period the Worker removes the member's posts, comments, reactions, follows, notifications, sent messages, memberships, and uploaded media, then anonymises the remaining account identity so foreign-key relationships in other members' records are not broken.

Email changes remain disabled until an email-verification delivery flow is configured. JWTs carry a database-backed session version. Password changes, deactivation, deletion requests and Log out all devices increment that version and revoke older tokens.


## Google and Facebook OAuth

OAuth is handled by this Worker; provider tokens and client secrets never reach the browser. The frontend receives a short-lived, one-time handoff code and exchanges it for the existing GomoGie JWT. Google ID tokens are signature-verified against Google's published signing keys and must have a verified email. OAuth state is bound to a short-lived HttpOnly/Secure/SameSite=Lax cookie. Login handoff codes expire after two minutes and are single-use.

Apply the additive migration before enabling the provider buttons:
```sh
npx wrangler d1 migrations apply gomogie-db --remote
```

Configure these Worker secrets (never commit their values):
```sh
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put FACEBOOK_APP_ID
npx wrangler secret put FACEBOOK_APP_SECRET
```

Register these exact redirect URIs with the providers:
- Google: `https://share.hellogomogie.com/v1/auth/oauth/google/callback`
- Facebook: `https://share.hellogomogie.com/v1/auth/oauth/facebook/callback`

The provider app must be configured for the appropriate web OAuth product and production/live mode before public use. Google requests only `openid email profile`; Facebook requests only `email,public_profile`. No Gmail, friend-list, photo or posting permissions are requested.

`OAUTH_FRONTEND_URL` is a non-secret Worker variable set in `wrangler.toml`. Keep it pointed at the canonical production frontend URL `https://hellogomogie.com/`, not the legacy GitHub Pages URL. OAuth start and provider callback routes must both use `https://share.hellogomogie.com` so the state cookie remains scoped to the same host for the full redirect round-trip. New OAuth-created accounts obey `ALLOW_REGISTRATION`; existing linked identities can still sign in when registration is closed. A verified Google email may be linked to an existing account. Facebook identities are not auto-linked to an existing email; the user must use the original sign-in method until a separate authenticated account-link flow is implemented.

Do not deploy the Worker with OAuth enabled until migration 0028 is applied and all four provider secrets are configured. Missing credentials return a safe configuration error; they do not affect password login.

## Creator Studio impression analytics

Migration `0057_creator_post_impressions.sql` creates the deduplicated impression event store. The Cloudflare Worker deployment workflow applies this additive migration before deploying the Worker.

Authenticated endpoints:

- `POST /v1/analytics/impressions` with `{ "postId": "<published-post-uuid>" }` records at most one impression per viewer, post and UTC day.
- `GET /v1/users/:username/analytics?days=7|30|90` returns `reach`, the distinct authenticated accounts that viewed the creator's posts, and `impressions`, the deduplicated post-view events in the requested range.

The analytics read endpoint is owner-only. Impression writes reject unavailable posts and enforce the same public, follower, friend and Community visibility checks as post reads. Creator self-views and guest sessions are not counted. The frontend sends an event after at least 50% of a verified post card remains visible for one second.

This is the first measurement increment only. It does not yet measure guest reach, video plays, watch time, click-through, or a full engagement breakdown. Do not present these as available until their event collection and reporting are implemented.



## Unified post and comment reactions

Post reactions remain in the existing `reactions` table. Per-comment and per-reply reactions use the additive `comment_reactions` table from `sql/0059_comment_reactions.sql`; each authenticated user has at most one reaction per comment. Both production Worker deployment workflows apply this migration idempotently before deploying the Worker.

- Read comment reaction state from `GET /v1/posts/:postId/comments` (`reactionCount` and `myReaction`).
- Toggle a comment or reply with `POST` / `DELETE` `/v1/posts/:postId/comments/:commentId/reactions`.
- Post reaction endpoints return the authoritative `reactionCount` and `myReaction` after each change.
- The Pages client shares one in-flight guard and one server-confirmed state update path across Home, Following, Watch/Reels and Community.

### Video watch analytics

Migration `0060_creator_video_watch_analytics.sql` adds private creator video session records. Authenticated playback heartbeats are accepted only for published, visible video posts; each server-measured interval is capped at 15 seconds, watch duration is capped at one hour per session, and a video view is counted after three accumulated seconds. The owner-only Creator analytics endpoint includes video views, measured watch time, post likes and published comments for the selected 7/30/90-day range. Client-supplied watch duration is never trusted.
