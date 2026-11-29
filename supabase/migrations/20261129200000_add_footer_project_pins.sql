alter table public.projects
  add column if not exists footer_pin_order smallint;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.projects'::regclass
      and conname = 'projects_footer_pin_order_valid'
  ) then
    alter table public.projects
      add constraint projects_footer_pin_order_valid check (
        footer_pin_order is null or (
          footer_pin_order between 1 and 5 and visibility = 'public'
        )
      );
  end if;
end;
$$;

create unique index if not exists projects_footer_pin_order_unique
  on public.projects (footer_pin_order)
  where footer_pin_order is not null;
