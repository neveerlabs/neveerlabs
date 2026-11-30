alter table public.projects
  drop constraint if exists projects_footer_pin_order_valid;

alter table public.projects
  add constraint projects_footer_pin_order_valid check (
    footer_pin_order is null or (
      footer_pin_order between 1 and 5
      and visibility in ('public', 'private')
    )
  );
