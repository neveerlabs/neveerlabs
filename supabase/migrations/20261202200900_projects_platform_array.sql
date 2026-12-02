alter table public.projects
  drop constraint if exists projects_platform_check;

alter table public.projects
  alter column platform type text[]
  using case
    when platform is null then null
    else array[platform]
  end;

alter table public.projects
  add constraint projects_platform_valid check (
    platform is null or platform <@ array[
      'web', 'mobile application', 'desktop application', 'cli', 'other'
    ]::text[]
  );
