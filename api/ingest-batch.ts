import type { IncomingMessage, ServerResponse } from 'node:http'
import { chunkPageText } from './_lib/chunker.js'
import { embedTextsOptional } from './_lib/embeddings.js'
import { extractPartsFromText } from './_lib/partExtractor.js'
import { getSupabaseAdmin, requireAdmin } from './_lib/supabaseAdmin.js'

const PAGES_PER_BATCH = 15

interface ApiRequest extends IncomingMessage {
  body?: unknown
}

interface ApiResponse extends ServerResponse {
  status: (code: number) => ApiResponse
  json: (data: unknown) => void
}

async function readJsonBody(req: ApiRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>
  }
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  return JSON.parse(raw) as Record<string, unknown>
}

interface TextItemLike {
  str?: string
  hasEOL?: boolean
  transform?: number[]
}

function extractLinesFromTextContent(items: TextItemLike[]): string {
  const lines: string[] = []
  let currentLine = ''
  let lastY: number | null = null

  for (const item of items) {
    const str = item.str ?? ''
    const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null

    if (lastY !== null && y !== null && Math.abs(y - lastY) > 3 && currentLine.trim()) {
      lines.push(currentLine.trim())
      currentLine = ''
    }

    if (str) {
      currentLine += (currentLine && !currentLine.endsWith(' ') && !str.startsWith(' ') ? ' ' : '') + str
    }

    if (item.hasEOL) {
      if (currentLine.trim()) lines.push(currentLine.trim())
      currentLine = ''
      lastY = null
    } else if (y !== null) {
      lastY = y
    }
  }

  if (currentLine.trim()) {
    lines.push(currentLine.trim())
  }

  return lines.join('\n')
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  let catalogId = ''
  const supabase = getSupabaseAdmin()

  try {
    await requireAdmin(req.headers.authorization)

    const body = await readJsonBody(req)
    catalogId = typeof body.catalog_id === 'string' ? body.catalog_id : ''
    if (!catalogId) {
      res.status(400).json({ error: 'catalog_id is required' })
      return
    }

    const { data: catalog, error: catErr } = await supabase
      .from('catalogs')
      .select('id, brand_id, file_path, page_count, pages_done, empty_pages, empty_page_numbers, status, brands(part_regex)')
      .eq('id', catalogId)
      .single()

    if (catErr || !catalog) {
      res.status(404).json({ error: catErr?.message ?? 'Catalog not found' })
      return
    }

    const brandRel = catalog.brands as unknown as { part_regex: string | null } | Array<{ part_regex: string | null }> | null
    const partRegex = Array.isArray(brandRel) ? brandRel[0]?.part_regex : brandRel?.part_regex

    const { data: fileBlob, error: dlErr } = await supabase.storage
      .from('catalogs')
      .download(catalog.file_path)

    if (dlErr || !fileBlob) {
      throw new Error(`Failed to download PDF: ${dlErr?.message ?? 'Unknown error'}`)
    }

    const pdfBytes = new Uint8Array(await fileBlob.arrayBuffer())

    // Load pdfjs-dist legacy build and inline worker handler for Vercel serverless
    // @ts-expect-error pdfjs-dist worker module has no bundled .d.ts
    const pdfjsWorkerMod = await import('pdfjs-dist/legacy/build/pdf.worker.mjs')
    const WorkerMessageHandler =
      pdfjsWorkerMod.WorkerMessageHandler ?? pdfjsWorkerMod.default?.WorkerMessageHandler
    if (!WorkerMessageHandler) {
      throw new Error(
        `pdfjsWorker missing WorkerMessageHandler (keys: ${Object.keys(pdfjsWorkerMod).join(',')})`,
      )
    }
    ;(globalThis as unknown as { pdfjsWorker?: unknown }).pdfjsWorker = {
      WorkerMessageHandler,
    }
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const loadingTask = pdfjs.getDocument({
      data: pdfBytes,
      useWorkerFetch: false,
      verbosity: 0,
    })
    const pdfDoc = await loadingTask.promise
    const numPages = pdfDoc.numPages

    const startPage = Math.max(1, (catalog.pages_done ?? 0) + 1)
    if (startPage > numPages) {
      await supabase
        .from('catalogs')
        .update({
          page_count: numPages,
          pages_done: numPages,
          status: 'ready',
          error_message: null,
        })
        .eq('id', catalogId)

      res.status(200).json({
        catalog_id: catalogId,
        page_count: numPages,
        pages_done: numPages,
        empty_pages: catalog.empty_pages ?? 0,
        status: 'ready',
        done: true,
      })
      return
    }

    const endPage = Math.min(startPage + PAGES_PER_BATCH - 1, numPages)

    if (catalog.status === 'queued' || catalog.page_count !== numPages) {
      await supabase
        .from('catalogs')
        .update({ page_count: numPages, status: 'processing', error_message: null })
        .eq('id', catalogId)
    }

    const emptyPageSet = new Set<number>(catalog.empty_page_numbers ?? [])
    const pendingChunks: Array<{
      catalog_id: string
      page: number
      chunk_index: number
      content: string
      part_nos: string[]
      extracted_parts: ReturnType<typeof extractPartsFromText>
    }> = []

    for (let pageNum = startPage; pageNum <= endPage; pageNum++) {
      const page = await pdfDoc.getPage(pageNum)
      const textContent = await page.getTextContent()
      const pageText = extractLinesFromTextContent(textContent.items as TextItemLike[])
      const hasReadableText = /[A-Za-z0-9]/.test(pageText) && pageText.trim().length >= 5

      if (!hasReadableText) {
        emptyPageSet.add(pageNum)
        continue
      }

      const pageChunks = chunkPageText(pageText, 600, 80)
      for (let idx = 0; idx < pageChunks.length; idx++) {
        const content = pageChunks[idx]
        const extractedParts = extractPartsFromText(content, partRegex)
        const uniquePartNos = Array.from(new Set(extractedParts.map((p) => p.part_no)))

        pendingChunks.push({
          catalog_id: catalogId,
          page: pageNum,
          chunk_index: idx,
          content,
          part_nos: uniquePartNos,
          extracted_parts: extractedParts,
        })
      }
    }

    if (pendingChunks.length > 0) {
      const embeddings = await embedTextsOptional(pendingChunks.map((c) => c.content))
      const chunkRows = pendingChunks.map((c, idx) => ({
        catalog_id: c.catalog_id,
        page: c.page,
        chunk_index: c.chunk_index,
        content: c.content,
        part_nos: c.part_nos,
        embedding: embeddings[idx] ? JSON.stringify(embeddings[idx]) : null,
      }))

      const { data: upsertedChunks, error: upsertErr } = await supabase
        .from('chunks')
        .upsert(chunkRows, { onConflict: 'catalog_id,page,chunk_index' })
        .select('id, page, chunk_index')

      if (upsertErr) {
        throw new Error(`Chunk insert failed: ${upsertErr.message}`)
      }

      const chunkIdMap = new Map<string, string>()
      for (const row of upsertedChunks ?? []) {
        chunkIdMap.set(`${row.page}:${row.chunk_index}`, row.id)
      }

      const affectedChunkIds = Array.from(chunkIdMap.values())
      if (affectedChunkIds.length > 0) {
        await supabase.from('parts').delete().in('chunk_id', affectedChunkIds)
      }

      const partRows: Array<{
        catalog_id: string
        chunk_id: string
        page: number
        part_no: string
        part_no_norm: string
        context: string
      }> = []

      for (const chunk of pendingChunks) {
        const chunkId = chunkIdMap.get(`${chunk.page}:${chunk.chunk_index}`)
        if (!chunkId) continue
        for (const p of chunk.extracted_parts) {
          partRows.push({
            catalog_id: catalogId,
            chunk_id: chunkId,
            page: chunk.page,
            part_no: p.part_no,
            part_no_norm: p.part_no_norm,
            context: p.context,
          })
        }
      }

      if (partRows.length > 0) {
        const { error: partsErr } = await supabase.from('parts').insert(partRows)
        if (partsErr) {
          throw new Error(`Parts insert failed: ${partsErr.message}`)
        }
      }
    }

    const sortedEmptyPages = Array.from(emptyPageSet).sort((a, b) => a - b)
    const nextStatus = endPage >= numPages ? 'ready' : 'processing'

    const { error: updateErr } = await supabase
      .from('catalogs')
      .update({
        page_count: numPages,
        pages_done: endPage,
        empty_pages: sortedEmptyPages.length,
        empty_page_numbers: sortedEmptyPages,
        status: nextStatus,
        error_message: null,
      })
      .eq('id', catalogId)

    if (updateErr) {
      throw new Error(`Failed to update catalog progress: ${updateErr.message}`)
    }

    res.status(200).json({
      catalog_id: catalogId,
      page_count: numPages,
      pages_done: endPage,
      empty_pages: sortedEmptyPages.length,
      status: nextStatus,
      done: nextStatus === 'ready',
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown ingestion error'
    if (catalogId) {
      await supabase
        .from('catalogs')
        .update({ status: 'failed', error_message: message })
        .eq('id', catalogId)
    }
    res.status(500).json({ error: message })
  }
}
