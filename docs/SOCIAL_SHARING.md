# GomoGie Dynamic Social Sharing

## Purpose
Links shared outside GomoGie must return server-rendered metadata to social crawlers. GitHub Pages serves the app shell and cannot generate per-record Open Graph tags at request time, so crawler-facing share URLs are handled by the existing Cloudflare Worker.

## Supported routes
- `/share/post/{post-id}` — public, published posts and Watch/Reel posts; uses the first attached image when it is an image.
- `/share/community/{slug}` — public communities only; uses the saved community cover image.
- `/share/profile/{username}` — public profiles only; uses cover image, then avatar.
- `/share/marketplace/{listing-id}` — active Marketplace listings only; uses the listing's real image and current listing details.

Private, approval-only, unpublished, inactive or missing content returns a generic 404 and does not reveal its title, description, image or membership details.

## Metadata and navigation
The Worker returns server-rendered Open Graph and Twitter large-image metadata. The `og:url` is the unique crawler-facing share URL so each object has a distinct preview identity. Social crawlers receive the metadata page without JavaScript navigation. A normal browser visit automatically opens the exact GomoGie destination; the visible **Open in GomoGie** action remains available as a manual fallback.

The app resolves all supported destinations after session restoration and retries the pending destination after sign-in:
- Community: `https://hellogomogie.com/?community={slug}` — opens that exact community.
- Marketplace: `https://hellogomogie.com/?marketplace={type}&listing={id}` — opens that exact active listing.
- Post: `https://hellogomogie.com/#post-{id}` — fetches that exact post by ID, inserts it into the Home feed if it is not already loaded, and scrolls directly to its post card.
- Profile: `https://hellogomogie.com/#profile-{username}` — fetches that public profile by username and opens its profile page, even when it was not previously cached.

If an object has no suitable image, the branded GomoGie 1200×630 fallback is used.

## Current hosting constraint
The production app domain `hellogomogie.com` remains on GitHub Pages. GitHub Pages cannot route dynamic paths to a Worker, and this change does not alter DNS or move the frontend. Therefore the first release shares crawler URLs on the existing Worker hostname:
`https://share.hellogomogie.com/share/...`

A branded `share.hellogomogie.com` hostname can replace this only after DNS/Cloudflare zone routing is configured and verified.

## Cache and refresh
The Worker response uses a short public cache lifetime. Social platforms may retain their own preview cache; after publishing or changing content, use the platform's link-preview debugger/rescrape action to request fresh metadata. The app's existing `/v1/link-preview` endpoint is separate from crawler-facing social sharing.
