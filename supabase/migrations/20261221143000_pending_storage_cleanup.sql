create table if not exists public.pending_storage_cleanup (
  id uuid primary key default gen_random_uuid(),
  target text not null check (target in ('media', 'release')),
  bucket text not null,
  object_key text not null,
  reason text not null,
  attempts integer not null default 0,
  status text not null default 'pending' check (status in ('pending', 'resolved', 'skipped')),
  last_error text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz null
);

create unique index if not exists pending_storage_cleanup_pending_key_unique
  on public.pending_storage_cleanup (target, object_key)
  where status = 'pending';

create index if not exists pending_storage_cleanup_pending_created_at_idx
  on public.pending_storage_cleanup (created_at)
  where status = 'pending';

alter table public.pending_storage_cleanup enable row level security;
revoke all on table public.pending_storage_cleanup from public, anon, authenticated;
grant all on table public.pending_storage_cleanup to service_role;
