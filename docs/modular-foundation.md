# Modular foundation

## Control plane

The six module keys are stable API identifiers: `priceLists`, `clientStatusReport`, `creditHold`, `bulkOrders`, `subcommission`, and `customerOrderLink`. A tenant's configuration lives at `tenantModuleConfig/{tenantId}` with `schemaVersion: 1`, the matching `tenantId`, a complete `enabledModules` map, `updatedAt`, and `updatedBy`. Missing, malformed, wrong-tenant, or future-version configuration means every module is disabled. Core RepresentaPRO screens are not gated by this document.

Module availability and user permission are separate checks. Only the platform system administrator can change a tenant's module flags. Every change is written with an append-only audit event in the same Firestore transaction. Tenant administrators continue to manage user permissions; new module permissions default to false for non-admins. A tenant administrator cannot enable a module by changing their own permissions.

The configuration is read by exact document path, never by a collection scan. The client listens for server-confirmed configuration and fails closed while offline or while a cached setting is unconfirmed. The control document contains no business or customer data. Disabling a module hides its front-end entry point and prevents new server-authorized reads/writes; it cannot revoke data already exported or erase data already present in a device cache. Each module's data model therefore needs its own offline/cache decision before implementation.

## Enforcement contract

The front end uses the shared `canUseModule` guard and hides module navigation when either the tenant flag or the user's permission is false. This is usability behavior only, never authorization.

Each Firestore rule for a module-owned collection must include `moduleAccess(tenantId, moduleKey, permissionName)` as well as the collection's existing tenant and record validation. `moduleEnabled` checks the exact tenant config, schema version, known module key, tenant access, and an explicit `true` flag. `moduleAccess` also checks the active user's module permission. Firestore rules are not query filters: every client query must continue to include the tenant constraint. The foundation reserves read access for the upcoming `priceLists` collection and denies its writes until its schema is reviewed in the price-list PR.

Every server/API module endpoint must call the shared API authorization resolver before using the Admin SDK. It verifies a signed-in, email-verified Firebase identity; UID-bound active profile; exact tenant scope (system administrator may select a tenant); module flag; and module permission. Missing configuration, failed lookups, or invalid identity deny access. The Firebase Admin SDK bypasses Firestore Rules, so route code must not treat rules as its API guard.

## Approved module behavior and data boundaries

| Order | Module | v1 behavior and data boundary |
| --- | --- | --- |
| 1 | Price lists and terms | Tenant-owned versioned price lists/items. Orders keep a snapshot of unit price, discount type/value, payment terms, and authorized discount ceiling at creation. Never rewrite historic order totals when a list changes. Discounts may be percentage or fixed value and may not exceed the authorized limit. |
| 2 | Client financial status | Tenant-owned receivable/installment records and payment events, including partial settlements and due dates. Status is derived from the financial ledger; do not infer delinquency from an order status. This is the source for the block module. |
| 3 | Sale blocking | Any overdue installment blocks a new sale. Store the block/release event and actor. Only a tenant administrator can release a block, with reason and audit record. The rule does not automatically change billing, inventory, or logistics state. |
| 4 | Bulk orders | A batch is a source draft plus one ordinary order for each selected legal entity. v1 copies the same items, quantities, prices, and terms to every child order. Persist an idempotency key and the per-entity result so retries cannot duplicate orders. |
| 5 | Commission share | An immutable receipt ledger records commission actually received; subcommission is calculated from that receipt, not expected order commission. Reversals are explicit entries, and idempotency prevents duplicate payout accruals. |
| 6 | Customer order portal | Tenant-scoped expiring link and pending request records. Customer submission creates only a pending request; the representative must approve before it becomes a canonical order. The customer link never writes directly to `pedidos`. |

Sensitive financial data is online-only by default. If a future module is allowed offline, it needs an explicit review of persistent Firestore cache, session expiry, disable behavior, and recovery. No module should mutate another subsystem's state implicitly.

## Laboratory and production separation

The shared `lab` branch is connected only to a separate Vercel project named `representapro-lab` and Firebase project ID `representapro-lab`. Lab configuration is supplied through environment variables; no service-account value belongs in Vite variables or the repository. The deployment guard rejects a `lab` branch unless the Vercel project, explicit lab marker, and complete Firebase public configuration all identify the lab project; a server-side `FIREBASE_PROJECT_ID`, when present, must also identify lab. The existing PDF API uses the lab Firebase settings in that project; Gmail sending, AI generation, and live CNPJ lookup are disabled there. In local work, Auth and Firestore use demo-project emulators and synthetic fixtures. External integrations remain disabled or simulated.

The Vercel and Firebase lab projects are still being provisioned. Until their environment variables and branch connection are configured, the lab branch's preview must fail closed rather than use the production Firebase fallback. This foundation does not change the production Vercel project, production environment variables, Firestore data, or deployed rules.

## Migration and rollout

There is no business-data migration in the foundation. Existing tenants with no `tenantModuleConfig` document retain all current core screens and behavior; missing configuration is interpreted as all six new modules off. No client, order, commission, company, or financial record is rewritten.

After each module is reviewed and approved for production, seed a complete all-false config for each existing tenant using an idempotent migration, then enable only the approved tenant/module combination through the audited control plane. Validate the priority commercial tenant and the demonstration tenant independently, without identifying tenants in the public repository. Do not copy production records into lab; lab tests use synthetic tenants and accounts only. Rollback is to turn the module off; schema rollback and deletion are separate reviewed operations.

## Foundation PR sequence

1. **Modular control plane (this PR):** catalog, schema/defaults, audited per-tenant toggle, front-end subscription and administration screen, Firestore config rules and price-list read gate, API authorization resolver, lab environment guard, and emulator/unit tests.
2. **Price lists and terms:** tenant schema, permissions, item-level overrides, authorized discount limits, order snapshots, and history behavior.
3. **Financial status:** receivable/installment ledger, partial payments, and derived overdue status.
4. **Sale block:** rule against any overdue installment and administrator-only audited release.
5. **Bulk orders:** exact-copy behavior, per-entity child order creation, retry idempotency, and capacity/credit checks.
6. **Commission share:** accrual from received commission ledger entries, reversal handling, and payout report.
7. **Customer order portal:** tenant-bound expiring link, pending request, representative approval, and canonical order conversion.

Each PR remains disabled by default and requires isolated tests, independent review, interface homologation, and separate production approval. Module PRs must not merge or activate together as an implicit release train.
