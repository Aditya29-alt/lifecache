-- 0004_memory_extractions.sql
-- Stores structured Gemini AI extraction outputs, review state, and status per memory.
-- Enforces unique (memory_id) to prevent duplicate extraction records on re-analysis
-- and strict Row Level Security scoped to auth.uid().

create table if not exists public.memory_extractions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  memory_id uuid not null references public.memories (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'processing', 'completed', 'failed')),
  review_status text not null default 'pending_review' check (review_status in ('pending_review', 'accepted', 'edited')),
  model text,
  extraction jsonb,
  error_message text,
  analyzed_at timestamptz,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (memory_id)
);

create index if not exists memory_extractions_user_memory_idx
  on public.memory_extractions (user_id, memory_id);

create index if not exists memory_extractions_user_status_idx
  on public.memory_extractions (user_id, status, updated_at desc);

drop trigger if exists set_memory_extractions_updated_at on public.memory_extractions;
create trigger set_memory_extractions_updated_at
  before update on public.memory_extractions
  for each row
  execute function public.set_updated_at();

alter table public.memory_extractions enable row level security;

drop policy if exists "memory_extractions_select_own" on public.memory_extractions;
create policy "memory_extractions_select_own"
  on public.memory_extractions for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "memory_extractions_insert_own" on public.memory_extractions;
create policy "memory_extractions_insert_own"
  on public.memory_extractions for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.memories m
      where m.id = memory_id and m.user_id = (select auth.uid())
    )
  );

drop policy if exists "memory_extractions_update_own" on public.memory_extractions;
create policy "memory_extractions_update_own"
  on public.memory_extractions for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.memories m
      where m.id = memory_id and m.user_id = (select auth.uid())
    )
  );

drop policy if exists "memory_extractions_delete_own" on public.memory_extractions;
create policy "memory_extractions_delete_own"
  on public.memory_extractions for delete
  to authenticated
  using ((select auth.uid()) = user_id);
