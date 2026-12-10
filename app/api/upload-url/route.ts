import { TaskType } from "@google/generative-ai";
import { Document } from "@langchain/core/documents";
import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { MAX_URL_CONTENT_CHARS } from "@/constants/url-upload";
import { embedChunksBatched, sanitizeChunks, storeChunks } from "@/lib/ingest";
import { logError } from "@/lib/logger";
import { PDFParse } from "@/lib/pdf-parser";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { assertPublicHttpUrl, fetchPinned } from "@/utils/safe-remote-url";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_URL_FETCH_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const RATE_LIMIT = { windowSeconds: 600, maxRequests: 5 };

function extractTextFromHtml(html: string): string {
  let text = html.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ");
  text = text.replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ");
  text = text.replace(/<[^>]+>/g, " ");
  text = text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
  return text.replace(/\s+/g, " ").trim();
}

async function fetchWithRedirectGuard(initialUrl: URL): Promise<Response> {
  let currentUrl = new URL(initialUrl);

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
    const addresses = await assertPublicHttpUrl(currentUrl);

    const response = await fetchPinned(currentUrl, addresses, {
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; DocChatBot/1.0; +https://docchat.pro)",
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        throw new Error("Redirect response did not include a location header.");
      }

      currentUrl = new URL(location, currentUrl);
      continue;
    }

    return response;
  }

  throw new Error("Too many redirects.");
}

function getContentLengthBytes(response: Response): number | null {
  const raw = response.headers.get("content-length");
  if (!raw) return null;

  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function POST(request: Request) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const googleApiKey = process.env.GOOGLE_API_KEY;

    if (!supabaseUrl || !supabaseServiceRoleKey || !googleApiKey) {
      return NextResponse.json(
        { error: "Server configuration error: missing Supabase or Google API keys." },
        { status: 500 },
      );
    }

    const supabaseClient = createClient(supabaseUrl, supabaseServiceRoleKey);

    const allowed = await checkRateLimit(supabaseClient, `upload-url:${getClientIp(request)}`, RATE_LIMIT);
    if (!allowed) {
      return NextResponse.json(
        { error: "Too many URL submissions. Please wait a few minutes and try again." },
        { status: 429 },
      );
    }

    const body = (await request.json()) as { url?: unknown };
    const submittedUrl = body.url;

    if (typeof submittedUrl !== "string" || !submittedUrl.trim()) {
      return NextResponse.json(
        { error: "Please provide a valid URL in the request body." },
        { status: 400 },
      );
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(submittedUrl.trim());
    } catch {
      return NextResponse.json(
        {
          error:
            "The URL you entered is not valid. Please use a full URL like https://example.com.",
        },
        { status: 400 },
      );
    }

    const fetchResponse = await fetchWithRedirectGuard(parsedUrl);

    if (!fetchResponse.ok) {
      return NextResponse.json(
        {
          error: `Could not fetch the URL (HTTP ${fetchResponse.status}). Make sure the page is publicly accessible.`,
        },
        { status: 400 },
      );
    }

    const contentLength = getContentLengthBytes(fetchResponse);
    if (contentLength != null && contentLength > MAX_URL_FETCH_BYTES) {
      return NextResponse.json(
        {
          error: `That page is too large to ingest. Maximum fetch size is ${Math.round(
            MAX_URL_FETCH_BYTES / (1024 * 1024),
          )} MB.`,
        },
        { status: 413 },
      );
    }

    const finalUrl = new URL(fetchResponse.url || parsedUrl.toString());
    const contentType = fetchResponse.headers.get("content-type") ?? "";
    const isPdf = contentType.includes("application/pdf") || finalUrl.pathname.toLowerCase().endsWith(".pdf");
    const sourceId = crypto.randomUUID();
    const docs: Document[] = [];

    if (isPdf) {
      const arrayBuffer = await fetchResponse.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_URL_FETCH_BYTES) {
        return NextResponse.json(
          {
            error: `That PDF is too large to ingest. Maximum fetch size is ${Math.round(
              MAX_URL_FETCH_BYTES / (1024 * 1024),
            )} MB.`,
          },
          { status: 413 },
        );
      }

      const parser = new PDFParse({ data: new Uint8Array(arrayBuffer) });
      try {
        const textResult = await parser.getText();

        for (const page of textResult.pages) {
          const text = page.text?.trim();
          if (!text) continue;

          docs.push(
            new Document({
              pageContent: text,
              metadata: {
                source: finalUrl.toString(),
                source_id: sourceId,
                source_label: finalUrl.toString(),
                source_kind: "url-pdf",
                loc: { pageNumber: page.num },
              },
            }),
          );
        }
      } finally {
        await parser.destroy();
      }

      if (docs.length === 0) {
        return NextResponse.json(
          {
            error:
              "No readable text was found in this PDF. It may be image-only or protected.",
          },
          { status: 400 },
        );
      }
    } else {
      const rawHtml = await fetchResponse.text();
      const htmlBytes = new TextEncoder().encode(rawHtml).byteLength;
      if (htmlBytes > MAX_URL_FETCH_BYTES) {
        return NextResponse.json(
          {
            error: `That page is too large to ingest. Maximum fetch size is ${Math.round(
              MAX_URL_FETCH_BYTES / (1024 * 1024),
            )} MB.`,
          },
          { status: 413 },
        );
      }

      const plainText = extractTextFromHtml(rawHtml).slice(0, MAX_URL_CONTENT_CHARS);
      if (!plainText) {
        return NextResponse.json(
          {
            error:
              "We could not extract any readable text from this page. It may require JavaScript to render.",
          },
          { status: 400 },
        );
      }

      docs.push(
        new Document({
          pageContent: plainText,
          metadata: {
            source: finalUrl.toString(),
            source_id: sourceId,
            source_label: finalUrl.toString(),
            source_kind: "web-page",
            loc: { pageNumber: 1 },
          },
        }),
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
      message: "URL ingested and saved successfully.",
      pages: docs.length,
      chunks: rows.length,
      savedChunks: rows.length,
      sourceId,
    });
  } catch (error) {
    logError("upload-url", error);

    const debug =
      process.env.NODE_ENV === "development" && error instanceof Error
        ? { debug: error.message }
        : {};

    return NextResponse.json(
      {
        error:
          "We could not process that URL. Make sure it is publicly accessible and try again.",
        ...debug,
      },
      { status: 500 },
    );
  }
}
