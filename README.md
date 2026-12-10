# DocChat Pro

Chat with any PDF using semantic search and a streaming LLM. Upload a document, ask questions in natural language, and get cited answers that link back to the exact source chunks.

---

## Tech Stack

| Layer            | Technology                           |
| ---------------- | ------------------------------------ |
| Framework        | Next.js 16 (App Router)              |
| Language         | TypeScript                           |
| Styling          | Tailwind CSS v4                      |
| Package manager  | pnpm                                 |
| Vector database  | Supabase (pgvector)                  |
| Embeddings       | Google Gemini `gemini-embedding-001` |
| LLM              | Groq `openai/gpt-oss-120b`           |
| PDF parsing      | pdf-parse                            |
| AI orchestration | LangChain                            |

---

## Prerequisites

- Node.js 20+
- pnpm (`npm install -g pnpm`)
- A [Supabase](https://supabase.com) project with pgvector enabled
- A [Google AI Studio](https://aistudio.google.com) API key (for Gemini embeddings)
- A [Groq](https://console.groq.com) API key

---

## 1. Clone and install

```bash
git clone <repo-url>
cd docchat-pro
pnpm install
```

---

## 2. Environment variables

Copy `.env.example` to `.env.local` and fill in the values:

```bash
cp .env.example .env.local
```

| Variable                    | Required | Used in         | Description                                                     |
| --------------------------- | -------- | --------------- | ----------------------------------------------------------------|
| `NEXT_PUBLIC_SUPABASE_URL`  | Yes      | Client + Server | Supabase project URL                                            |
| `NEXT_PUBLIC_SUPABASE_KEY`  | Yes      | Client          | Supabase anon key                                                |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes      | Server only     | Supabase service role key — bypasses RLS                        |
| `GOOGLE_API_KEY`            | Yes      | Server only     | Gemini embedding API key                                        |
| `GROQ_API_KEY`              | Yes      | Server only     | Groq LLM API key                                                 |
| `CRON_SECRET`               | No       | Server only     | Optional bearer token checked by `/api/cron/keep-alive`          |

> **Never commit `.env.local`** — it is already listed in `.gitignore`.

---

## 3. Supabase database setup

Open the **SQL Editor** in your Supabase dashboard (or use the Supabase CLI) and run the files in
`supabase/migrations/` **in order**. Every statement is idempotent (`create table if not exists`,
`create or replace function`, etc.), so it's safe to re-run them.

| File                                    | What it creates                                                        |
| ---------------------------------------- | ----------------------------------------------------------------------|
| `supabase/migrations/0001_init.sql`      | `vector` extension, `documents` table, `match_documents()` RPC, the `ivfflat` similarity index (required, not optional — without it every query is a full table scan), and a GIN index on `metadata` |
| `supabase/migrations/0002_rate_limits.sql` | `rate_limits` table + `check_rate_limit()` RPC, used by `lib/rate-limit.ts` to throttle the upload/chat routes without needing Upstash/Redis |

The embedding dimension (`768`) matches `gemini-embedding-001` — change it in `0001_init.sql` if
you switch embedding models. Each ingested chunk stores a `source_id` inside `metadata` so chat
can stay scoped to one document.

---

## 4. Run the development server

```bash
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

---

## 5. Usage

1. **Upload** — drag and drop a PDF (max 4 MB, to stay under Vercel's 4.5 MB function payload limit) on the home page and wait for the success message.
2. **Chat** — you are redirected to `/chat` automatically. Type any question about the document.
3. **Citations** — each answer shows citation chips `[1] filename, p.4`. Hover or focus a chip to preview the source chunk; click or tap to open the full source panel.
4. **Scope** — the most recently uploaded document or URL becomes the active chat source and is remembered locally in your browser.
5. **Delete** — hover a document in "Your documents" and click the trash icon (click once more to confirm) to remove it and all its chunks.

---

## Known limitations

This is an intentionally public, auth-free demo (anyone with the link can upload, chat with, or
delete any document — there's no per-user ownership model). What *is* in place to keep that safe
and cheap to run:

- **Abuse/cost protection** — `/api/upload`, `/api/upload-url`, and `/api/ask-agent` are rate
  limited per IP (see `lib/rate-limit.ts` and `supabase/migrations/0002_rate_limits.sql`).
- **SSRF protection** — `/api/upload-url` resolves and validates the target host before fetching,
  rejects private/loopback/link-local addresses, and pins the actual connection to the validated
  IP on every redirect hop (`utils/safe-remote-url.ts`), closing the usual DNS-rebinding gap.
- **Keep-alive** — `/api/cron/keep-alive`, run daily by Vercel Cron (`vercel.json`), prevents the
  Supabase free-tier auto-pause that otherwise breaks every route after ~1 week of inactivity.

What's deliberately **not** in place: per-user auth/isolation, hybrid or re-ranked retrieval, and
OCR for scanned/image-only PDFs. Revisit if this moves beyond a demo.

---

## Project structure

```
docchat-pro/
├── app/
│   ├── api/
│   │   ├── upload/route.ts       # PDF ingestion pipeline
│   │   ├── upload-url/route.ts   # URL ingestion pipeline (SSRF-guarded)
│   │   ├── ask-agent/route.ts    # RAG query + streaming response
│   │   ├── documents/route.ts    # List / delete ingested sources
│   │   └── cron/keep-alive/route.ts  # Daily Supabase keep-alive ping
│   ├── chat/page.tsx             # Chat UI page
│   ├── page.tsx                  # Upload landing page
│   └── layout.tsx
├── features/
│   ├── pdf-upload/               # Upload form, dropzone, status
│   ├── url-upload/                # URL ingestion form, status
│   ├── ingestion/                 # Combined ingestion panel + document list
│   └── chat/                     # Chat UI, messages, citations, source panel
├── lib/
│   ├── ingest.ts                 # Shared sanitize/batch-embed/store pipeline
│   ├── rate-limit.ts             # Supabase-backed per-IP rate limiting
│   └── logger.ts                 # Structured JSON logging
├── services/
│   └── post-pdf-upload.ts        # HTTP client for /api/upload
├── constants/                    # Shared upload/RAG config
├── utils/                        # Pure helpers (validation, formatting, SSRF guard)
├── types/                        # Shared TypeScript types
└── supabase/migrations/          # Versioned SQL schema (run these before first use)
```

---

## Scripts

| Command      | Description                      |
| ------------ | -------------------------------- |
| `pnpm dev`   | Start dev server with hot reload |
| `pnpm build` | Production build                 |
| `pnpm start` | Start production server          |
| `pnpm lint`  | Run ESLint                       |
| `pnpm test`  | Run the vitest unit test suite   |

---

## See also

- [ARCHITECTURE.md](./ARCHITECTURE.md) — detailed walkthrough of how the two core data flows work end-to-end
