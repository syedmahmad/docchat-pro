import { describe, expect, it } from "vitest";

import { MAX_BYTES } from "@/constants/pdf-upload";

import { validatePdf } from "./validate-pdf";

function makeFile(name: string, type: string, size: number): File {
  const file = new File([new Uint8Array(Math.max(size, 1))], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

describe("validatePdf", () => {
  it("accepts a well-formed, in-budget PDF", () => {
    expect(validatePdf(makeFile("doc.pdf", "application/pdf", 1024))).toBeNull();
  });

  it("rejects a non-PDF file", () => {
    expect(validatePdf(makeFile("doc.txt", "text/plain", 1024))).toMatch(/only pdf/i);
  });

  it("rejects an empty file", () => {
    expect(validatePdf(makeFile("doc.pdf", "application/pdf", 0))).toMatch(/empty/i);
  });

  it("rejects a file over MAX_BYTES", () => {
    expect(validatePdf(makeFile("doc.pdf", "application/pdf", MAX_BYTES + 1))).toMatch(/too large/i);
  });

  it("accepts a file exactly at MAX_BYTES", () => {
    expect(validatePdf(makeFile("doc.pdf", "application/pdf", MAX_BYTES))).toBeNull();
  });
});
