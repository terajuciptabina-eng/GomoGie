# GomoGie

**Connect. Share. Discover.**

GomoGie is an independent social platform where people can share moments, follow conversations, watch videos, join communities and communicate in one place.

## Product direction

GomoGie is its own social network. It is not an aggregator for Facebook, YouTube, Instagram, X or other external platforms, and its core experience must not depend on their APIs.

**Free-first commitment:** core social features are intended to remain free for users. The product must be designed for sustainable operation without mandatory subscriptions or hidden charges. This does not mean infrastructure has zero cost or that storage and usage can be unlimited; fair-use limits and any optional paid services must be transparent.

## Project status

- Repository: public, GitHub-first
- Default branch: `main`
- Current phase: product specification and foundation
- Initial delivery: responsive interactive prototype with a site-wide sample-content notice and internally tagged synthetic fixtures
- Frontend publishing: GitHub Pages via the repository's `Deploy GomoGie to GitHub Pages` Actions workflow
- Official production URL: https://hellogomogie.com/
- Legacy `terajuciptabina-eng.github.io/GomoGie` URL: superseded; do not use as the product URL

> GitHub Pages is static hosting. It is not the backend for production authentication, persistent user data, messaging, uploads or video processing. Those capabilities require separately designed backend services.

## Core product areas

1. **Feed** — text, image, link, and video posts; reactions, comments, sharing and reposts.
2. **Pulse** — short updates, topics, hashtags and discovery.
3. **Watch** — short and long videos, creator channels and playlists.
4. **Communities** — public/private communities, membership and moderation.
5. **Connect** — direct and group messaging.
6. **Studio** — creator tools, publishing workflow and analytics.
7. **Conference** — dedicated online meetings with audio/video, screen presentation, meeting chat and invitation links. Messenger calls remain separate.

## Documentation

- [Master specification](docs/MASTER_SPECIFICATION.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Cloudflare D1 cutover and Worker API](docs/CLOUDFLARE_D1_CUTOVER.md)
- [Cloudflare Worker API setup](workers/api/README.md)
- [Data model](docs/DATA_MODEL.md)
- [Roadmap](docs/ROADMAP.md)
- [Development rules](docs/DEVELOPMENT_RULES.md)
- [Brand identity](docs/BRAND_IDENTITY.md)\n- [PWA installation, updates and offline behaviour](docs/PWA.md)
- [Reference-matched master wordmark (SVG)](assets/brand/GomoGie-wordmark.svg)
- [Transparent master wordmark (SVG)](assets/brand/GomoGie-wordmark-transparent.svg)
- [Favicon (SVG)](assets/brand/favicon.svg)
- [Brand CSS tokens](assets/brand/brand-tokens.css)

## Guiding principles

- Build GomoGie as an independent product from a clean foundation.
- Keep core user features free; do not require a subscription to participate.
- Prefer sustainable, transparent monetisation such as clearly labelled advertising, sponsorships or optional services.
- Do not make the product dependent on third-party social-network APIs.
- Audit before implementation and preserve evidence of decisions.
- Fix root causes rather than layering patches.
- Design responsive experiences for desktop, iPad Safari and iPhone.
- Treat privacy, safety, accessibility and moderation as core requirements.
- Never present synthetic demo content as real users or activity.

## Brand note

The product name is **GomoGie** only. Do not append a product-category suffix to the official name. Trademark, company-name, domain and handle clearance remain separate tasks and have not been certified by this repository setup.


## Combined product concept

GomoGie brings together ideas from Facebook (social graph and communities), Twitter/X (public conversation), Instagram (visual sharing and stories), YouTube (long-form video and channels), and TikTok (vertical short-video discovery). The result is one independent platform with its own UX and brand.

## Prototype dataset

- 1,000 fictional account fixtures, disclosed by the site-wide preview notice and internally tagged as synthetic.
- 120 synthetic posts with public stock-media references.
- Responsive prototype entry point: [index.html](index.html)
- [Demo accounts JSON](data/demo-accounts.json)
- [Demo posts JSON](data/demo-posts.json)
- [Demo data and media rights notes](docs/DEMO_DATA_AND_MEDIA.md)

All dataset content is illustrative. The interface displays a site-wide preview notice; the underlying records retain synthetic provenance metadata. They do not represent real members, user activity or product traction.
