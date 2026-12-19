alter table public.short_links
  add column if not exists worker_name text,
  add column if not exists short_url text,
  add column if not exists provider_status text not null default 'legacy',
  add column if not exists created_via text not null default 'web';

create unique index if not exists short_links_worker_name_idx
  on public.short_links (worker_name)
  where worker_name is not null;

create index if not exists short_links_provider_status_idx
  on public.short_links (provider_status);
