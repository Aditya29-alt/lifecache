-- 0003_hybrid_search_rpc.sql
-- Hybrid semantic (pgvector cosine similarity) + lexical (tsvector) + chronological search RPC.
-- Runs as SECURITY INVOKER so RLS on evidence_chunks and captures always applies.

create or replace function public.search_evidence_chunks(
  query_embedding vector(768),
  query_text text default '',
  match_count integer default 12,
  start_date timestamptz default null,
  end_date timestamptz default null,
  similarity_threshold double precision default 0.2
)
returns table (
  chunk_id uuid,
  capture_id uuid,
  chunk_index integer,
  content text,
  occurred_at timestamptz,
  capture_title text,
  source_type text,
  storage_path text,
  semantic_score double precision,
  lexical_score double precision,
  combined_score double precision
)
language sql
stable
security invoker
set search_path = public
as $$
  with parsed_query as (
    select
      case
        when nullif(trim(query_text), '') is not null
          then websearch_to_tsquery('english', trim(query_text))
        else null::tsquery
      end as tsq
  ),
  scored as (
    select
      ec.id as chunk_id,
      ec.capture_id,
      ec.chunk_index,
      ec.content,
      coalesce(ec.occurred_at, c.occurred_at, c.created_at) as effective_occurred_at,
      c.title as capture_title,
      c.source_type,
      c.storage_path,
      (1.0 - (ec.embedding <=> query_embedding))::double precision as semantic_score,
      coalesce(
        case
          when pq.tsq is not null then ts_rank_cd(ec.fts, pq.tsq)::double precision
          else 0.0
        end,
        0.0
      ) as lexical_score
    from public.evidence_chunks ec
    inner join public.captures c
      on c.id = ec.capture_id
    cross join parsed_query pq
    where ec.user_id = (select auth.uid())
      and c.user_id = (select auth.uid())
      and ec.embedding is not null
      and (
        start_date is null
        or coalesce(ec.occurred_at, c.occurred_at, c.created_at) >= start_date
      )
      and (
        end_date is null
        or coalesce(ec.occurred_at, c.occurred_at, c.created_at) <= end_date
      )
  )
  select
    s.chunk_id,
    s.capture_id,
    s.chunk_index,
    s.content,
    s.effective_occurred_at as occurred_at,
    s.capture_title,
    s.source_type,
    s.storage_path,
    s.semantic_score,
    s.lexical_score,
    (s.semantic_score * 0.8 + least(s.lexical_score, 1.0) * 0.2) as combined_score
  from scored s
  where s.semantic_score >= similarity_threshold
     or s.lexical_score > 0.0
  order by combined_score desc, s.effective_occurred_at desc
  limit greatest(1, least(coalesce(match_count, 12), 50));
$$;

grant execute on function public.search_evidence_chunks(
  vector(768),
  text,
  integer,
  timestamptz,
  timestamptz,
  double precision
) to authenticated;
