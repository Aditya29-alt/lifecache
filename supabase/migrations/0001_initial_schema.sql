-- 0001_initial_schema.sql
-- Core LifeCache schema: profiles, captures, memories, memory_evidence, evidence_chunks (pgvector + FTS)
-- with strict Row Level Security (RLS) policies scoped to auth.uid().

create extension if not exists pgcrypto;
create extension if not exists vector;

-- Automatically update updated_at timestamps
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. User profiles (1:1 with auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists set_profiles_updated_at on public.profiles;
create trigger set_profiles_updated_at
  before update on public.profiles
  for each row
  execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do update
    set email = excluded.email;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- 2. Captures (raw digital fragments / primary evidence)
create table if not exists public.captures (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source_type text not null check (source_type in ('note', 'image', 'document', 'link', 'audio')),
  title text,
  raw_text text,
  extracted_text text,
  storage_bucket text,
  storage_path text,
  mime_type text,
  file_size_bytes bigint check (file_size_bytes is null or file_size_bytes >= 0),
  occurred_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  processing_status text not null default 'pending' check (processing_status in ('pending', 'processing', 'ready', 'failed')),
  processing_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists captures_user_timeline_idx
  on public.captures (user_id, occurred_at desc nulls last, created_at desc);

create index if not exists captures_user_status_idx
  on public.captures (user_id, processing_status);

drop trigger if exists set_captures_updated_at on public.captures;
create trigger set_captures_updated_at
  before update on public.captures
  for each row
  execute function public.set_updated_at();

-- 3. Memories (reconstructed chronological experiences)
create table if not exists public.memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  summary text not null,
  occurred_start timestamptz,
  occurred_end timestamptz,
  location text,
  tags text[] not null default '{}'::text[],
  confidence_score numeric(4, 3) check (
    confidence_score is null or (confidence_score >= 0 and confidence_score <= 1)
  ),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    occurred_start is null
    or occurred_end is null
    or occurred_end >= occurred_start
  )
);

create index if not exists memories_user_chronology_idx
  on public.memories (user_id, occurred_start desc nulls last, created_at desc);

drop trigger if exists set_memories_updated_at on public.memories;
create trigger set_memories_updated_at
  before update on public.memories
  for each row
  execute function public.set_updated_at();

-- 4. Memory <-> Capture evidence links
create table if not exists public.memory_evidence (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  memory_id uuid not null references public.memories (id) on delete cascade,
  capture_id uuid not null references public.captures (id) on delete cascade,
  excerpt text,
  rationale text,
  created_at timestamptz not null default now(),
  unique (memory_id, capture_id)
);

create index if not exists memory_evidence_memory_idx
  on public.memory_evidence (memory_id);

create index if not exists memory_evidence_capture_idx
  on public.memory_evidence (capture_id);

-- 5. Evidence chunks (pgvector embeddings + full-text search)
create table if not exists public.evidence_chunks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  capture_id uuid not null references public.captures (id) on delete cascade,
  chunk_index integer not null check (chunk_index >= 0),
  content text not null,
  occurred_at timestamptz,
  embedding vector(768),
  fts tsvector generated always as (to_tsvector('english', coalesce(content, ''))) stored,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (capture_id, chunk_index)
);

create index if not exists evidence_chunks_user_time_idx
  on public.evidence_chunks (user_id, occurred_at desc nulls last);

create index if not exists evidence_chunks_fts_gin_idx
  on public.evidence_chunks using gin (fts);

create index if not exists evidence_chunks_embedding_hnsw_idx
  on public.evidence_chunks using hnsw (embedding vector_cosine_ops);

-- ============================================================================
-- Row Level Security (RLS)
-- ============================================================================

alter table public.profiles enable row level security;
alter table public.captures enable row level security;
alter table public.memories enable row level security;
alter table public.memory_evidence enable row level security;
alter table public.evidence_chunks enable row level security;

-- Profiles policies
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check ((select auth.uid()) = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Captures policies
drop policy if exists "captures_select_own" on public.captures;
create policy "captures_select_own"
  on public.captures for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "captures_insert_own" on public.captures;
create policy "captures_insert_own"
  on public.captures for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "captures_update_own" on public.captures;
create policy "captures_update_own"
  on public.captures for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "captures_delete_own" on public.captures;
create policy "captures_delete_own"
  on public.captures for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Memories policies
drop policy if exists "memories_select_own" on public.memories;
create policy "memories_select_own"
  on public.memories for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "memories_insert_own" on public.memories;
create policy "memories_insert_own"
  on public.memories for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "memories_update_own" on public.memories;
create policy "memories_update_own"
  on public.memories for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "memories_delete_own" on public.memories;
create policy "memories_delete_own"
  on public.memories for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Memory evidence policies (ensure user owns row AND linked memory + capture)
drop policy if exists "memory_evidence_select_own" on public.memory_evidence;
create policy "memory_evidence_select_own"
  on public.memory_evidence for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "memory_evidence_insert_own" on public.memory_evidence;
create policy "memory_evidence_insert_own"
  on public.memory_evidence for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.memories m
      where m.id = memory_id and m.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.captures c
      where c.id = capture_id and c.user_id = (select auth.uid())
    )
  );

drop policy if exists "memory_evidence_update_own" on public.memory_evidence;
create policy "memory_evidence_update_own"
  on public.memory_evidence for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.memories m
      where m.id = memory_id and m.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.captures c
      where c.id = capture_id and c.user_id = (select auth.uid())
    )
  );

drop policy if exists "memory_evidence_delete_own" on public.memory_evidence;
create policy "memory_evidence_delete_own"
  on public.memory_evidence for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Evidence chunks policies
drop policy if exists "evidence_chunks_select_own" on public.evidence_chunks;
create policy "evidence_chunks_select_own"
  on public.evidence_chunks for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "evidence_chunks_insert_own" on public.evidence_chunks;
create policy "evidence_chunks_insert_own"
  on public.evidence_chunks for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.captures c
      where c.id = capture_id and c.user_id = (select auth.uid())
    )
  );

drop policy if exists "evidence_chunks_update_own" on public.evidence_chunks;
create policy "evidence_chunks_update_own"
  on public.evidence_chunks for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.captures c
      where c.id = capture_id and c.user_id = (select auth.uid())
    )
  );

drop policy if exists "evidence_chunks_delete_own" on public.evidence_chunks;
create policy "evidence_chunks_delete_own"
  on public.evidence_chunks for delete
  to authenticated
  using ((select auth.uid()) = user_id);
