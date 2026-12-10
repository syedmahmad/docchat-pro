import { describe, expect, it } from "vitest";

import { parseUploadResponse } from "./parse-upload-response";

describe("parseUploadResponse", () => {
  it("extracts an error message from a JSON error body", () => {
    const result = parseUploadResponse(JSON.stringify({ error: "Only PDF files are allowed." }), false);
    expect(result.errorMessage).toBe("Only PDF files are allowed.");
  });

  it("appends the debug detail to the error message when present", () => {
    const result = parseUploadResponse(
      JSON.stringify({ error: "We could not read that PDF.", debug: "boom" }),
      false,
    );
    expect(result.errorMessage).toBe("We could not read that PDF. (boom)");
  });

  it("builds a success detail from message/pages/chunks on a 2xx response", () => {
    const result = parseUploadResponse(
      JSON.stringify({ message: "Saved", pages: 3, chunks: 12, sourceId: "abc" }),
      true,
    );
    expect(result.successDetail).toBe("Saved · 3 pages · 12 sections");
    expect(result.sourceId).toBe("abc");
  });

  it("singularizes a single page/chunk", () => {
    const result = parseUploadResponse(JSON.stringify({ pages: 1, chunks: 1 }), true);
    expect(result.successDetail).toBe("1 page · 1 section");
  });

  it("falls back to raw short text on malformed JSON", () => {
    const result = parseUploadResponse("Internal Server Error", false);
    expect(result.errorMessage).toBe("Internal Server Error");
  });

  it("ignores overly long malformed text", () => {
    const result = parseUploadResponse("x".repeat(500), false);
    expect(result.errorMessage).toBeUndefined();
  });

  it("returns an empty object for empty input", () => {
    expect(parseUploadResponse("   ", true)).toEqual({});
  });
});
