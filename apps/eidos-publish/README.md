# Eidos Publish Service

This Cloudflare application publishes immutable Eidos Source Bundles through
the existing Eidos Runtime. It does not project user tables into Durable
Object SQLite and it does not implement a second Eidos query engine.

The hosted service deliberately publishes no EP conformance labels until the
complete test families have shipped.

## Ordinary file publications

The File Driver serves an ordinary file as a download, or renders it through a
snapshot of a read-only plugin file View. Plugin packages are tenant-owned
dependencies, not registry entries. The View runs in an opaque sandbox and can
read only its bound source file. Source, plugin and View selection participate
in the Version fingerprint. Existing public/password/private access gates
protect both the page and source bytes.

See [the protocol profile](../../docs/specs/eidos-publish-files-1.0.md) for
limits and compatibility. This driver requires Pro. Local browser QA can use:

```bash
node apps/eidos-publish/scripts/file-view-preview.mjs FILE PLUGIN_PACKAGE VIEW_ID
```

## Publish Free

Verified Eidos accounts can publish from Eidos Lite's existing OAuth session.
Free does not accept Publish CLI keys. The v1 identity-grant shape is unchanged;
the account service projects the Free storage grant and the Publish service
enforces the plan's capabilities, including cached grants from older versions.

| Limit                                             | Free                                                                                            |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Active public Markdown slugs                      | 10 per account                                                                                  |
| Total source, attachments and generated artifacts | 100 MiB, shared across slugs and retained versions                                              |
| Markdown entrypoint                               | 2 MiB                                                                                           |
| Attachments                                       | 20 per bundle, 25 MiB per object                                                                |
| Source bundle                                     | 50 MiB                                                                                          |
| New version uploads / new slug creations          | 20 of each per UTC day; idempotent retries do not count again                                   |
| History                                           | Previous version for 24 hours after replacement; older history is pruned after the grace period |
| Access and branding                               | Public, anonymous `u-*` subdomain, mandatory Eidos branding, `noindex, nofollow`                |

Images (PNG, JPEG, GIF, WebP, AVIF), PDF, plain text, Markdown, CSV, and
MP4/WebM/QuickTime attachments are accepted. HTML, SVG, scripts, archives and
other attachment types are rejected. Free cannot publish Eidos Runtime or Form
bundles, use Collect, claim a handle, set private/password access, or hide branding.
Search directives do not make a public URL private.

Activation and source storage reservations are serialized in the Tenant's SQL
transaction. Replacing a slug's active version does not consume another slot.
`DELETE /api/publications/{slug}` (authenticated and idempotent), or Unpublish
in the account Resources page, clears the active pointer and cancels pending
automatic activation. This releases the slot immediately. Retained objects still
count until history cleanup; the unpublished current version is retained for
24 hours on Free. Local files are never changed.

In Lite, **Publish → Trash** shows unpublished versions, their estimated cleanup date and the storage that can be reclaimed. Choose **Delete permanently** for one entry or **Empty trash** for the confirmed selection. The service skips changed entries and cleans eligible versions in the background. Shared objects count toward the bulk estimate when all remaining references are selected. Releasing a site address is a separate action. The Publish page also shows account usage and stores its last successful snapshot locally for the signed-in account and service environment.

On paid-plan expiry, verified accounts fall back to Free. Existing Runtime,
Form, and restricted publications become inaccessible without converting them
to public pages. If there are more than ten public Markdown pointers, only the
ten newest publications are served. Existing pointers/source remain available
for management and upgrade; the user must unpublish excess pointers before
activating another slug. Existing over-quota storage blocks new uploads rather
than deleting the active source. Suspended entitlements remain blocked.

Rollout order: deploy the Publish Worker with Free enforcement first, then the
account service granting Free access and its account UI. Reversing that order
would let the old Worker interpret an active Free grant with older capabilities.
The new unpublish history table is additive and created by each Tenant on
initialization; no account D1 migration is required. Validate in staging before
shifting production traffic. Do not roll back the Worker alone while the account
service still grants Free access.

## Architecture

Markdown publications use `@eidos.space/markdown/static` and its standalone
`static.css`. The package owns the shared Eidos syntax preset and editor
typography; Publish owns bundle validation, immutable attachment rewriting,
document wrapping, CSP, branding, and static storage. Published pages do not
load React or Lexical. Math, callouts, properties and other Eidos extensions use
the same feature parsers as the editor. Cross-document wikilinks remain
non-interactive unless the host supplies a public URL mapping; attachment
manifest validation and URL rewriting remain mandatory.
Wrangler builds the Markdown package before bundling and imports CSS as a Text
module so published documents need no extra stylesheet request for content.

```text
eidos publish
  -> authenticated control Worker
  -> immutable Source Bundle in R2
  -> one versioned Cloudflare Workflow
  -> a bounded shared Container shard (Publish)
     or a tenant-dedicated Container instance (Custom)
  -> Runtime Supervisor
  -> bounded eidos serve <version-local-copy> --publish processes

viewer
  -> shared wildcard ingress (Relay owns the route and forwards non-r-* hosts)
  -> Publish Gateway + static Serve UI
  -> short-lived host/Version/target-bound Runtime ticket
  -> streaming read-only proxy
  -> sleeping or running Runtime instance
```

- `eidos.space` owns accounts, Publish CLI keys, subscriptions, one-time
  private-viewer authorization, account dashboard summaries, and the
  versioned `publish_access` grant.
- one SQLite Durable Object owns each Tenant's publications, immutable Version
  state, activation pointer, usage, idempotency, and retention;
- one Handle Durable Object serializes each normalized Publish handle claim and
  resolves only after the Tenant has activated the same expiring claim ID;
- R2 owns canonical manifests plus tenant-scoped, SHA-256-addressed source and
  attachment objects; Version metadata references those immutable objects;
- Workflows validate, prepare, probe, refresh activation entitlements, and
  atomically activate;
- standard Publish Tenant IDs are deterministically assigned to a bounded pool
  of Container shards. Custom Tenants use a deterministic dedicated instance;
  both Runtime tiers use the same image and Runtime path;
- each Container runs a small trusted Supervisor that streams and verifies the
  exact R2 source, starts one `eidos serve --publish` child per active Version,
  and evicts idle children with LRU when process or disk limits are reached;
- each shard also enforces one aggregate request-concurrency ceiling, so a
  hot Version cannot create unbounded work for its shared neighbors;
- the Gateway serves the UI without waking a Container, meters and rate-limits
  Runtime access before wake, and never exposes Container or R2 credentials.

The Worker streams R2 bytes directly to the Supervisor without granting the
Container object-store or Internet credentials. Container cold-start,
Version-local download, and port readiness use a source-size-aware 60–900
second budget (4 MiB/s plus bootstrap allowance). Runtime Workflow steps use a
20-minute timeout, within Cloudflare's 30-minute step limit.

The publication URL is:

```text
https://{public-site-id-or-publish-handle}.eidos.ink/{publication-slug}
```

## Source and upload contract

Eidos Lite’s **Publish** sidebar button opens account-wide publications and site addresses. A Pro account can hold five site addresses, shared between automatically allocated site hosts and claimed short names such as `my-site.eidos.ink`. Updating a site reuses its address. Taking it offline retains the address. Releasing an offline address returns the slot and makes a short name available to other accounts. The account’s file publishing host is separate from these five slots.

The installed Driver accepts one `application/vnd.eidos+sqlite3` entrypoint and
the relative File-field attachments it references. The manifest is canonical
JSON and every object byte count and SHA-256 is verified.

Standard Publish accepts a `.eidos` entrypoint up to 256 MiB. Custom grants can
raise that account-specific limit up to the Driver's 1 GiB hard ceiling and
route the Tenant to a dedicated Runtime instance. Source attachments retain
the independent 1 GiB object limit and continue to stream from R2 through the
Gateway instead of consuming Container cache or egress.

- objects up to 95 MiB use a streamed create-only R2 `put`;
- larger objects use explicit 64 MiB client parts and R2 multipart upload;
- interrupted multipart completion is reconciled from the immutable R2
  object, and an incomplete session can be explicitly aborted;
- the client uploads only objects reported as pending; equal content is stored
  once per Tenant across File entries, paths, slugs, and Versions;
- a Version enters the Workflow only after every referenced object is ready;
- every mutation has an idempotency key; unequal reuse is rejected before a
  direct upload body is read;
- `eidos publish` derives stable operation keys, so rerunning after an
  interrupted process resumes the same immutable Version;
- the Worker never buffers a complete source body.

When Eidos Lite has local Graft versioning enabled, a successful publication
observation retains an opaque Graft snapshot token beside the local Publish
binding. The next publication captures another immutable standalone `.eidos`
file and may also produce a `GRAFTD01` archive containing only changed 4 KiB
pages. The archive embeds the exact base and target lengths and SHA-256
digests, so the CLI and Worker reject a mismatched snapshot before applying
it. The CLI uses that archive only when it is smaller than the complete
source and no larger than 32 MiB. The Worker verifies the bounded delta,
streams the previous tenant-scoped content object from R2, overlays the changed
pages with backpressure, and writes the exact new content-addressed object.
R2 validates the reconstructed target SHA-256 before the Version can become
ready. A missing base object, unsupported server, invalid delta, or larger
delta falls back to the existing complete-source upload; Containers and Tenant
SQLite never consume or store the delta format.

Published attachment resolution is intercepted by the Gateway before the
Container. It maps a Runtime File-entry ID to the active Version's immutable R2
object, applies the Publication's public/password/private authorization, and
streams GET/HEAD/Range responses with `nosniff`, same-origin isolation, and a
safe inline-image allowlist. Shared Containers mount only the `.eidos`
entrypoint and never copy attachment bytes into their local cache.

## Public, password, and private viewing

Public publications can request a Runtime ticket immediately. Private
publications use this handoff:

1. the canonical publication host redirects to the account host;
2. the signed-in account host creates a two-minute, one-time, audience-bound
   code and stores only its digest;
3. the publication host exchanges it through a service binding;
4. the publication host sets a five-minute `__Host-` HttpOnly cookie without a
   `Domain` attribute;
5. the Runtime ticket is independently bound to host, Tenant, Publication,
   active Version, target digest, access policy revision, visibility, and
   expiry.

Publish can also protect an individual Publication with a password. The
CLI prompts without echo (or reads `EIDOS_PUBLISH_PASSWORD` for automation),
and sends the password only to the control Worker over HTTPS. Tenant SQLite
stores a unique salt and a versioned six-round PBKDF2-HMAC-SHA256 verifier
(100,000 iterations per sequential round, 600,000 total), post-hashed with an
environment-specific pepper; plaintext passwords are never retained. The
public Gateway rate-limits verification per client and
Publication, then issues a 12-hour host-only `__Host-` HttpOnly cookie. The
cookie is bound to the Publication and access revision, so changing or
removing the password invalidates every prior password session immediately.

Viewer and Runtime responses apply CSP, frame denial, `nosniff`, referrer, and
cross-origin resource policies. Proxy requests strip cookies, public
authorization, Cloudflare/internal, and hop-by-hop headers.

## Budget and lifecycle

Tenant SQLite stores only bounded control records. Runtime starts and reserved
idle seconds are atomically checked before a build or cold start. Replays do
not reserve twice. Runtime sessions and requests have per-client and
per-Publication rate windows plus plan-specific concurrency leases. The Gateway
allows only the read-only Runtime endpoints used by the UI and bounds request
and result bytes. Three consecutive cold-start failures open a bounded circuit
breaker.

Activation and rollback use the same Tenant transaction. Unknown Workflow
activation outcomes are reconciled from the pointer and activation event.
Current Versions cannot be deleted. A Tenant alarm retires non-current
versions only after the rollback grace window and current retention policy,
then explicitly deletes known R2 keys and unregisters the Version from its
Runtime instance. It never destroys a shared shard for one Version. Legacy
per-Version Containers are destroyed when their old target descriptor is
retired. Interrupted deletions remain retryable from `deleting`; failure and
lifecycle audit events retain the job, actor, request, step, code,
retryability, and time. A missing or mismatched R2 source marks the serving
target unhealthy and blocks new sessions.

## Configuration

Generated binding types live in `worker-configuration.d.ts`. The production
and staging Worker configurations declare R2, service, Workflow, Container,
Static Assets, and SQLite Durable Object bindings. `RUNTIME_SHARD_COUNT` is a
pool-generation routing input, while `RUNTIME_MAX_ACTIVE_VERSIONS`,
`RUNTIME_MAX_CACHE_BYTES`, and `RUNTIME_MAX_INFLIGHT_REQUESTS` bound each
shared shard. Custom instances are keyed separately and do not depend on the
shared shard count. Changing the shard count is a cold cache migration, not a data
migration, because R2 remains authoritative.

Set these with the Cloudflare secret store in both the Publish and account
services; never add their values to Wrangler vars or source control:

```text
RUNTIME_TICKET_SECRET
PUBLISH_VIEWER_EXCHANGE_SECRET
PUBLISH_SERVICE_SECRET
PUBLISH_PASSWORD_PEPPER
PUBLISH_PASSWORD_SESSION_SECRET
PUBLISH_FORM_INTENT_SECRET
```

`PUBLISH_VIEWER_EXCHANGE_SECRET` authorizes one-time private viewer exchanges.
`PUBLISH_SERVICE_SECRET` authorizes current-entitlement refreshes and the
account-summary service call. The same named service secret must match in both
Workers. `PUBLISH_PASSWORD_PEPPER` protects stored password verifiers, while
`PUBLISH_PASSWORD_SESSION_SECRET` signs browser password sessions. Use
`PUBLISH_FORM_INTENT_SECRET` signs short-lived form upload intents. Use
independent random values of at least 32 bytes for each purpose.

Before the first environment deploy:

1. create the environment's declared R2 bucket and apply the additive
   eidos.space Publish entitlement/viewer migration;
2. configure the six secrets in the appropriate services;
3. deploy the Publish Worker once so the `eidos-space` service binding can
   target it (account-dependent calls remain closed until the next step);
4. deploy eidos.space with internal userinfo, private exchange, account
   summary, and the reciprocal `EIDOS_PUBLISH` service binding;
5. run public, password, private, downgrade, multipart, rollback, and
   cold-start staging smoke tests before enabling wildcard production traffic.

## Local verification

Custom hostnames are an optional, disabled-by-default capability. See
[Custom domain deployment](CUSTOM_DOMAINS.md) for environment configuration,
DNS/TLS acceptance and cleanup, and [the custom domain contract](../../docs/specs/eidos-publish-domains-1.0.md).

From the repository root:

```bash
pnpm --filter @eidos.space/publish-service check
pnpm --filter @eidos.space/publish-service test
pnpm --filter @eidos.space/eidos-file-serve test
pnpm --filter @eidos.space/publish-service dry-run:staging
pnpm --filter @eidos.space/publish-service dry-run:production
pnpm --filter @eidos.space/publish-service container:build
```

The Cloudflare test pool uses `ORCHESTRATION_MODE=control-only-test`: it proves
the control, R2, Gateway, Handle, private-session, quota, and retention
contracts without pretending that Miniflare starts a real Container. A real
Docker build and local Runtime smoke cover the Supervisor, multiple
Version-scoped `eidos serve` children, LRU capacity, Publish/read manifest,
semantic validation, non-root user, read-only sources, and mutation rejection.
The deployed staging cold-start, cross-Tenant sharing, isolation, and
large-source suites remain deployment gates.
