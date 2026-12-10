import { TaskType } from "@google/generative-ai";
import { Document } from "@langchain/core/documents";
import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { MAX_BYTES } from "@/constants/pdf-upload";
import { embedChunksBatched, sanitizeChunks, storeChunks } from "@/lib/ingest";
import { logError } from "@/lib/logger";
import { PDFParse } from "@/lib/pdf-parser";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { isPdfFile } from "@/utils/is-pdf-file";

export const runtime = "nodejs";
export const maxDuration = 60;

const RATE_LIMIT = { windowSeconds: 600, maxRequests: 5 };

export async function POST(request: Request) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const googleApiKey = process.env.GOOGLE_API_KEY;

    if (!supabaseUrl || !supabaseServiceRoleKey || !googleApiKey) {
      return NextResponse.json(
        { error: "Missing Supabase or Google environment variables." },
        { status: 500 },
      );
    }

    const supabaseClient = createClient(supabaseUrl, supabaseServiceRoleKey);

    const allowed = await checkRateLimit(supabaseClient, `upload:${getClientIp(request)}`, RATE_LIMIT);
    if (!allowed) {
      return NextResponse.json(
        { error: "Too many uploads. Please wait a few minutes and try again." },
        { status: 429 },
      );
    }

    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Please choose a PDF file to upload." },
        { status: 400 },
      );
    }

    if (!isPdfFile(file)) {
      return NextResponse.json(
        { error: "Only PDF files are allowed." },
        { status: 400 },
      );
    }

    if (file.size === 0) {
      return NextResponse.json(
        { error: "This file appears to be empty." },
        { status: 400 },
      );
    }

    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        {
          error: `File is too large. Maximum size is ${Math.round(MAX_BYTES / (1024 * 1024))} MB.`,
        },
        { status: 413 },
      );
    }

    const sourceId = crypto.randomUUID();
    const data = new Uint8Array(await file.arrayBuffer());
    const parser = new PDFParse({ data });

    try {
      const textResult = await parser.getText();
      const docs: Document[] = [];

      for (const page of textResult.pages) {
        const text = page.text?.trim();
        if (!text) continue;

        docs.push(
          new Document({
            pageContent: text,
            metadata: {
              source: file.name,
              source_id: sourceId,
              source_label: file.name,
              source_kind: "pdf",
              loc: { pageNumber: page.num },
            },
          }),
        );
      }

      if (docs.length === 0) {
        return NextResponse.json(
          {
            error:
              "No readable text was found in this PDF. It may be image-only or password-protected.",
          },
          { status: 400 },
        );
      }

      const splitter = new RecursiveCharacterTextSplitter({
        chunkSize: 500,
        chunkOverlap: 50,
      });

      const chunks = await splitter.splitDocuments(docs);

      const embeddings = new GoogleGenerativeAIEmbeddings({
        apiKey: googleApiKey,
        model: "gemini-embedding-001",
        taskType: TaskType.RETRIEVAL_DOCUMENT,
      });

      const sanitizedChunks = sanitizeChunks(chunks);
      const rows = await embedChunksBatched(embeddings, sanitizedChunks);
      await storeChunks(supabaseClient, rows);

      return NextResponse.json({
        message: "PDF uploaded, chunked, embedded, and saved successfully.",
        pages: docs.length,
        chunks: rows.length,
        savedChunks: rows.length,
        sourceId,
      });
    } finally {
      await parser.destroy();
    }
  } catch (error) {
    logError("upload", error);

    const debug =
      process.env.NODE_ENV === "development" && error instanceof Error
        ? { debug: error.message }
        : {};

    return NextResponse.json(
      {
        error: "We could not read that PDF. Try another file.",
        ...debug,
      },
      { status: 500 },
    );
  }
}
