-- Isolate website copy from member, customer, and payment data.
create table public.homepage_editor (
  id text primary key check (id = 'homepage'),
  revision integer not null default 0 check (revision >= 0),
  draft jsonb check (draft is null or jsonb_typeof(draft) = 'object'),
  published jsonb check (published is null or jsonb_typeof(published) = 'object'),
  published_at timestamptz
);
alter table public.homepage_editor enable row level security;
alter table public.homepage_editor force row level security;
revoke all on table public.homepage_editor from public, anon, authenticated;
grant select, update on table public.homepage_editor to service_role;
insert into public.homepage_editor (id) values ('homepage');
