alter table public.projects
  add column if not exists password text;

comment on column public.projects.password is
  'Scrypt hash used to authorize downloads of private project release assets.';
