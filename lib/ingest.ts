import type { Document } from "@langchain/core/documents";
import type { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import type { SupabaseClient } from "@supabase/supabase-js";

import { logWarn } from "@/lib/logger";

const EMBED_BATCH_SIZE = 25;
const INSERT_BATCH_SIZE = 50;

export type SanitizedChunk = {
  content: string;
  metadata: Record<string, unknown>;
};

export type EmbeddedRow = {
  content: string;
  metadata: Record<string, unknown>;
  embedding: number[];
};

/** Strips characters Postgres will reject outright (null bytes, lone UTF-16 surrogates). */
export function sanitizeChunks(chunks: Document[]): SanitizedChunk[] {
  return chunks
    .map((chunk) => ({
      content: chunk.pageContent.replace(/\u0000/g, "").replace(/[\uD800-\uDFFF]/g, ""),
      metadata: chunk.metadata,
    }))
    .filter((chunk) => chunk.content.trim().length > 0);
}

async function embedBatchWithRetry(
  embeddings: GoogleGenerativeAIEmbeddings,
  texts: string[],
  maxRetries = 3,
): Promise<number[][]> {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const result = await embeddings.embedDocuments(texts);
      if (result.length !== texts.length || result.some((vec) => !vec.length)) {
        throw new Error("429 Too Many Requests: embedding batch returned incomplete (quota likely exceeded)");
      }
      return result;
    } catch (err: unknown) {
      const isRateLimit =
        err instanceof Error &&
        (err.message.includes("429") || err.message.includes("Too Many Requests"));

      // A non-rate-limit error (bad API key, network failure, ...) is a real
      // problem — fail the whole ingestion immediately rather than silently
      // dropping chunks.
      if (!isRateLimit) throw err;

      if (attempt === maxRetries - 1) {
        // Still rate-limited after every retry: drop this batch instead of
        // failing the rest of the document's chunks along with it.
        logWarn("ingest.embed", "Giving up on a batch after exhausting retries", {
          maxRetries,
          batchSize: texts.length,
        });
        return [];
      }

      const retryMatch = err instanceof Error && err.message.match(/retryDelay["\s:]+(\d+)s/);
      const waitMs = retryMatch ? parseInt(retryMatch[1]) * 1000 : (attempt + 1) * 10_000;

      logWarn("ingest.embed", `Rate limited — retrying batch in ${waitMs / 1000}s`, {
        attempt: attempt + 1,
        maxRetries,
        batchSize: texts.length,
      });
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  return [];
}

/**
 * Embeds chunks in batches (instead of one network round-trip per chunk) so
 * ingesting a large document doesn't risk the serverless function's
 * maxDuration. Falls back to dropping a batch (rather than failing the whole
 * upload) if it can't be embedded after retries, same as the previous
 * per-chunk behavior.
 */
export async function embedChunksBatched(
  embeddings: GoogleGenerativeAIEmbeddings,
  chunks: SanitizedChunk[],
): Promise<EmbeddedRow[]> {
  const rows: EmbeddedRow[] = [];

  for (let i = 0; i < chunks.length; i += EMBED_BATCH_SIZE) {
    const batch = chunks.slice(i, i + EMBED_BATCH_SIZE);
    const vectors = await embedBatchWithRetry(
      embeddings,
      batch.map((chunk) => chunk.content),
    );

    if (!vectors.length) continue;

    batch.forEach((chunk, idx) => {
      const embedding = vectors[idx];
      if (embedding?.length) {
        rows.push({ content: chunk.content, metadata: chunk.metadata, embedding });
      }
    });
  }

  return rows;
}

/** Inserts rows in batches to stay under Supabase's payload limits. */
export async function storeChunks(
  supabase: SupabaseClient,
  rows: EmbeddedRow[],
): Promise<void> {
  for (let index = 0; index < rows.length; index += INSERT_BATCH_SIZE) {
    const batch = rows.slice(index, index + INSERT_BATCH_SIZE);
    const { error } = await supabase.from("documents").insert(batch);

    if (error) {
      throw new Error(`Supabase insert failed: ${error.message}`);
    }
  }
}
