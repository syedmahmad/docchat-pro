import type { Document } from "@langchain/core/documents";
import { describe, expect, it, vi } from "vitest";

import { embedChunksBatched, sanitizeChunks, storeChunks } from "./ingest";

function makeEmbeddings(embedDocuments: (texts: string[]) => Promise<number[][]>) {
  return { embedDocuments } as unknown as import("@langchain/google-genai").GoogleGenerativeAIEmbeddings;
}

describe("sanitizeChunks", () => {
  it("strips null bytes and lone UTF-16 surrogates", () => {
    const chunks = [
      { pageContent: "hello\u0000world\uD800", metadata: { a: 1 } },
    ] as Document[];

    expect(sanitizeChunks(chunks)).toEqual([{ content: "helloworld", metadata: { a: 1 } }]);
  });

  it("drops chunks that are empty after sanitizing", () => {
    const chunks = [
      { pageContent: "\u0000\u0000", metadata: {} },
      { pageContent: "kept", metadata: {} },
    ] as Document[];

    expect(sanitizeChunks(chunks)).toEqual([{ content: "kept", metadata: {} }]);
  });
});

describe("embedChunksBatched", () => {
  it("embeds in a single batch call when under the batch size", async () => {
    const embedDocuments = vi.fn().mockResolvedValue([[1, 2], [3, 4]]);
    const rows = await embedChunksBatched(makeEmbeddings(embedDocuments), [
      { content: "a", metadata: {} },
      { content: "b", metadata: {} },
    ]);

    expect(embedDocuments).toHaveBeenCalledTimes(1);
    expect(rows).toEqual([
      { content: "a", metadata: {}, embedding: [1, 2] },
      { content: "b", metadata: {}, embedding: [3, 4] },
    ]);
  });

  it("retries a rate-limited batch instead of failing the whole upload", async () => {
    // retryDelay: 0s keeps the backoff wait at 0ms so the test doesn't sleep.
    const embedDocuments = vi
      .fn()
      .mockRejectedValueOnce(new Error('429 Too Many Requests {"retryDelay":"0s"}'))
      .mockResolvedValueOnce([[1]]);

    const rows = await embedChunksBatched(makeEmbeddings(embedDocuments), [{ content: "a", metadata: {} }]);

    expect(embedDocuments).toHaveBeenCalledTimes(2);
    expect(rows).toEqual([{ content: "a", metadata: {}, embedding: [1] }]);
  });

  it("drops a batch that still fails after retries, without throwing", async () => {
    const embedDocuments = vi
      .fn()
      .mockRejectedValue(new Error('429 Too Many Requests {"retryDelay":"0s"}'));

    const rows = await embedChunksBatched(makeEmbeddings(embedDocuments), [{ content: "a", metadata: {} }]);

    expect(rows).toEqual([]);
    expect(embedDocuments).toHaveBeenCalledTimes(3);
  });

  it("propagates a non-rate-limit error immediately", async () => {
    const embedDocuments = vi.fn().mockRejectedValue(new Error("invalid api key"));

    await expect(
      embedChunksBatched(makeEmbeddings(embedDocuments), [{ content: "a", metadata: {} }]),
    ).rejects.toThrow("invalid api key");
    expect(embedDocuments).toHaveBeenCalledTimes(1);
  });
});

describe("storeChunks", () => {
  it("inserts rows and throws with the Supabase error message on failure", async () => {
    const insert = vi.fn().mockResolvedValue({ error: { message: "boom" } });
    const supabase = { from: () => ({ insert }) } as unknown as import("@supabase/supabase-js").SupabaseClient;

    await expect(
      storeChunks(supabase, [{ content: "a", metadata: {}, embedding: [1] }]),
    ).rejects.toThrow(/boom/);
  });

  it("does nothing for an empty row list", async () => {
    const insert = vi.fn();
    const supabase = { from: () => ({ insert }) } as unknown as import("@supabase/supabase-js").SupabaseClient;

    await storeChunks(supabase, []);
    expect(insert).not.toHaveBeenCalled();
  });
});
