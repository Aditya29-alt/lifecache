-- 0005_knowledge_graph.sql
-- Normalized per-user Knowledge Graph tables with canonical entities, aliases,
-- directed relationships, provenance/source references, epistemic status,
-- confidence scores, strict RLS policies, and explicit table grants.

-- Ensure authenticated role has CRUD privileges on public.memory_extractions
-- (required because project default ACLs grant only Dxtm on postgres-owned tables;
-- all access remains gated by RLS policies on memory_extractions).
grant select, insert, update, delete on table public.memory_extractions to authenticated;

-- 1. Canonical entities per user
create table if not exists public.kg_entities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  entity_type text not null check (
    entity_type in ('person', 'place', 'event', 'organization', 'topic', 'fact')
  ),
  canonical_name text not null,
  normalized_name text not null,
  description text,
  epistemic_kind text not null default 'explicit_fact' check (
    epistemic_kind in ('explicit_fact', 'ai_interpretation')
  ),
  confidence numeric(4, 3) check (
    confidence is null or (confidence >= 0 and confidence <= 1)
  ),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, entity_type, normalized_name)
);

create index if not exists kg_entities_user_type_idx
  on public.kg_entities (user_id, entity_type, canonical_name);

create index if not exists kg_entities_user_norm_idx
  on public.kg_entities (user_id, normalized_name);

drop trigger if exists set_kg_entities_updated_at on public.kg_entities;
create trigger set_kg_entities_updated_at
  before update on public.kg_entities
  for each row
  execute function public.set_updated_at();

-- 2. Entity aliases per user & entity type
create table if not exists public.kg_entity_aliases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  entity_id uuid not null references public.kg_entities (id) on delete cascade,
  entity_type text not null check (
    entity_type in ('person', 'place', 'event', 'organization', 'topic', 'fact')
  ),
  alias text not null,
  normalized_alias text not null,
  created_at timestamptz not null default now(),
  unique (user_id, entity_type, normalized_alias)
);

create index if not exists kg_entity_aliases_entity_idx
  on public.kg_entity_aliases (entity_id);

-- 3. Provenance links between entities and originating memories / extractions
create table if not exists public.kg_entity_mentions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  entity_id uuid not null references public.kg_entities (id) on delete cascade,
  memory_id uuid not null references public.memories (id) on delete cascade,
  extraction_id uuid references public.memory_extractions (id) on delete set null,
  epistemic_kind text not null default 'explicit_fact' check (
    epistemic_kind in ('explicit_fact', 'ai_interpretation')
  ),
  confidence numeric(4, 3) check (
    confidence is null or (confidence >= 0 and confidence <= 1)
  ),
  source_refs text[] not null default '{}'::text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (entity_id, memory_id)
);

create index if not exists kg_entity_mentions_memory_idx
  on public.kg_entity_mentions (user_id, memory_id);

create index if not exists kg_entity_mentions_entity_idx
  on public.kg_entity_mentions (user_id, entity_id);

drop trigger if exists set_kg_entity_mentions_updated_at on public.kg_entity_mentions;
create trigger set_kg_entity_mentions_updated_at
  before update on public.kg_entity_mentions
  for each row
  execute function public.set_updated_at();

-- 4. Directed relationships between canonical entities
create table if not exists public.kg_relationships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source_entity_id uuid not null references public.kg_entities (id) on delete cascade,
  relationship_type text not null check (
    relationship_type ~ '^[A-Z][A-Z0-9_]{1,63}$'
  ),
  target_entity_id uuid not null references public.kg_entities (id) on delete cascade,
  epistemic_kind text not null default 'explicit_fact' check (
    epistemic_kind in ('explicit_fact', 'ai_interpretation')
  ),
  confidence numeric(4, 3) check (
    confidence is null or (confidence >= 0 and confidence <= 1)
  ),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (source_entity_id <> target_entity_id),
  unique (user_id, source_entity_id, relationship_type, target_entity_id)
);

create index if not exists kg_relationships_user_source_idx
  on public.kg_relationships (user_id, source_entity_id);

create index if not exists kg_relationships_user_target_idx
  on public.kg_relationships (user_id, target_entity_id);

drop trigger if exists set_kg_relationships_updated_at on public.kg_relationships;
create trigger set_kg_relationships_updated_at
  before update on public.kg_relationships
  for each row
  execute function public.set_updated_at();

-- 5. Provenance links between relationships and originating memories / extractions
create table if not exists public.kg_relationship_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  relationship_id uuid not null references public.kg_relationships (id) on delete cascade,
  memory_id uuid not null references public.memories (id) on delete cascade,
  extraction_id uuid references public.memory_extractions (id) on delete set null,
  epistemic_kind text not null default 'explicit_fact' check (
    epistemic_kind in ('explicit_fact', 'ai_interpretation')
  ),
  confidence numeric(4, 3) check (
    confidence is null or (confidence >= 0 and confidence <= 1)
  ),
  source_refs text[] not null default '{}'::text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (relationship_id, memory_id)
);

create index if not exists kg_relationship_sources_memory_idx
  on public.kg_relationship_sources (user_id, memory_id);

create index if not exists kg_relationship_sources_rel_idx
  on public.kg_relationship_sources (user_id, relationship_id);

drop trigger if exists set_kg_relationship_sources_updated_at on public.kg_relationship_sources;
create trigger set_kg_relationship_sources_updated_at
  before update on public.kg_relationship_sources
  for each row
  execute function public.set_updated_at();

-- ============================================================================
-- Row Level Security (RLS) & Explicit Role Grants
-- ============================================================================

alter table public.kg_entities enable row level security;
alter table public.kg_entity_aliases enable row level security;
alter table public.kg_entity_mentions enable row level security;
alter table public.kg_relationships enable row level security;
alter table public.kg_relationship_sources enable row level security;

grant select, insert, update, delete on table public.kg_entities to authenticated;
grant select, insert, update, delete on table public.kg_entity_aliases to authenticated;
grant select, insert, update, delete on table public.kg_entity_mentions to authenticated;
grant select, insert, update, delete on table public.kg_relationships to authenticated;
grant select, insert, update, delete on table public.kg_relationship_sources to authenticated;

-- kg_entities policies
drop policy if exists "kg_entities_select_own" on public.kg_entities;
create policy "kg_entities_select_own"
  on public.kg_entities for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "kg_entities_insert_own" on public.kg_entities;
create policy "kg_entities_insert_own"
  on public.kg_entities for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "kg_entities_update_own" on public.kg_entities;
create policy "kg_entities_update_own"
  on public.kg_entities for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "kg_entities_delete_own" on public.kg_entities;
create policy "kg_entities_delete_own"
  on public.kg_entities for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- kg_entity_aliases policies
drop policy if exists "kg_entity_aliases_select_own" on public.kg_entity_aliases;
create policy "kg_entity_aliases_select_own"
  on public.kg_entity_aliases for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "kg_entity_aliases_insert_own" on public.kg_entity_aliases;
create policy "kg_entity_aliases_insert_own"
  on public.kg_entity_aliases for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.kg_entities e
      where e.id = entity_id and e.user_id = (select auth.uid())
    )
  );

drop policy if exists "kg_entity_aliases_update_own" on public.kg_entity_aliases;
create policy "kg_entity_aliases_update_own"
  on public.kg_entity_aliases for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.kg_entities e
      where e.id = entity_id and e.user_id = (select auth.uid())
    )
  );

drop policy if exists "kg_entity_aliases_delete_own" on public.kg_entity_aliases;
create policy "kg_entity_aliases_delete_own"
  on public.kg_entity_aliases for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- kg_entity_mentions policies
drop policy if exists "kg_entity_mentions_select_own" on public.kg_entity_mentions;
create policy "kg_entity_mentions_select_own"
  on public.kg_entity_mentions for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "kg_entity_mentions_insert_own" on public.kg_entity_mentions;
create policy "kg_entity_mentions_insert_own"
  on public.kg_entity_mentions for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.kg_entities e
      where e.id = entity_id and e.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.memories m
      where m.id = memory_id and m.user_id = (select auth.uid())
    )
  );

drop policy if exists "kg_entity_mentions_update_own" on public.kg_entity_mentions;
create policy "kg_entity_mentions_update_own"
  on public.kg_entity_mentions for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.kg_entities e
      where e.id = entity_id and e.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.memories m
      where m.id = memory_id and m.user_id = (select auth.uid())
    )
  );

drop policy if exists "kg_entity_mentions_delete_own" on public.kg_entity_mentions;
create policy "kg_entity_mentions_delete_own"
  on public.kg_entity_mentions for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- kg_relationships policies
drop policy if exists "kg_relationships_select_own" on public.kg_relationships;
create policy "kg_relationships_select_own"
  on public.kg_relationships for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "kg_relationships_insert_own" on public.kg_relationships;
create policy "kg_relationships_insert_own"
  on public.kg_relationships for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.kg_entities s
      where s.id = source_entity_id and s.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.kg_entities t
      where t.id = target_entity_id and t.user_id = (select auth.uid())
    )
  );

drop policy if exists "kg_relationships_update_own" on public.kg_relationships;
create policy "kg_relationships_update_own"
  on public.kg_relationships for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.kg_entities s
      where s.id = source_entity_id and s.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.kg_entities t
      where t.id = target_entity_id and t.user_id = (select auth.uid())
    )
  );

drop policy if exists "kg_relationships_delete_own" on public.kg_relationships;
create policy "kg_relationships_delete_own"
  on public.kg_relationships for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- kg_relationship_sources policies
drop policy if exists "kg_relationship_sources_select_own" on public.kg_relationship_sources;
create policy "kg_relationship_sources_select_own"
  on public.kg_relationship_sources for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "kg_relationship_sources_insert_own" on public.kg_relationship_sources;
create policy "kg_relationship_sources_insert_own"
  on public.kg_relationship_sources for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.kg_relationships r
      where r.id = relationship_id and r.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.memories m
      where m.id = memory_id and m.user_id = (select auth.uid())
    )
  );

drop policy if exists "kg_relationship_sources_update_own" on public.kg_relationship_sources;
create policy "kg_relationship_sources_update_own"
  on public.kg_relationship_sources for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.kg_relationships r
      where r.id = relationship_id and r.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.memories m
      where m.id = memory_id and m.user_id = (select auth.uid())
    )
  );

drop policy if exists "kg_relationship_sources_delete_own" on public.kg_relationship_sources;
create policy "kg_relationship_sources_delete_own"
  on public.kg_relationship_sources for delete
  to authenticated
  using ((select auth.uid()) = user_id);
