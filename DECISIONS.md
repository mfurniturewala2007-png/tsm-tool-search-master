# Decisions Log

## Step 1: Project Setup, Design Tokens, Schema & Login
1. **Routing without extra libraries**: Section 11 forbids extra libraries beyond Section 2 (`React + TypeScript + Tailwind, Vite`). Instead of adding `react-router-dom`, we use a minimal History API router (`src/lib/router.ts`) supporting `/login`, `/`, `/admin`, `/admin/brands`, `/admin/synonyms`.
2. **Tailwind v4 + CSS custom properties**: Using `@tailwindcss/vite` with `@theme` mapped to `:root` / `prefers-color-scheme: dark` CSS variables (`--bg`, `--surface`, `--ink`, `--ink-2`, `--line`, `--accent`, `--accent-text`, `--accent-soft`, `--ok`, `--warn`, `--bad`) so no hard-coded colors appear in components.
3. **Catalog empty page tracking**: Added `empty_page_numbers int[]` and `error_message text` to `catalogs` alongside `empty_pages int` so Step 5 can display the exact scanned page numbers when clicking `N empty pages` and show failure reasons on `Retry`.
4. **RLS admin enforcement**: `public.is_admin()` checks `auth.role() = 'authenticated'` and `lower(auth.jwt() ->> 'email') = lower(current_setting('app.admin_email', true))` (fail-closed if unset). Set `alter database postgres set app.admin_email = '<ADMIN_EMAIL>';` in Supabase SQL Editor.

## Embedding Model Update
- `models/text-embedding-004` returned 404 on Gemini `v1beta` (`ListModels` returned `models/gemini-embedding-001`). Updated `api/_lib/embeddings.ts` to `models/gemini-embedding-001` with `outputDimensionality: 768` to match `vector(768)` in `chunks`.

## PDF.js Serverless Compatibility
- Pinned `pdfjs-dist@4.10.38` (instead of v6.5.x which requires Node >=22.13) and set `globalThis.pdfjsWorker = { WorkerMessageHandler }` lazily inside `api/ingest-batch.ts` so Vercel Node serverless functions do not fail resolving `pdf.worker.mjs`.

## Product Pictures Step 1: Geometry
- Added `public.products` table (with `bbox_x0/y0/x1/y1`, `image_path`, `image_kind`) and private `product-images` storage bucket in `0005_products_pictures.sql` instead of altering `chunks`, so each cropped product image maps cleanly to a product row.
- Browser-side `computePageProductCrops` groups `pdfjs-dist` text items into product blocks and pairs them with `getOperatorList()` image paint transforms (falling back to 25% upward/sideways vector extension or `page` thumbnail when `<48px`, `>60%` area, or scanned).
