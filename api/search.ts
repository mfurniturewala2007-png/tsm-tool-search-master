import type { IncomingMessage, ServerResponse } from 'node:http'
import { embedTextsOptional } from './_lib/embeddings.js'
import { normalizePartNo } from './_lib/partExtractor.js'
import {
  detectBrandInQuery,
  expandWithSynonyms,
  extractSpecTerms,
  isPartNumberQuery,
  normalizeNameQuery,
  type BrandRecord,
  type SynonymRecord,
} from './_lib/queryParser.js'
import { getSupabaseAdmin } from './_lib/supabaseAdmin.js'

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

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  try {
    const body = await readJsonBody(req)
    const rawQuery = typeof body.query === 'string' ? body.query.trim() : ''
    const scope = typeof body.scope === 'string' ? body.scope : 'all'
    const mode = typeof body.mode === 'string' ? body.mode : 'auto'
    const excludedTerms = Array.isArray(body.excluded_terms)
      ? body.excluded_terms.filter((x): x is string => typeof x === 'string')
      : []
    const limit = typeof body.limit === 'number' ? Math.min(50, Math.max(1, body.limit)) : 20
    const offset = typeof body.offset === 'number' ? Math.max(0, body.offset) : 0

    if (!rawQuery) {
      res.status(200).json({
        mode_ran: 'name',
        exact_hits: [],
        similar_hits: [],
        results: [],
        expanded_terms: [],
        has_more: false,
      })
      return
    }

    const supabase = getSupabaseAdmin()

    let scopeCatalogId: string | null = null
    let scopeBrandId: string | null = null
    if (scope.startsWith('catalog:')) {
      scopeCatalogId = scope.slice('catalog:'.length)
    } else if (scope.startsWith('brand:')) {
      scopeBrandId = scope.slice('brand:'.length)
    }

    const { data: brandsData } = await supabase
      .from('brands')
      .select('id, name, part_regex')

    const brands = (brandsData ?? []) as BrandRecord[]
    const brandRegexes = scopeBrandId
      ? brands.filter((b) => b.id === scopeBrandId).map((b) => b.part_regex)
      : brands.map((b) => b.part_regex)

    const runPartMode =
      mode === 'part' || (mode === 'auto' && isPartNumberQuery(rawQuery, brandRegexes))

    const signedUrlCache = new Map<string, string>()
    async function getSignedPdfUrl(filePath: string): Promise<string> {
      const cached = signedUrlCache.get(filePath)
      if (cached) return cached
      const { data } = await supabase.storage
        .from('catalogs')
        .createSignedUrl(filePath, 3600)
      const url = data?.signedUrl ?? ''
      signedUrlCache.set(filePath, url)
      return url
    }

    if (runPartMode) {
      const partNorm = normalizePartNo(rawQuery)
      const { data: exactRows, error: exactErr } = await supabase.rpc('search_parts_exact', {
        p_part_norm: partNorm,
        p_catalog_id: scopeCatalogId,
        p_brand_id: scopeBrandId,
      })

      if (exactErr) {
        throw new Error(exactErr.message)
      }

      const exactHits = await Promise.all(
        (exactRows ?? []).map(async (row: Record<string, unknown>) => ({
          ...row,
          file_url: await getSignedPdfUrl(String(row.file_path ?? '')),
        })),
      )

      let similarHits: Array<Record<string, unknown>> = []
      if (exactHits.length === 0) {
        const { data: simRows, error: simErr } = await supabase.rpc('search_parts_similar', {
          p_part_norm: partNorm,
          p_catalog_id: scopeCatalogId,
          p_brand_id: scopeBrandId,
          p_limit: 10,
        })
        if (simErr) {
          throw new Error(simErr.message)
        }
        similarHits = await Promise.all(
          (simRows ?? []).map(async (row: Record<string, unknown>) => ({
            ...row,
            file_url: await getSignedPdfUrl(String(row.file_path ?? '')),
          })),
        )
      }

      res.status(200).json({
        mode_ran: 'part',
        part_norm: partNorm,
        exact_hits: exactHits,
        similar_hits: similarHits,
        results: [],
        expanded_terms: [],
        has_more: false,
      })
      return
    }

    // Name search mode (Section 5 + Step 7)
    const normalized = normalizeNameQuery(rawQuery)
    const specTerms = extractSpecTerms(rawQuery)

    let activeBrandId = scopeBrandId
    let queryForSearch = normalized
    let detectedBrandName: string | null = null

    if (!scopeCatalogId && !scopeBrandId) {
      const { brand, remainingQuery } = detectBrandInQuery(normalized, brands)
      if (brand) {
        activeBrandId = brand.id
        detectedBrandName = brand.name
        if (remainingQuery) {
          queryForSearch = remainingQuery
        }
      }
    }

    const { data: synRows } = await supabase.from('synonyms').select('canonical, aliases')
    const synonyms = (synRows ?? []) as SynonymRecord[]

    const expanded = expandWithSynonyms(queryForSearch, synonyms, excludedTerms)
    const [queryEmbedding] = await embedTextsOptional([expanded.embeddingText || rawQuery])

    const { data: hits, error: searchErr } = await supabase.rpc('search_chunks_hybrid', {
      p_fts_query: expanded.ftsQuery,
      p_trgm_query: expanded.trgmQuery,
      p_embedding: queryEmbedding ? JSON.stringify(queryEmbedding) : null,
      p_spec_terms: specTerms,
      p_catalog_id: scopeCatalogId,
      p_brand_id: activeBrandId,
      p_limit: limit + 1,
      p_offset: offset,
    })

    if (searchErr) {
      throw new Error(searchErr.message)
    }

    const rows = (hits ?? []) as Array<Record<string, unknown>>
    const hasMore = rows.length > limit
    const pageRows = hasMore ? rows.slice(0, limit) : rows

    const results = await Promise.all(
      pageRows.map(async (row) => {
        const contentLower = String(row.content ?? '').toLowerCase()
        const matchedExp = expanded.expansionMap.find((m) =>
          contentLower.includes(m.expanded.toLowerCase()),
        )
        return {
          chunk_id: row.chunk_id,
          catalog_id: row.catalog_id,
          catalog_name: row.catalog_name,
          catalog_year: row.catalog_year,
          brand_id: row.brand_id,
          brand_name: row.brand_name,
          page: row.page,
          part_nos: row.part_nos ?? [],
          snippet: row.snippet || String(row.content ?? '').slice(0, 220),
          matched_via: matchedExp
            ? { source: matchedExp.source, expanded: matchedExp.expanded }
            : null,
          file_url: await getSignedPdfUrl(String(row.file_path ?? '')),
        }
      }),
    )

    res.status(200).json({
      mode_ran: 'name',
      detected_brand: detectedBrandName,
      expanded_terms: expanded.expandedTerms,
      exact_hits: [],
      similar_hits: [],
      results,
      has_more: hasMore,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Search failed'
    res.status(500).json({ error: message })
  }
}
