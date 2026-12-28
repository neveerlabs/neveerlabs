alter table public.projects
  add column if not exists license_content text;

alter table public.projects
  drop column if exists license_file_name,
  drop column if exists license_url;

comment on column public.projects.license_name is
  'Optional display name of the project license.';
comment on column public.projects.license_content is
  'Optional plain-text license content stored directly in the projects table.';
