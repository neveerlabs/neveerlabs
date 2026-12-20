alter table project_changelogs
  add column if not exists assets_provider text null;

alter table project_changelogs
  add column if not exists assets_migrated_at timestamptz null;
