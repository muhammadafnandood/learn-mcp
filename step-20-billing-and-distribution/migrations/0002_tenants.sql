-- Step 07 — Tenancy control plane: which database serves each company.
-- Lives in D1 (auth/control data) so the tenant router can pick a Hyperdrive
-- binding before opening any Neon connection. Business rows stay in Neon.
create table "tenants" (
  "org_id" text not null primary key references "organization" ("id") on delete cascade,
  "tier" text not null default 'shared',
  "database_binding" text not null default 'HYPERDRIVE',
  "createdAt" date not null,
  "updatedAt" date not null
);

create index "tenants_tier_idx" on "tenants" ("tier");
