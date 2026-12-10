create table if not exists public.admin_login_rate_limits (
  client_key_hash text primary key
    check (client_key_hash ~ '^[0-9a-f]{64}$'),
  failures smallint not null
    check (failures between 1 and 6),
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

create index if not exists admin_login_rate_limits_expires_idx
  on public.admin_login_rate_limits (expires_at);

alter table public.admin_login_rate_limits enable row level security;
revoke all on table public.admin_login_rate_limits from public, anon, authenticated;

create or replace function public.admin_login_rate_limit(
  p_client_key_hash text,
  p_operation text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  current_failures smallint;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Only the server can manage admin login attempts.';
  end if;

  if p_client_key_hash is null
    or p_client_key_hash !~ '^[0-9a-f]{64}$'
    or p_operation is null
    or p_operation not in ('begin', 'clear') then
    raise exception 'Invalid admin login rate-limit request.';
  end if;

  delete from public.admin_login_rate_limits
  where expires_at <= now();

  if p_operation = 'clear' then
    delete from public.admin_login_rate_limits
    where client_key_hash = p_client_key_hash;
    return false;
  end if;

  if p_operation = 'begin' then
    insert into public.admin_login_rate_limits as entry (
      client_key_hash,
      failures,
      expires_at,
      updated_at
    )
    values (
      p_client_key_hash,
      1,
      now() + interval '15 minutes',
      now()
    )
    on conflict (client_key_hash) do update
    set failures = case
          when entry.expires_at <= now() then 1
          else least(entry.failures + 1, 6)::smallint
        end,
        expires_at = case
          when entry.expires_at <= now() then now() + interval '15 minutes'
          else entry.expires_at
        end,
        updated_at = now()
    returning failures into current_failures;

    return current_failures > 5;
  end if;
  return false;
end;
$$;

revoke all on function public.admin_login_rate_limit(text, text)
  from public, anon, authenticated;
grant execute on function public.admin_login_rate_limit(text, text)
  to service_role;
