alter table public.short_links
  add column if not exists site_title text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'short_links_site_title_length'
      and conrelid = 'public.short_links'::regclass
  ) then
    alter table public.short_links
      add constraint short_links_site_title_length
      check (site_title is null or char_length(btrim(site_title)) between 1 and 100);
  end if;
end
$$;
