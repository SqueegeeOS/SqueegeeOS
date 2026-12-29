-- Private, owner-reviewed drafts; absolutely no publication events or public media.
create table public.hq_marketing_drafts (
  id uuid primary key,
  revision integer not null default 0 check (revision >= 0),
  content jsonb not null check (jsonb_typeof(content) = 'object'),
  approved_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.hq_marketing_drafts enable row level security;
alter table public.hq_marketing_drafts force row level security;
revoke all on table public.hq_marketing_drafts from public, anon, authenticated;
grant select, insert, update on table public.hq_marketing_drafts to service_role;

create table public.hq_marketing_uploads (
  id uuid primary key,
  mime_type text not null check (mime_type in ('image/jpeg','image/png','image/webp','video/mp4','video/quicktime')),
  size_bytes integer not null check (size_bytes between 1 and 26214400),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
alter table public.hq_marketing_uploads enable row level security;
alter table public.hq_marketing_uploads force row level security;
revoke all on table public.hq_marketing_uploads from public, anon, authenticated;
grant select, insert, update on table public.hq_marketing_uploads to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('homeatlas-marketing-private','homeatlas-marketing-private',false,26214400,
  array['image/jpeg','image/png','image/webp','video/mp4','video/quicktime']);
create policy "hq_marketing_media_service_role_all"
on storage.objects for all to service_role
using (bucket_id = 'homeatlas-marketing-private')
with check (bucket_id = 'homeatlas-marketing-private');
