# GomoGie Mailbox — Architecture Decision Record

Status: Proposed foundation; no production email/DNS changes have been made.
Date: 2026-12-11

## Goal

Build a first-party GomoGie webmail application for mailboxes on `@hellogomogie.com`, starting with a small owner-managed set of addresses (for example `admin@`, `support@`, and `info@`). Members must be able to receive, read, compose, reply to, forward, search, archive, and delete messages through a responsive web interface.

## Architecture decision

Use Cloudflare Email Routing for inbound SMTP reception and Worker email events, Cloudflare Email Sending for outbound delivery, the existing GomoGie Cloudflare Worker/API for authenticated application endpoints where appropriate, D1 for message/mailbox metadata, and R2 for raw MIME messages and attachment objects.

This means GomoGie owns the mailbox application, mailbox records, access rules, and stored message data. Cloudflare remains the underlying mail transport provider. This is not a self-hosted Postfix/Dovecot SMTP/IMAP server.

### Inbound path

1. An external sender delivers to the domain MX records managed by Cloudflare Email Routing.
2. A dedicated mail Worker receives the email event.
3. Validate the recipient against provisioned mailbox/alias records.
4. Apply basic abuse checks and idempotency using the RFC Message-ID plus recipient (with a safe fallback when Message-ID is absent).
5. Store the original raw MIME stream in R2 and message metadata/index fields in D1.
6. Return a controlled rejection for unknown recipients or disallowed messages; never silently discard accepted mail.
7. Record processing outcomes without logging message bodies, credentials, or private content.

### Outbound path

1. An authenticated mailbox user submits a compose/reply request to the mail API.
2. Validate sender mailbox ownership, recipient syntax, message size, attachment ownership, and abuse/rate limits.
3. Send through Cloudflare Email Sending.
4. Store the sent MIME/message record and provider message ID, and track queued/delivered/bounced/rejected outcomes where available.
5. Preserve threading headers (Message-ID, In-Reply-To, References) for replies.

Cloudflare's current documentation states that Workers Free with a sending domain can send only to verified destination addresses; Workers Paid with a sending domain can send to any recipient. Daily quotas are conservative initially and may change. Email Sending is currently labelled Beta. Confirm the actual account entitlement and current quota before claiming general outbound delivery is ready.

## Data boundaries

- D1: mailbox identities/aliases, mailbox membership and roles, message headers/index, folder and read state, thread references, delivery state, idempotency keys, audit metadata.
- R2: original raw MIME payloads and binary attachments. Do not place large raw messages in D1 or KV.
- Existing GomoGie social tables and production records must not be modified for this feature.
- Any D1 schema change must be additive, reviewed separately, and tested against a local/test database first. No production migration or SQL execution is authorised by this document.

## Security and privacy requirements

- Mailbox access must be enforced server-side; hiding a mailbox in the UI is not authorisation.
- Never expose raw R2 object keys as public URLs. Read messages/attachments through authenticated, authorised API routes or short-lived access.
- Use existing secure account authentication where appropriate, plus mailbox-level role checks.
- Keep Cloudflare API credentials and service secrets in Worker secrets only.
- Apply message-size limits, attachment validation, rate limits, anti-abuse controls, safe HTML rendering/sanitisation, and spam/quarantine handling.
- Do not log full email bodies, attachment content, passwords, or API tokens.
- Provide account/mailbox recovery and audit trails before public multi-user access.
- Design for retry-safe inbound processing to prevent duplicate messages.

## First release scope

- Owner/admin provisioned mailboxes and aliases.
- Inbox, Sent, Drafts, Archive, Spam, Trash.
- Read/unread, search, compose, reply, reply-all, forward, attachments.
- Responsive desktop/iPad/iPhone webmail.
- Delivery status and clear failure states.
- Basic spam controls and mailbox quotas.
- No public self-service mailbox registration in the first release.

## Explicit non-goals for v1

- No self-hosted SMTP/IMAP/POP3 server.
- No compatibility with Apple Mail, Outlook, or Thunderbird through IMAP/SMTP in v1.
- No DNS changes, MX cutover, or production mail routing until existing DNS records, current Cloudflare Email Service eligibility, and account sending limits are verified.
- No changes to the production GomoGie D1 database until a separate migration review and explicit approval.

If native mail-client compatibility becomes a requirement, evaluate a separate mail-server layer (for example Postfix/Dovecot or a maintained mail stack) with a VPS, static IP, outbound TCP 25 permission, matching reverse DNS/PTR, TLS, SPF, DKIM, DMARC, backups, and ongoing IP-reputation operations. A full mail stack such as mailcow documents a minimum of 6 GiB RAM plus swap and 20 GiB disk before mailbox storage; this is not a zero-cost Cloudflare Workers deployment.

## Deployment and DNS safety

- GitHub `main` remains the source of truth; this work is isolated in `feat/gomogie-mailbox-foundation`.
- Preserve the existing website A/AAAA/CNAME records.
- Do not replace or delete existing MX/TXT records based on assumptions.
- Before onboarding Email Routing, inspect all current DNS records and verify whether another mail provider or existing MX records are present. Cloudflare documents that onboarding can fail when non-Cloudflare MX records already exist.
- Keep email-related DNS records DNS-only; Cloudflare does not proxy ordinary SMTP traffic.
- Production deployment and DNS cutover require a separate explicit go-ahead after the preflight audit.

## Acceptance gates

1. DNS/MX/SPF/DKIM/DMARC baseline captured before changes.
2. Inbound test from an unrelated external sender is stored once and appears in the correct mailbox.
3. Unknown-recipient and duplicate-delivery tests behave safely.
4. Authenticated mailbox isolation tests prove one mailbox cannot read another mailbox's messages or attachments.
5. Outbound tests establish actual account entitlement, quota, and delivery outcome to external providers.
6. Threading, attachments, spam/quarantine, rate limits, and retry behaviour have regression tests.
7. Desktop, iPad Safari, and iPhone Safari flows are verified.
8. No production DNS or D1 changes occur before their separate review/approval.
