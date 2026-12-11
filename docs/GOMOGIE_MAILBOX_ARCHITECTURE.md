# GomoGie Mailbox — Architecture Decision Record

Status: Proposed foundation; no production email/DNS changes have been made.
Date: 2026-12-11

## Goal

Build a public, multi-user GomoGie email platform in the style of Gmail. Anyone who passes registration and anti-abuse checks can create a personal mailbox such as `ali@hellogomogie.com`, `siti@hellogomogie.com`, or `ahmad@hellogomogie.com`. Users can check address availability, claim one unique address, sign in securely, and manage their own inbox. Owner-managed role mailboxes such as `admin@`, `support@`, and `info@` are reserved and cannot be claimed by public users. Users must be able to receive, read, compose, reply to, forward, search, archive, and delete messages through a responsive web interface.

## Architecture decision

Do not use Cloudflare Email Sending as the person-to-person mailbox transport. Cloudflare's own FAQ limits Email Service to transactional email; it is not a general-purpose consumer mailbox sending service. Cloudflare Email Routing can deliver inbound messages to a Worker, including through a catch-all rule, but this alone does not provide IMAP mailboxes or a general outbound SMTP service. Therefore the recommended target for a genuine public mailbox platform is a dedicated mail-server layer (for example Postfix + Dovecot, or a maintained mail stack) with SMTP reception/submission, IMAP, mailbox storage and spam controls. GomoGie's existing Cloudflare Worker/API, D1 and frontend remain the account/product layer. A managed mailbox infrastructure provider is an alternative only if it supports programmatic mailbox provisioning for many independent users and person-to-person sending.

The initial Cloudflare Email Routing + Workers + D1/R2 design is retained only as a possible prototype/inbound-processing option, not approved as the production transport architecture.

### Inbound path

1. An external sender delivers to the domain MX records managed by Cloudflare Email Routing.
2. A dedicated mail Worker receives the email event.
3. Resolve the full recipient address against the public mailbox registry (including active, suspended, reserved, and deleted/tombstoned states); never create an inbox merely because an arbitrary address receives mail.
4. Accept mail through the dedicated mail server and deliver it to the recipient's mailbox store; if Cloudflare Email Routing is used as an inbound gateway, forward/process the raw message safely without making it the permanent mailbox store by default.
5. Apply spam, malware, abuse and idempotency checks.
6. Return controlled SMTP rejection codes for unknown recipients or disallowed messages; never silently discard accepted mail.
7. Record processing outcomes without logging message bodies, credentials, or private content.

### Outbound path

1. A registered and verified user submits a compose/reply request to the mail API from a mailbox they own.
2. Validate sender mailbox ownership, recipient syntax, message size, attachment ownership, and abuse/rate limits.
3. Submit through the dedicated mail server's authenticated SMTP submission service, with per-user authentication, quotas and abuse controls.
4. Track queue, delivery, bounce, complaint and suppression outcomes.
5. Preserve threading headers (Message-ID, In-Reply-To, References) for replies.

Cloudflare Email Service is explicitly documented as transactional email only. It must not be treated as the production outbound transport for a public person-to-person mailbox platform. Its sending quotas and verified-recipient plan restrictions further make it unsuitable as the assumed Gmail-like mail transport.

## Data boundaries

- D1: GomoGie account-to-mailbox mapping, mailbox address registry, provisioning state, roles, quotas, recovery and audit metadata.
- Dedicated mail-server storage: mailbox messages, indexes, folders, flags and attachments (using the selected server's supported storage/index model). Do not duplicate the entire mail store into D1.
- R2 may be used for application-managed exports or backups only after encryption, retention and restore design is approved.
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

- Public self-service registration with email/phone/abuse verification appropriate to launch risk.
- Address availability checker and atomic reservation/claim flow; unique case-insensitive mailbox names.
- Reserved-name policy for system, admin, support, abuse, postmaster, security and other protected addresses.
- Owner/admin provisioned role mailboxes and aliases.
- Inbox, Sent, Drafts, Archive, Spam, Trash.
- Read/unread, search, compose, reply, reply-all, forward, attachments.
- Responsive desktop/iPad/iPhone webmail.
- Delivery status and clear failure states.
- Basic spam controls and mailbox quotas.
- No user-created custom domains in the first release; all public mailboxes use `@hellogomogie.com`.
- No automatic unlimited storage: define transparent per-account storage, attachment, sending and receiving limits before launch.
- No anonymous mass account creation; require rate limits, abuse detection, account verification, suspension and appeal workflows.

## Explicit non-goals for v1

- The public user-registration and mailbox-claim flow is in scope; public launch is blocked until abuse prevention, account recovery, moderation, quotas and deliverability gates pass.
- No claim that Cloudflare Workers or Email Routing alone constitute a full mailbox server.
- No compatibility with Apple Mail, Outlook, or Thunderbird through IMAP/SMTP in v1.
- No DNS changes, MX cutover, or production mail routing until existing DNS records, current Cloudflare Email Service eligibility, and account sending limits are verified.
- No changes to the production GomoGie D1 database until a separate migration review and explicit approval.

A production mail-server layer requires a VPS or dedicated host, static public IP, provider permission for inbound/outbound TCP 25, configurable reverse DNS/PTR, TLS, SPF, DKIM, DMARC, backups, monitoring, spam/malware controls and ongoing IP-reputation operations. Mailcow's documented baseline is at least 6 GiB RAM plus swap and 20 GiB disk before mailbox storage. This is not a zero-cost Cloudflare Workers deployment. If we cannot accept these operational costs and responsibilities, choose a managed provider that contractually supports a multi-user hosted-mail product rather than pretending transactional email is a mailbox service.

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
4. Registration tests prove address uniqueness, reserved-name protection, race-safe claiming, verification and safe recovery.
5. Authenticated mailbox isolation tests prove one mailbox cannot read another mailbox's messages or attachments.
6. Outbound tests establish delivery to external providers through the dedicated mail transport, including reverse DNS, SPF, DKIM, DMARC, bounce and abuse handling; do not use a transactional-only provider for user-to-user mailbox traffic.
7. Threading, attachments, spam/quarantine, rate limits, sending quotas, abuse response and retry behaviour have regression tests.
8. Desktop, iPad Safari, and iPhone Safari flows are verified.
9. No production DNS or D1 changes occur before their separate review/approval.
