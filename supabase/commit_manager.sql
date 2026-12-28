create or replace function public.apply_projects_commit(p_changes jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  change jsonb;
  table_name text;
  operation_name text;
  record_data jsonb;
  target_id uuid;
  target_project_id uuid;
  missing_contributor_id uuid;
  description_value jsonb;
  media_value jsonb;
  assets_value jsonb;
  platform_value text[];
  tech_stack_value text[];
  keyword_value text[];
  applied jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_changes) is distinct from 'array' then
    raise exception 'Changes must be a JSON array.';
  end if;

  if jsonb_array_length(p_changes) = 0 then
    raise exception 'There are no staged changes to commit.';
  end if;

  if jsonb_array_length(p_changes) > 500 then
    raise exception 'A commit cannot contain more than 500 row changes.';
  end if;

  for change in
    select item.value
    from jsonb_array_elements(p_changes) with ordinality as item(value, sequence_no)
    order by
      case
        when item.value ->> 'table' = 'contributors'
          and item.value ->> 'operation' <> 'delete' then 0
        when item.value ->> 'table' = 'projects'
          and item.value ->> 'operation' <> 'delete' then 1
        when item.value ->> 'table' = 'project_changelogs'
          and item.value ->> 'operation' <> 'delete' then 2
        when item.value ->> 'table' = 'project_changelogs'
          and item.value ->> 'operation' = 'delete' then 3
        when item.value ->> 'table' = 'projects'
          and item.value ->> 'operation' = 'delete' then 4
        else 5
      end,
      item.sequence_no
  loop
    if jsonb_typeof(change) is distinct from 'object' then
      raise exception 'Each change must be a JSON object.';
    end if;

    table_name := change ->> 'table';
    operation_name := change ->> 'operation';

    if table_name is null
      or table_name not in ('projects', 'project_changelogs', 'contributors') then
      raise exception 'Unsupported table: %.', table_name;
    end if;

    if operation_name is null
      or operation_name not in ('insert', 'update', 'delete') then
      raise exception 'Unsupported operation: %.', operation_name;
    end if;

    if operation_name = 'delete' then
      target_id := nullif(change ->> 'id', '')::uuid;
      if target_id is null then
        raise exception 'A row ID is required for delete.';
      end if;

      if table_name = 'projects' then
        delete from public.projects where id = target_id;
      elsif table_name = 'project_changelogs' then
        delete from public.project_changelogs where id = target_id;
      else
        delete from public.contributors where id = target_id;
      end if;

      if not found then
        raise exception 'No row found in % with ID %.', table_name, target_id;
      end if;

      applied := applied || jsonb_build_array(jsonb_build_object(
        'table', table_name,
        'operation', operation_name,
        'id', target_id
      ));
      continue;
    end if;

    record_data := change -> 'record';
    if jsonb_typeof(record_data) is distinct from 'object' then
      raise exception 'The record for % must be a JSON object.', operation_name;
    end if;

    target_id := nullif(record_data ->> 'id', '')::uuid;
    if operation_name = 'update' and target_id is null then
      raise exception 'A row ID is required for update.';
    elsif operation_name = 'insert' then
      target_id := coalesce(target_id, gen_random_uuid());
    end if;

    if table_name = 'contributors' then
      if jsonb_typeof(record_data -> 'name') is distinct from 'string'
        or nullif(btrim(record_data ->> 'name'), '') is null then
        raise exception 'A contributor name is required.';
      end if;
      if record_data ? 'url'
        and record_data -> 'url' <> 'null'::jsonb
        and jsonb_typeof(record_data -> 'url') is distinct from 'string' then
        raise exception 'A contributor URL must be a string or null.';
      end if;

      if operation_name = 'insert' then
        insert into public.contributors (id, name, url)
        values (
          target_id,
          btrim(record_data ->> 'name'),
          nullif(btrim(record_data ->> 'url'), '')
        );
      else
        update public.contributors
        set
          name = btrim(record_data ->> 'name'),
          url = nullif(btrim(record_data ->> 'url'), '')
        where id = target_id;

        if not found then
          raise exception 'No contributor found with ID %.', target_id;
        end if;
      end if;

      applied := applied || jsonb_build_array(jsonb_build_object(
        'table', table_name,
        'operation', operation_name,
        'id', target_id
      ));
      continue;
    end if;

    if jsonb_typeof(record_data -> 'media') not in ('array', 'null')
      and record_data ? 'media' then
      raise exception 'The media field must be a JSON array or null.';
    end if;
    if jsonb_typeof(record_data -> 'media') = 'array'
      and exists (
        select 1
        from jsonb_array_elements(record_data -> 'media') as item(value)
        where jsonb_typeof(item.value) <> 'string'
      ) then
      raise exception 'Each media item must be a URL string.';
    end if;
    if jsonb_typeof(record_data -> 'assets') not in ('array', 'null')
      and record_data ? 'assets' then
      raise exception 'The assets field must be a JSON array or null.';
    end if;
    if jsonb_typeof(record_data -> 'assets') = 'array'
      and exists (
        select 1
        from jsonb_array_elements(record_data -> 'assets') as item(value)
        where jsonb_typeof(item.value) <> 'object'
          or jsonb_typeof(item.value -> 'name') <> 'string'
          or nullif(btrim(item.value ->> 'name'), '') is null
          or jsonb_typeof(item.value -> 'url') <> 'string'
          or nullif(btrim(item.value ->> 'url'), '') is null
      ) then
      raise exception 'Each asset must contain a name and URL.';
    end if;
    if jsonb_typeof(record_data -> 'description') not in ('object', 'null')
      and record_data ? 'description' then
      raise exception 'The description field must be a JSON object.';
    end if;
    if record_data ? 'description'
      and jsonb_typeof(record_data -> 'description') = 'object'
      and (
        jsonb_typeof(record_data -> 'description' -> 'en') is distinct from 'string'
        or jsonb_typeof(record_data -> 'description' -> 'zh') is distinct from 'string'
      ) then
      raise exception 'The description must contain string values for en and zh.';
    end if;
    if jsonb_typeof(record_data -> 'contributors') not in ('array', 'null')
      and record_data ? 'contributors' then
      raise exception 'Contributor IDs must be a JSON array or null.';
    end if;
    if jsonb_typeof(record_data -> 'contributors') = 'array'
      and exists (
        select 1
        from jsonb_array_elements(record_data -> 'contributors') as item(value)
        where jsonb_typeof(item.value) <> 'string'
          or (item.value #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ) then
      raise exception 'Each contributor must be a valid contributor ID.';
    end if;

    description_value := coalesce(
      nullif(record_data -> 'description', 'null'::jsonb),
      '{"en": "", "zh": ""}'::jsonb
    );
    media_value := coalesce(
      nullif(record_data -> 'media', 'null'::jsonb),
      '[]'::jsonb
    );
    assets_value := coalesce(
      nullif(record_data -> 'assets', 'null'::jsonb),
      '[]'::jsonb
    );
    if table_name = 'projects' then
      if jsonb_typeof(record_data -> 'platform') not in ('array', 'string', 'null')
        and record_data ? 'platform' then
        raise exception 'The platform field must be a JSON array, string, or null.';
      end if;
      if jsonb_typeof(record_data -> 'platform') = 'array'
        and exists (
          select 1
          from jsonb_array_elements(record_data -> 'platform') as item(value)
          where jsonb_typeof(item.value) <> 'string'
            or item.value #>> '{}' not in (
              'web', 'mobile application', 'desktop application', 'cli', 'other'
            )
        ) then
        raise exception 'Each platform must be a supported platform string.';
      end if;
      if jsonb_typeof(record_data -> 'platform') = 'string'
        and record_data ->> 'platform' not in (
          'web', 'mobile application', 'desktop application', 'cli', 'other'
        ) then
        raise exception 'The platform must be a supported platform string.';
      end if;
      if jsonb_typeof(record_data -> 'tech_stack') not in ('array', 'null')
        and record_data ? 'tech_stack' then
        raise exception 'The tech_stack field must be a JSON array or null.';
      end if;
      if jsonb_typeof(record_data -> 'tech_stack') = 'array'
        and exists (
          select 1
          from jsonb_array_elements(record_data -> 'tech_stack') as item(value)
          where jsonb_typeof(item.value) <> 'string'
        ) then
        raise exception 'Each tech_stack must be a string.';
      end if;
      if jsonb_typeof(record_data -> 'keyword') not in ('array', 'null')
        and record_data ? 'keyword' then
        raise exception 'The keyword field must be a JSON array or null.';
      end if;
      if jsonb_typeof(record_data -> 'keyword') = 'array'
        and exists (
          select 1
          from jsonb_array_elements(record_data -> 'keyword') as item(value)
          where jsonb_typeof(item.value) <> 'string'
        ) then
        raise exception 'Each keyword must be a string.';
      end if;
      if nullif(btrim(record_data ->> 'name'), '') is null then
        raise exception 'A project name is required.';
      end if;
      if record_data ? 'footer_pin_order' then
        if jsonb_typeof(record_data -> 'footer_pin_order') not in ('number', 'null')
          or (
            jsonb_typeof(record_data -> 'footer_pin_order') = 'number'
            and (record_data ->> 'footer_pin_order') not in ('1', '2', '3', '4', '5')
          ) then
          raise exception 'Footer pin order must be null or an integer from 1 to 5.';
        end if;
      end if;
      if record_data ? 'license_name'
        and record_data -> 'license_name' is not null
        and record_data -> 'license_name' <> 'null'::jsonb
        and jsonb_typeof(record_data -> 'license_name') <> 'string' then
        raise exception 'License name must be a string or null.';
      end if;
      if record_data ? 'license_content'
        and record_data -> 'license_content' is not null
        and record_data -> 'license_content' <> 'null'::jsonb
        and (
          jsonb_typeof(record_data -> 'license_content') <> 'string'
          or length(record_data ->> 'license_content') > 500000
          or position(chr(0) in record_data ->> 'license_content') > 0
        ) then
        raise exception 'License content must be text up to 500000 characters without null bytes.';
      end if;

      if record_data -> 'keyword' is null
        or record_data -> 'keyword' = 'null'::jsonb then
        keyword_value := null;
      else
        keyword_value := array(
          select jsonb_array_elements_text(record_data -> 'keyword')
        );
      end if;
      if jsonb_typeof(record_data -> 'platform') = 'array' then
        platform_value := array(
          select jsonb_array_elements_text(record_data -> 'platform')
        );
      elsif jsonb_typeof(record_data -> 'platform') = 'string' then
        platform_value := array[record_data ->> 'platform'];
      else
        platform_value := null;
      end if;
      if record_data -> 'tech_stack' is null
        or record_data -> 'tech_stack' = 'null'::jsonb then
        tech_stack_value := null;
      else
        tech_stack_value := array(
          select jsonb_array_elements_text(record_data -> 'tech_stack')
        );
      end if;

      if operation_name = 'insert' then
        insert into public.projects (
          id, name, visibility, platform, description, tech_stack, keyword,
          primary_media, media, url, password, license_name, license_content,
          created_at, completed_at,
          sort_order, footer_pin_order
        )
        values (
          target_id,
          btrim(record_data ->> 'name'),
          nullif(record_data ->> 'visibility', ''),
          platform_value,
          description_value,
          tech_stack_value,
          keyword_value,
          nullif(record_data ->> 'primary_media', ''),
          media_value,
          nullif(record_data ->> 'url', ''),
          nullif(record_data ->> 'password', ''),
          nullif(record_data ->> 'license_name', ''),
          record_data ->> 'license_content',
          coalesce(nullif(record_data ->> 'created_at', '')::timestamptz, now()),
          nullif(record_data ->> 'completed_at', '')::timestamptz,
          coalesce(nullif(record_data ->> 'sort_order', '')::integer, 0),
          nullif(record_data ->> 'footer_pin_order', '')::smallint
        );
      else
        if record_data ->> 'visibility' = 'private'
          and (
            not record_data ? 'password'
            or nullif(record_data ->> 'password', '') is null
          )
          and (
            select password
            from public.projects
            where id = target_id
          ) is null then
          raise exception 'Private projects need a download password';
        end if;

        update public.projects as current_project
        set
          name = btrim(record_data ->> 'name'),
          visibility = nullif(record_data ->> 'visibility', ''),
          platform = platform_value,
          description = description_value,
          tech_stack = tech_stack_value,
          keyword = keyword_value,
          primary_media = nullif(record_data ->> 'primary_media', ''),
          media = media_value,
          url = nullif(record_data ->> 'url', ''),
          license_name = case
            when record_data ? 'license_name'
              then nullif(record_data ->> 'license_name', '')
            else current_project.license_name
          end,
          license_content = case
            when record_data ? 'license_content'
              then nullif(record_data ->> 'license_content', '')
            else current_project.license_content
          end,
          password = case
            when coalesce(
              record_data ->> 'visibility',
              current_project.visibility
            ) = 'private'
              then coalesce(
                nullif(record_data ->> 'password', ''),
                current_project.password
              )
            else nullif(record_data ->> 'password', '')
          end,
          completed_at = nullif(record_data ->> 'completed_at', '')::timestamptz,
          sort_order = coalesce(nullif(record_data ->> 'sort_order', '')::integer, 0),
          footer_pin_order = case
            when record_data ? 'footer_pin_order'
              then nullif(record_data ->> 'footer_pin_order', '')::smallint
            else current_project.footer_pin_order
          end
        where current_project.id = target_id;

        if not found then
          raise exception 'No project found with ID %.', target_id;
        end if;
      end if;

      select item.value::uuid
      into missing_contributor_id
      from jsonb_array_elements_text(
        coalesce(nullif(record_data -> 'contributors', 'null'::jsonb), '[]'::jsonb)
      ) with ordinality as item(value, ordinality)
      where not exists (
        select 1
        from public.contributors as contributor
        where contributor.id = item.value::uuid
      )
      order by item.ordinality
      limit 1;
      if missing_contributor_id is not null then
        raise exception
          'Contributor ID % does not exist. Refresh admin data and select a current contributor.',
          missing_contributor_id;
      end if;

      delete from public.project_contributors
      where project_id = target_id;
      insert into public.project_contributors (project_id, contributor_id, position)
      select
        target_id,
        item.value::uuid,
        (item.ordinality - 1)::integer
      from jsonb_array_elements_text(
        coalesce(nullif(record_data -> 'contributors', 'null'::jsonb), '[]'::jsonb)
      ) with ordinality as item(value, ordinality)
      on conflict on constraint project_contributors_pkey
      do update set position = excluded.position;
    else
      target_project_id := nullif(record_data ->> 'project_id', '')::uuid;
      if target_project_id is null then
        raise exception 'A project_id is required for a changelog.';
      end if;
      if nullif(btrim(record_data ->> 'title'), '') is null then
        raise exception 'A changelog title is required.';
      end if;
      if nullif(btrim(record_data ->> 'version'), '') is null then
        raise exception 'A changelog version is required.';
      end if;
      if record_data ? 'tech_stack' then
        raise exception 'Tech Stacks are stored on projects, not changelogs.';
      end if;

      if operation_name = 'insert' then
        insert into public.project_changelogs (
          id, project_id, title, version, release, description, media, assets, released_at,
          assets_provider, assets_migrated_at
        )
        values (
          target_id,
          target_project_id,
          btrim(record_data ->> 'title'),
          btrim(record_data ->> 'version'),
          record_data ->> 'release',
          description_value,
          media_value,
          assets_value,
          coalesce(nullif(record_data ->> 'released_at', '')::timestamptz, now()),
          nullif(record_data ->> 'assets_provider', ''),
          nullif(record_data ->> 'assets_migrated_at', '')::timestamptz
        );
      else
        update public.project_changelogs
        set
          project_id = target_project_id,
          title = btrim(record_data ->> 'title'),
          version = btrim(record_data ->> 'version'),
          release = record_data ->> 'release',
          description = description_value,
          media = media_value,
          assets = assets_value,
          assets_provider = nullif(record_data ->> 'assets_provider', ''),
          assets_migrated_at = nullif(record_data ->> 'assets_migrated_at', '')::timestamptz,
          released_at = coalesce(
            nullif(record_data ->> 'released_at', '')::timestamptz,
            now()
          )
        where id = target_id;

        if not found then
          raise exception 'No changelog found with ID %.', target_id;
        end if;
      end if;

      select item.value::uuid
      into missing_contributor_id
      from jsonb_array_elements_text(
        coalesce(nullif(record_data -> 'contributors', 'null'::jsonb), '[]'::jsonb)
      ) with ordinality as item(value, ordinality)
      where not exists (
        select 1
        from public.contributors as contributor
        where contributor.id = item.value::uuid
      )
      order by item.ordinality
      limit 1;
      if missing_contributor_id is not null then
        raise exception
          'Contributor ID % does not exist. Refresh admin data and select a current contributor.',
          missing_contributor_id;
      end if;

      delete from public.changelog_contributors
      where changelog_id = target_id;
      insert into public.changelog_contributors (changelog_id, contributor_id, position)
      select
        target_id,
        item.value::uuid,
        (item.ordinality - 1)::integer
      from jsonb_array_elements_text(
        coalesce(nullif(record_data -> 'contributors', 'null'::jsonb), '[]'::jsonb)
      ) with ordinality as item(value, ordinality)
      on conflict on constraint changelog_contributors_pkey
      do update set position = excluded.position;
    end if;

    applied := applied || jsonb_build_array(jsonb_build_object(
      'table', table_name,
      'operation', operation_name,
      'id', target_id
    ));
  end loop;

  return jsonb_build_object('applied', applied);
end;
$$;

revoke all on function public.apply_projects_commit(jsonb) from public, anon, authenticated;
grant execute on function public.apply_projects_commit(jsonb) to service_role;

comment on function public.apply_projects_commit(jsonb) is
  'Applies a staged batch of project and changelog inserts, updates, and deletes in one database transaction. Execute only through the trusted service role.';
