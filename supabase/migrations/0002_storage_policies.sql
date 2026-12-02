-- 0002_storage_policies.sql
-- Private Supabase Storage bucket for captured digital artifacts (images, PDFs, text, audio).
-- Enforces strict per-user prefix isolation: {user_id}/{capture_id}/{filename}

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'captures',
  'captures',
  false,
  26214400, -- 25 MB per file
  array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'application/pdf',
    'text/plain',
    'text/markdown',
    'audio/mpeg',
    'audio/mp4',
    'audio/wav',
    'audio/webm'
  ]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Policies on storage.objects scoped to the private 'captures' bucket
drop policy if exists "captures_storage_select_own" on storage.objects;
create policy "captures_storage_select_own"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'captures'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists "captures_storage_insert_own" on storage.objects;
create policy "captures_storage_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'captures'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists "captures_storage_update_own" on storage.objects;
create policy "captures_storage_update_own"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'captures'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  )
  with check (
    bucket_id = 'captures'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists "captures_storage_delete_own" on storage.objects;
create policy "captures_storage_delete_own"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'captures'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );
