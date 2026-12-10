import { describe, expect, it } from "vitest";

import { isPdfFile } from "./is-pdf-file";

function makeFile(name: string, type: string): File {
  return new File(["%PDF-1.4"], name, { type });
}

describe("isPdfFile", () => {
  it("accepts a correctly typed PDF", () => {
    expect(isPdfFile(makeFile("doc.pdf", "application/pdf"))).toBe(true);
  });

  it("accepts a .pdf file with a generic octet-stream MIME", () => {
    expect(isPdfFile(makeFile("doc.pdf", "application/octet-stream"))).toBe(true);
  });

  it("accepts a .pdf file with no MIME type at all", () => {
    expect(isPdfFile(makeFile("doc.pdf", ""))).toBe(true);
  });

  it("accepts a correct MIME type even with an unusual extension", () => {
    expect(isPdfFile(makeFile("doc.bin", "application/pdf"))).toBe(true);
  });

  it("rejects a non-PDF extension with a non-PDF MIME type", () => {
    expect(isPdfFile(makeFile("doc.txt", "text/plain"))).toBe(false);
  });

  it("rejects a .exe file masquerading with an octet-stream MIME", () => {
    expect(isPdfFile(makeFile("virus.exe", "application/octet-stream"))).toBe(false);
  });
});
