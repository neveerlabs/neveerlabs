create table if not exists public.share (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  files jsonb not null default '[]'::jsonb,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists share_expires_at_idx
  on public.share (expires_at);
