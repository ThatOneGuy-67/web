-- Short links are administered through the short-links Edge Function.
-- The table is intentionally inaccessible to browser roles; the function uses
-- its server-only service role after verifying the signed-in admin account.

create table if not exists public.short_links (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (code ~ '^[A-Za-z0-9_-]{8,16}$'),
  destination_url text not null
    check (char_length(destination_url) between 8 and 2048)
    check (destination_url ~* '^https?://'),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  click_count bigint not null default 0 check (click_count >= 0),
  last_clicked_at timestamptz,
  expires_at timestamptz
);

create index if not exists short_links_created_at_idx
  on public.short_links (created_at desc);

alter table public.short_links enable row level security;

revoke all on table public.short_links from public, anon, authenticated;
grant all on table public.short_links to service_role;

create or replace function public.increment_short_link_click(p_link_id uuid)
returns void
language sql
set search_path = ''
as $function$
  update public.short_links
  set click_count = click_count + 1,
      last_clicked_at = now()
  where id = p_link_id;
$function$;

revoke all on function public.increment_short_link_click(uuid) from public, anon, authenticated;
grant execute on function public.increment_short_link_click(uuid) to service_role;
