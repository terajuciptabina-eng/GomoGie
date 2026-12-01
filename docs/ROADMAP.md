# GomoGie — Roadmap

## Phase 0 — Foundation
- [x] Create public GitHub repository.
- [x] Commit initial product and technical foundation documents.
- [ ] Establish source structure and contribution rules.
- [ ] Add automated checks.
- [ ] Establish visual identity and design tokens.
- [x] Confirm official product name: GomoGie.
- [x] Set direction: independent native social platform, not external social-feed aggregator.
- [x] Set principle: core user experience is free-first, with transparent fair-use limits.

## Phase 1 — Interactive prototype
- [ ] Responsive app shell and navigation.
- [ ] Home feed and post composer.
- [ ] Pulse topics and discovery.
- [ ] Watch video discovery mock.
- [ ] Communities directory and detail.
- [ ] Messaging inbox and conversation mock.
- [ ] Notifications, search and profile mock.
- [x] Synthetic fixture provenance retained internally; public interface uses one site-wide sample-content notice instead of per-account labels.
- [ ] Test desktop, iPad Safari and iPhone layouts.
- [ ] Publish prototype through GitHub Pages.

## Phase 2 — Production architecture
- [ ] Select backend, database and object storage after requirements and cost review.
- [ ] Define authentication, sessions and account recovery.
- [ ] Define API contracts and authorisation matrix.
- [ ] Implement core account, profile and social graph services.
- [ ] Implement content, feed and interaction persistence.
- [ ] Add media storage, scanning and processing pipeline.
- [ ] Define transparent fair-use quotas for media, messaging and other resource-intensive features.
- [ ] Add cost monitoring, budget alerts and abuse controls.
- [ ] Add moderation/reporting and audit controls.
- [ ] Add observability, backups and recovery tests.

## Phase 3 — Controlled beta
- [ ] Messaging and realtime delivery.
- [ ] Communities and moderation workflows.
- [ ] Search and discovery.
- [ ] Privacy, security and performance testing.
- [ ] Validate free-tier operating costs under realistic usage.
- [ ] Closed beta with feedback and incident procedures.

## Phase 4 — Public launch readiness
- [ ] Legal, privacy, terms and community standards review.
- [ ] Trademark/domain clearance.
- [ ] Accessibility and security assessment.
- [ ] Operational support and moderation coverage.
- [ ] Launch transparent advertising/sponsorship or optional services only if sustainable and appropriate.
- [ ] Preserve free access to core social participation.

Roadmap completion must reflect verified implementation, not planned work.


## Phase 1A — Synthetic dataset and prototype shell
- [x] Create 1,000 internally tagged synthetic account fixtures.
- [x] Create 120 internally tagged synthetic post fixtures with public-media references.
- [x] Add a responsive static prototype shell and six navigation areas.
- [ ] Verify each public image/video URL and source page in a browser.
- [ ] Replace any unavailable media links and record asset-level source details.
- [ ] Test all navigation and interactions on desktop, iPad Safari and iPhone.
- [ ] Publish to GitHub Pages and verify the deployed URL.
- [x] Review synthetic-data disclosure and ensure fixture counts are not used as traction metrics.

## Phase 1B — Feature-depth prototype
- [x] Add Stories cards, authenticated image upload, full-screen viewer and create-story flow with a 24-hour expiry; production activation remains subject to deployment and browser verification.
- [ ] Add Instagram-style photo carousel and profile grid.
- [ ] Add vertical Watch player with distinct For You and Following tabs.
- [ ] Add video channel pages, long-form player and playlists.
- [ ] Add post replies, quote reposts and hashtag search.
- [ ] Add community membership, roles and events mock flows.
- [ ] Add messaging conversation UI with clear simulation label.
- [ ] Add profile settings, privacy controls and report/block mock flows.



## Stories implementation — 1 December 2026

- [x] Add additive D1 schema for expiring Stories and author/expiry indexes (migration 0044).
- [x] Add authenticated Stories read/create/delete API with public, followers and friends audience checks.
- [x] Reuse the existing validated image upload pipeline; Story media is isolated from normal post attachments.
- [x] Add a Facebook-inspired horizontal Stories rail, image composer, full-screen viewer, progress indicator and owner deletion.
- [x] Add scheduled expiry cleanup for Story records and their R2 media objects.
- [ ] Verify migration, Worker deployment, upload, audience visibility and expiry against production accounts.
- [ ] Complete real-device browser QA on iPhone Safari, iPad Safari and desktop.

Source implementation is committed. Do not declare Stories production-ready until the deployment and browser checks above pass.


## Profile experience prototype
- [x] Profile header with cover photo and avatar.
- [x] Display name, handle, bio, location, website and join year.
- [x] Posts, followers and following summary.
- [x] Profile post grid with image and video tiles.
- [x] Posts, Videos and Saved tabs.
- [x] Edit profile demo form with local avatar/cover preview.
- [x] Open a profile from a feed post or the top-right profile avatar.
- [x] Discover profiles through search and profile directory.
- [ ] Persist profile edits, follows and saved posts using a secure backend after authentication is implemented.
- [ ] Implement real upload, image processing, privacy settings, block/report and follow relationship APIs.

## Production integration progress — 25 November 2026

- [x] Cloudflare Worker authentication: login, `/v1/auth/me` verification and remembered-session renewal; manually verified by the project owner across page refresh and a full browser close/reopen.
- [x] Authenticated Following feed API and Home feed tabs: own posts plus posts from accepted follow relationships; pending private-account requests are excluded.
- [ ] Verify Following feed with two real test accounts, including public follow, private pending follow, unfollow and own private post cases.
- [ ] Complete server-side privacy/visibility audit across feed, profile, post, comment, media, search and notifications routes.
- [ ] Complete rate limiting, account recovery, email verification and session revocation before opening registration broadly.


## Video delivery — 25 November 2026

- [x] Add D1 schema for video assets and post-video links (migration 0003).
- [x] Add authenticated MP4 upload to R2 and public byte-range video delivery in Worker source.
- [x] Add video post attachment and feed serialization.
- [x] Add frontend video picker/preview/publish flow.
- [ ] Apply migration 0003 to production D1.
- [ ] Deploy updated Cloudflare Worker.
- [ ] Verify upload, Safari playback/seek/audio using real member accounts.
- [ ] Add transcoding/codec inspection, thumbnail generation, media moderation and usage quotas before broad public video uploads.


## Communities implementation — 26 November 2026

- [x] Add additive Cloudflare D1 schema for communities, memberships, roles, community-post links, rules, events and reports (migration 0013).
- [x] Add authenticated Worker routes for community discovery, creation, detail, owner edit/delete, join/leave, membership lookup, community posts, rules, events, reports and member status/role changes.
- [x] Enforce public/private/approval visibility and active-membership checks in the Worker.
- [x] Replace the Communities synthetic-interest directory with a live API-backed directory, create flow, detail view, join/leave, member list, post composer and event/report interactions.
- [ ] Apply migration 0013 to the production `gomogie-db` D1 database.
- [ ] Deploy the updated Worker and verify all Communities routes against real accounts.
- [ ] Complete browser QA for desktop, iPad Safari and iPhone, including private-community requests, moderator actions, report review and event creation.
- [ ] Add full community rule/event administration UI and report-review queue UI before declaring the Communities module release-complete.

Source implementation is committed, but production activation and the remaining moderation/admin UI checks are not yet verified.