# RAI-01 — Rai foundation and proof of concept

This is a local, deterministic proof of concept. Start the development server and open `/?rai-poc=1` to load the isolated harness. Production builds and normal app startup load the existing RepresentaPRO application instead.

## Demonstrated flow

- The internal console and simulated WhatsApp event adapter call the same `RaiEngine`.
- The only supported query is the read-only count of pending orders in the authorized tenant.
- The fixture has two pending orders for `demo-company-alpha` and one for `demo-company-beta`; the bound test account should only receive the count `2`.
- A test account must have an active channel binding, be authenticated, match the binding tenant, and have the query permission before the data source is read.
- The WhatsApp channel binding can be revoked and restored in memory. Revocation blocks the next read.
- Requests have an input-size limit and a per-account/channel request budget. Paid integrations are disabled by default.
- The fake data source contains synthetic rows for two demo companies. Audit entries contain only channel, outcome, intent, and timestamp.
- Simulated replies are returned to the local UI with `delivery: not-sent`; the adapter has no network client or outbound-send method.

## Boundaries and pending work

No Firebase, customer records, model provider, API credentials, official WhatsApp sandbox, or production configuration is used. The identity resolver, channel bindings, fake data, and audit log exist only in memory. A real integration would still need a verified authentication source, durable and reviewed tenant-bound binding storage, official webhook signature verification, consent and retention decisions, and a separately authorized WhatsApp sandbox. None of those are implied by this PoC.
