-- Core vector store for DocChat Pro.
-- Apply in the Supabase SQL editor (or `supabase db push`) before running the app.
-- Safe to re-run: every statement is idempotent.

create extension if not exists vector;

create table if not exists public.documents (
  id         bigserial primary key,
  content    text        not null,
  metadata   jsonb       not null default '{}',
  embedding  vector(768) not null
);

-- Embedding dimension (768) matches gemini-embedding-001 — change both if you switch models.
-- Each ingested chunk stores a source_id inside metadata so chat can stay scoped to one document.

create or replace function public.match_documents(
  query_embedding vector(768),
  match_count     int     default 5,
  match_threshold float   default 0.3,
  match_source_id text    default null
)
returns table (
  id         bigint,
  content    text,
  metadata   jsonb,
  similarity float
)
language plpgsql
as $$
begin
  return query
  select
    documents.id,
    documents.content,
    documents.metadata,
    1 - (documents.embedding <=> query_embedding) as similarity
  from documents
  where 1 - (documents.embedding <=> query_embedding) > match_threshold
    and (
      match_source_id is null
      or documents.metadata ->> 'source_id' = match_source_id
    )
  order by documents.embedding <=> query_embedding
  limit match_count;
end;
$$;

-- Required, not optional: without it, match_documents does a full sequential
-- scan over every chunk as the table grows.
create index if not exists documents_embedding_ivfflat_idx
  on public.documents
  using ivfflat (embedding vector_cosine_ops)
  with (lists = 100);

-- Speeds up source_id lookups (the /api/documents listing and the ask-agent
-- "does this source have any rows at all" fallback check).
create index if not exists documents_metadata_gin_idx
  on public.documents
  using gin (metadata);
