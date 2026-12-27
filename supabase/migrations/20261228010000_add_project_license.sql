alter table public.projects
  add column if not exists license_name text,
  add column if not exists license_file_name text,
  add column if not exists license_url text;

comment on column public.projects.license_name is
  'Optional display name of the project license.';
comment on column public.projects.license_file_name is
  'Optional file name used for project license downloads.';
comment on column public.projects.license_url is
  'Storage URL of the project license file; not returned by the public projects API.';
