alter table public.project_changelogs
  add column if not exists assets jsonb not null default '[]'::jsonb;

create or replace function public.cleanup_project_media_before_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  object_paths text[];
begin
  select array_agg(distinct paths.path)
  into object_paths
  from (
    select public.project_media_object_path(old.primary_media) as path
    union all
    select public.project_media_object_path(media_items.item)
    from jsonb_array_elements_text(coalesce(old.media, '[]'::jsonb)) as media_items(item)
    union all
    select public.project_media_object_path(media_items.item)
    from public.project_changelogs
    cross join lateral jsonb_array_elements_text(
      coalesce(project_changelogs.media, '[]'::jsonb)
    ) as media_items(item)
    where project_id = old.id
    union all
    select public.project_media_object_path(asset_items.item ->> 'url')
    from public.project_changelogs
    cross join lateral jsonb_array_elements(coalesce(project_changelogs.assets, '[]'::jsonb)) as asset_items(item)
    where project_id = old.id
  ) as paths
  where paths.path is not null;

  perform public.request_project_media_cleanup(object_paths);
  return old;
end;
$$;

create or replace function public.cleanup_changelog_media_after_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  object_paths text[];
begin
  if pg_trigger_depth() > 1 then
    return old;
  end if;
  select array_agg(distinct paths.path)
  into object_paths
  from (
    select public.project_media_object_path(media_items.item) as path
    from jsonb_array_elements_text(coalesce(old.media, '[]'::jsonb)) as media_items(item)
    union all
    select public.project_media_object_path(asset_items.item ->> 'url') as path
    from jsonb_array_elements(coalesce(old.assets, '[]'::jsonb)) as asset_items(item)
  ) as paths
  where paths.path is not null;

  perform public.request_project_media_cleanup(object_paths);
  return old;
end;
$$;
