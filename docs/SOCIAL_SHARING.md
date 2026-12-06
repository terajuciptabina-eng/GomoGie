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

## Hosting
The production app domain `hellogomogie.com` remains on GitHub Pages. The Cloudflare Worker serves crawler-facing routes on the configured `share.hellogomogie.com` hostname:
`https://share.hellogomogie.com/share/...`

This keeps the app shell and dynamic social-preview routes on their appropriate hosts. The frontend is not moved, and the app-domain DNS is not changed by this sharing flow.

## Cache and refresh
The Worker response uses a short public cache lifetime. Social platforms may retain their own preview cache; after publishing or changing content, use the platform's link-preview debugger/rescrape action to request fresh metadata. The app's existing `/v1/link-preview` endpoint is separate from crawler-facing social sharing.


## Compact public post links

Public post and Reel links can also use the compact `/r/{22-character-code}` route on `share.hellogomogie.com`. The code is a reversible Base64URL encoding of the post UUID, so it requires no additional D1 table or lookup. The Worker resolves it to the existing public-only post metadata handler; private, unpublished, removed or unavailable posts continue to return the same generic 404. The original `/share/post/{post-id}` URLs remain supported. Short links retain crawler-readable Open Graph/Twitter metadata and open the exact post in the canonical GomoGie app. The Share dialog displays the compact URL and copies/shares that same URL.
