create table public.blog_posts (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title jsonb not null default '{"en": "", "zh": ""}'::jsonb,
  excerpt jsonb not null default '{"en": "", "zh": ""}'::jsonb,
  content jsonb not null default '{"en": "", "zh": ""}'::jsonb,
  tags text[] not null default '{}'::text[],
  cover_image text null,
  status text not null default 'draft' check (status in ('draft', 'published')),
  featured boolean not null default false,
  published_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index blog_posts_published_idx
  on public.blog_posts (status, published_at desc, created_at desc);

alter table public.blog_posts enable row level security;

create or replace function public.set_blog_post_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke all on function public.set_blog_post_updated_at() from public, anon, authenticated;

create trigger blog_posts_set_updated_at
  before update on public.blog_posts
  for each row execute function public.set_blog_post_updated_at();

create trigger blog_posts_track_activity
  after insert or update or delete on public.blog_posts
  for each statement execute function public.record_database_activity();
