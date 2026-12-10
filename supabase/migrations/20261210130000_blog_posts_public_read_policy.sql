alter table public.blog_posts enable row level security;

drop policy if exists blog_posts_public_published_read on public.blog_posts;
create policy blog_posts_public_published_read
  on public.blog_posts
  for select
  to anon, authenticated
  using (status = 'published');

revoke all on table public.blog_posts from public, anon, authenticated;
grant select on table public.blog_posts to anon, authenticated;
