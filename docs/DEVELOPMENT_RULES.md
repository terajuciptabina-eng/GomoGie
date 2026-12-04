# GomoGie — Development Rules

## Product identity and direction
- The official product name is **GomoGie** only. Do not append “Social” or another category suffix.
- Tagline: **Connect. Share. Discover.**
- Build GomoGie as an independent native social platform.
- Do not turn the core product into an aggregator of Facebook, YouTube, Instagram, X or other external social-network feeds.
- Do not make core product functionality dependent on third-party social-network APIs.

## Free-first commitment
- Core social participation must not require a subscription.
- Do not add hidden charges or surprise billing.
- Any optional paid service must be clearly described and priced before user commitment.
- Use transparent fair-use limits where infrastructure resources need protection.
- Do not promise unlimited storage, bandwidth, video processing or messaging.
- Consider advertising, sponsorship and optional services only with clear disclosure and privacy review; do not make monetisation a prerequisite for the prototype.

## Source control
- GitHub is the source of truth.
- Default branch is `main`.
- Work in small, reviewable commits.
- Do not rewrite history or force-push shared branches without explicit approval.
- Inspect current repository state before editing.
- Keep generated, temporary and secret files out of commits.

## Greenfield and evidence
- Build GomoGie from a clean foundation.
- Do not copy source code from other projects or third-party social platforms.
- Third-party libraries may be considered only after licence, security and maintenance review.
- Audit existing code and reproduce issues before changing behaviour.

## Engineering quality
- Fix root causes; do not stack speculative patches.
- Keep modules cohesive and boundaries explicit.
- Avoid unnecessary dependencies and premature microservices.
- Validate input and handle loading, empty, error and offline states.
- Use semantic HTML, keyboard support and accessible labels.
- Test responsive layouts on desktop, iPad Safari and iPhone.

## Service-worker cache version consistency
- `sw.js` is the source of truth for the active service-worker cache version. Bump it when app-shell changes require existing clients to fetch a fresh shell.
- A cache-version bump must update every dependent version assertion in the same change, including both GitHub Actions workflows, regression tests and any other repository references. Never update `sw.js` alone.
- Before committing a cache-version bump, search the entire repository for the previous version and confirm no stale assertions remain. Then inspect the diff and run both Pages and Cloudflare Worker validation workflows.
- Keep cache cleanup scoped to the GomoGie cache prefix and preserve unrelated origin caches. Confirm the deployed service worker activates and replaces the previous app shell before declaring the update complete.

## Frontend runtime and startup verification
- A successful syntax check or API smoke test alone does not prove that the application starts correctly. Verify the complete browser startup path.
- Exercise critical startup flows in a real browser runtime or a reliable browser automation environment, including iPhone Safari and the supported desktop viewport.
- Test asynchronous functions and Promise chains at runtime. When using an async IIFE, verify that it is actually invoked before chaining `.then()`, `.catch()` or `.finally()`; a function object is not the returned Promise.
- Keep startup failures observable: log the failing stage and actionable error details, and provide a safe retry path where appropriate. Do not expose secrets, tokens or private user data in diagnostics.
- Test the complete Home feed flow from app initialization through session restoration, public-feed loading, relationship-feed loading and rendering.
- Verify feed visibility for Friends, Followers, Following and Public using accounts with representative relationship states; do not treat a successful unauthenticated Public Feed response as proof that authenticated relationship feeds work.
- Test session persistence across refresh, app relaunch and tab navigation. A feed failure must not silently log out a valid user or destroy the session.
- Verify loading, empty, partial-success, timeout, offline and recoverable-error states. A failure in one optional feed source should not unnecessarily hide content successfully returned by another source.
- Add regression coverage for every production incident after fixing its root cause. The test must fail if the same defect is reintroduced.
- Before marking a fix complete, verify the deployed build in the actual target experience; green CI, successful deployment and backend health checks are necessary but not sufficient.

## Demo-data integrity
- Synthetic users, posts, messages, metrics and activity must be labelled as demo data.
- Never imply prototype actions are persisted or delivered to real users.
- Never include real personal data, passwords, API keys or secrets in fixtures.

## Security and privacy
- Frontend visibility is not authorisation.
- All production access control must be enforced server-side.
- Minimise collection and retention of personal data.
- Review upload handling, rate limits, abuse controls and account deletion.
- Keep secrets in secure environment configuration.
- OAuth provider secrets and access tokens stay server-side; never expose them to frontend JavaScript, URLs, logs or Git.
- Validate OAuth state against a short-lived HttpOnly/Secure/SameSite=Lax cookie; use PKCE and verify Google ID-token signatures, issuer, audience, nonce, expiry and verified email.
- Use short-lived, single-use OAuth handoff codes; do not put provider tokens or GomoGie JWTs in redirect URLs.
- New OAuth accounts must obey `ALLOW_REGISTRATION`; do not change that setting without the owner's explicit instruction.
- Do not automatically link an unverified provider email to an existing account. Account linking must require an authenticated session.

## Changes and verification
Before implementation:
1. Inspect relevant source and current Git state.
2. Identify the root cause or explicit acceptance criteria.
3. State affected files and expected behaviour.

After implementation:
1. Run relevant automated checks.
2. Inspect the resulting diff.
3. Verify the target experience at relevant viewport sizes.
4. Report exactly what changed, what passed and what remains incomplete.

Do not claim a feature, test, deployment or security property is complete without evidence.


## Synthetic users and public media
- Synthetic accounts must be clearly marked in UI and data; never present them as real users, customers, creators, followers or traction.
- Do not generate realistic personal details that could be mistaken for actual contact information. Use reserved demo domains if email examples are needed.
- Public stock media is not public domain by default. Check provider licence and each asset's third-party rights before use.
- Do not scrape or bulk-download images/videos from public websites.
- Do not use Unsplash bulk imagery as seed content for a competing social-media service; respect its competing-service restriction.
- Record source/provider and asset page for media references; remove or replace assets when licence status is uncertain.
- Do not imply identifiable people, brands or creators endorse GomoGie.
- Before public production, replace placeholder avatars and prototype stock media with user-consented uploads or appropriately licensed media.



## GomoGie visual identity and interaction rules
- Every user-facing screen, control, button, menu, form, modal, confirmation, input prompt, toast and empty/error state must use the established GomoGie visual system. Do not ship native browser or iOS `alert()`, `confirm()` or `prompt()` dialogs for application interactions.
- Use the existing GomoGie design tokens and palette: deep navy for primary actions, teal for brand emphasis and active states, pale mint for soft surfaces, white cards, subtle neutral borders, and the existing typography, spacing and rounded-corner language. Do not introduce unrelated colours, emoji/pawn substitutes, platform-default popup styling or one-off visual systems.
- All modal and dialog actions must be visibly branded, touch-friendly on iPhone, responsive to mobile safe areas, keyboard accessible, dismissible with Escape where appropriate, and provide clear loading, disabled, validation and error states.
- Use a shared GomoGie dialog/prompt/confirmation component for application messages and decisions. Informational feedback should use the GomoGie toast system; destructive actions require a clearly labelled in-app confirmation.
- Group member management must use the accepted-friends picker and visible member list. Never require users to remember or manually type usernames to add or remove group members. Respect the server-enforced six-member group limit and creator-only management permissions.
- Before every UI change, audit the complete affected interaction flow and nearby components for inconsistent buttons, icons, borders, surfaces, typography, states and native dialogs. Fix the underlying shared component or token where possible instead of patching individual screens.
- Add regression tests that prevent native application dialogs and unbranded controls from returning. Verify the actual iPhone Safari experience after deployment; passing CI alone is not proof of visual completion.


## Product language rules
- English is the default language for all GomoGie user-facing interface text, buttons, dialogs, toasts, validation messages, call states, server/API error messages and notifications.
- Do not display Malay text merely because the device, browser, network or server environment uses a Malay locale. Use another language only when the user explicitly selects that language in a supported language setting.
- Keep server diagnostics and internal error codes out of user-facing copy. Return a safe English explanation and a non-sensitive request reference when an unexpected server error occurs; correlate it with structured server logs.
- Translate known call and group-call API error codes into clear English guidance. Never show raw machine error codes or generic localized server text to users.

## CSS cascade and component ownership
- Keep each major component's default, responsive and state-specific styles in one clearly labelled source section wherever practical.
- Do not append a new override merely to counteract an older rule. Trace the selector, specificity, media query and component state; edit or remove the obsolete source rule instead.
- Distinguish intentional variants from dead overrides. Video mode, compact mode, fullscreen, call-active, reduced-motion and responsive rules are separate states when the runtime uses them; do not collapse or remove them without checking their selectors and behaviour.
- When consolidating CSS, preserve the last approved visual behaviour at desktop, iPad and iPhone widths. Keep safe-area insets, keyboard/viewport handling, scroll/touch behaviour and accessibility states.
- Remove only rules proven to be superseded or unreachable. Record uncertain overlaps in the technical-debt audit instead of guessing.
- Add or update regression assertions for the final cascade and critical state variants. Syntax checks do not prove layout correctness; verify on real Safari devices before declaring visual cleanup complete.
- Keep the technical-debt inventory in `docs/TECHNICAL_DEBT_AUDIT.md` current when a cleanup phase changes status.



## Public content and guest viewing
- Content explicitly published with a **Public** audience must be readable without signing in. This includes public Marketplace listings, public posts and their public media, public profiles, and public community pages/content.
- Public share URLs and in-app deep links must resolve to the exact public object; never replace a valid public destination with the Home screen or a login wall.
- Authentication is required for mutations and account-specific/private surfaces, including creating or managing listings, buying, bidding, favouriting, commenting, reacting, following, messaging, joining restricted communities, My Orders and My Listings.
- A valid or expired optional session may personalise a public GET response, but an invalid/expired bearer token must fall back to anonymous public access. It must not turn public content into a 401/login prompt.
- Public access must be enforced and filtered by the Worker/API. Frontend visibility is not an authorisation boundary. Followers-only, friends-only, private-profile and private-community content must remain protected server-side.
- Public post media and Marketplace listing images must be delivered to signed-out viewers when the parent content is public and active. Private or removed content must not become accessible by guessing a media URL.
- Add regression tests for guest viewing and for the separate authentication requirements on every write action. Verify the exact deep link in a signed-out browser session.

## Icon consistency and shared visual language
- An icon representing the same action, destination, feature or entity must use the same approved icon artwork and visual treatment everywhere in GomoGie. This applies across desktop, tablet and mobile, including sidebar navigation, bottom navigation, menus, headers, buttons, dialogs, notifications and feature screens.
- Use one shared icon registry/component or canonical icon asset per semantic meaning. Do not substitute different glyphs, emoji, platform-native symbols or independently redrawn variants for the same meaning.
- Keep icon geometry and styling consistent: SVG/viewBox, stroke or fill treatment, stroke width, line caps/joins, optical size, alignment and active/disabled states. Size may adapt responsively only when necessary, without changing the icon design.
- Reuse the same icon source in every UI surface; do not duplicate inline icon definitions or create screen-specific versions when a shared component can be used.
- Before adding or changing an icon, search for existing uses of that semantic icon and update/reuse the shared source. Audit desktop, iPad and iPhone layouts for visual parity.
- Add regression assertions or visual tests for shared icon reuse where practical. A UI change is not complete if the same function displays inconsistent icons on different screens or device sizes.

