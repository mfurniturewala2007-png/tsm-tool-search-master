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

function extractSizeSpec(text: string): string {
  const specs: string[] = []
  const patterns = [
    /\b\d+(?:\.\d+)?(?:\s*[-–x×]\s*\d+(?:\.\d+)?)?\s*(?:mm|cm|in|inch|nm|ft-lb|psi|bar|kg|g)\b/gi,
    /\b\d{1,2}\/\d{1,2}"(?:\s*(?:dr\.?|drive|sq\.?))?/gi,
    /\b\d+\s*(?:pc|pcs|piece)s?\b/gi,
  ]
  for (const re of patterns) {
    const matches = text.match(re)
    if (matches) {
      for (const m of matches) {
        const clean = m.trim()
        if (!specs.some((s) => s.toLowerCase() === clean.toLowerCase())) {
          specs.push(clean)
        }
        if (specs.length >= 2) break
      }
    }
    if (specs.length >= 2) break
  }
  return specs.join(', ')
}

function buildCompactTitle(
  content: string,
  partNos: string[],
  searchTerms: string[],
): { shortTitle: string; size: string } {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 3)

  const termsLower = searchTerms.map((t) => t.toLowerCase()).filter(Boolean)

  let bestLine = lines[0] ?? content.slice(0, 90)
  let bestScore = -1

  for (const line of lines) {
    const lower = line.toLowerCase()
    let score = 0
    for (const t of termsLower) {
      if (lower.includes(t)) score += 3
    }
    for (const p of partNos) {
      if (line.includes(p)) score += 2
    }
    if (/\d+\s*(?:mm|nm|pc|pcs|")/i.test(line)) score += 2
    // Penalize Table-of-Contents-like lines with lots of standalone page numbers
    const standaloneNums = (line.match(/\b\d{1,3}\b/g) ?? []).length
    if (standaloneNums >= 4) score -= 3

    if (score > bestScore) {
      bestScore = score
      bestLine = line
    }
  }

  let cleaned = bestLine
  for (const p of partNos) {
    cleaned = cleaned.replace(p, ' ')
  }
  cleaned = cleaned.replace(/\s+/g, ' ').trim()
  if (!cleaned) cleaned = bestLine

  const shortTitle = cleaned.length > 85 ? `${cleaned.slice(0, 82).trim()}...` : cleaned
  const size = extractSizeSpec(bestLine) || extractSizeSpec(content)

  return { shortTitle, size }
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
      const [{ data: exactRows, error: exactErr }, { data: priceRows }] = await Promise.all([
        supabase.rpc('search_parts_exact', {
          p_part_norm: partNorm,
          p_catalog_id: scopeCatalogId,
          p_brand_id: scopeBrandId,
        }),
        supabase
          .from('prices')
          .select('part_no, part_no_norm, brand_id, mrp, discount_pct, dealer_price, currency, description, source_file, brands(name)')
          .eq('part_no_norm', partNorm),
      ])

      if (exactErr) {
        throw new Error(exactErr.message)
      }

      const priceByBrand = new Map<string, Record<string, unknown>>()
      const filteredPriceRows = (priceRows ?? []).filter(
        (pr) => !scopeBrandId || pr.brand_id === scopeBrandId,
      )
      for (const pr of filteredPriceRows) {
        priceByBrand.set(String(pr.brand_id), pr as Record<string, unknown>)
      }

      const exactHits = await Promise.all(
        (exactRows ?? []).map(async (row: Record<string, unknown>) => {
          const pr = priceByBrand.get(String(row.brand_id ?? ''))
          return {
            ...row,
            price: pr
              ? {
                  mrp: pr.mrp,
                  discount_pct: pr.discount_pct,
                  dealer_price: pr.dealer_price,
                  currency: pr.currency,
                  source_file: pr.source_file,
                }
              : null,
            file_url: await getSignedPdfUrl(String(row.file_path ?? '')),
          }
        }),
      )

      const priceHits = filteredPriceRows.map((pr) => {
        const bRel = pr.brands as unknown as { name: string } | Array<{ name: string }> | null
        const brandName = Array.isArray(bRel) ? bRel[0]?.name : bRel?.name
        return {
          part_no: pr.part_no,
          part_no_norm: pr.part_no_norm,
          brand_id: pr.brand_id,
          brand_name: brandName ?? 'Unknown',
          description: pr.description,
          mrp: pr.mrp,
          discount_pct: pr.discount_pct,
          dealer_price: pr.dealer_price,
          currency: pr.currency,
          source_file: pr.source_file,
        }
      })

      let priceSimilarHits: Array<Record<string, unknown>> = []
      if (priceHits.length === 0 && partNorm.length >= 2) {
        let prefixQuery = supabase
          .from('prices')
          .select('part_no, part_no_norm, brand_id, mrp, discount_pct, dealer_price, currency, description, source_file, brands(name)')
          .ilike('part_no_norm', `${partNorm}%`)
          .order('part_no_norm', { ascending: true })
          .limit(20)
        if (scopeBrandId) {
          prefixQuery = prefixQuery.eq('brand_id', scopeBrandId)
        }
        const { data: prefixRows } = await prefixQuery
        priceSimilarHits = (prefixRows ?? []).map((pr) => {
          const bRel = pr.brands as unknown as { name: string } | Array<{ name: string }> | null
          const brandName = Array.isArray(bRel) ? bRel[0]?.name : bRel?.name
          return {
            part_no: pr.part_no,
            part_no_norm: pr.part_no_norm,
            brand_id: pr.brand_id,
            brand_name: brandName ?? 'Unknown',
            description: pr.description,
            mrp: pr.mrp,
            discount_pct: pr.discount_pct,
            dealer_price: pr.dealer_price,
            currency: pr.currency,
            source_file: pr.source_file,
          }
        })
      }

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
        price_hits: priceHits,
        price_similar_hits: priceSimilarHits,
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

    // Batch-lookup exact prices for all part numbers in pageRows
    const allPartNorms = Array.from(
      new Set(
        pageRows.flatMap((r) =>
          (Array.isArray(r.part_nos) ? (r.part_nos as string[]) : []).map((p) =>
            normalizePartNo(p),
          ),
        ),
      ),
    ).filter(Boolean)

    const priceLookup = new Map<string, Record<string, unknown>>()
    if (allPartNorms.length > 0) {
      const { data: pRows } = await supabase
        .from('prices')
        .select('brand_id, part_no_norm, mrp, discount_pct, dealer_price, currency, source_file')
        .in('part_no_norm', allPartNorms)

      for (const pr of pRows ?? []) {
        priceLookup.set(`${pr.brand_id}::${pr.part_no_norm}`, pr as Record<string, unknown>)
      }
    }

    const results = await Promise.all(
      pageRows.map(async (row) => {
        const rawContent = String(row.content ?? '')
        const contentLower = rawContent.toLowerCase()
        const partNos = Array.isArray(row.part_nos) ? (row.part_nos as string[]) : []
        const matchedExp = expanded.expansionMap.find((m) =>
          contentLower.includes(m.expanded.toLowerCase()),
        )
        const { shortTitle, size } = buildCompactTitle(rawContent, partNos, [
          ...expanded.originalTerms,
          ...expanded.expandedTerms,
        ])
        const pricesByPart: Record<string, unknown> = {}
        for (const p of partNos) {
          const pr = priceLookup.get(`${row.brand_id}::${normalizePartNo(p)}`)
          if (pr) {
            pricesByPart[p] = {
              mrp: pr.mrp,
              discount_pct: pr.discount_pct,
              dealer_price: pr.dealer_price,
              currency: pr.currency,
              source_file: pr.source_file,
            }
          }
        }

        return {
          chunk_id: row.chunk_id,
          catalog_id: row.catalog_id,
          catalog_name: row.catalog_name,
          catalog_year: row.catalog_year,
          brand_id: row.brand_id,
          brand_name: row.brand_name,
          page: row.page,
          part_nos: partNos,
          prices_by_part: pricesByPart,
          short_title: shortTitle,
          size,
          snippet: row.snippet || rawContent.slice(0, 260),
          matched_via: matchedExp
            ? { source: matchedExp.source, expanded: matchedExp.expanded }
            : null,
          file_url: await getSignedPdfUrl(String(row.file_path ?? '')),
        }
      }),
    )

    // Prioritize actual tool entries that have part numbers over prose/TOC chunks
    results.sort((a, b) => {
      const aHasPart = a.part_nos.length > 0 ? 1 : 0
      const bHasPart = b.part_nos.length > 0 ? 1 : 0
      return bHasPart - aHasPart
    })

    // Also search uploaded price lists by part_no_norm prefix or description
    let namePriceHits: Array<Record<string, unknown>> = []
    if (offset === 0 && !scopeCatalogId) {
      const cleanTerm = queryForSearch.trim()
      const partPrefix = normalizePartNo(rawQuery)
      let pQuery = supabase
        .from('prices')
        .select('part_no, part_no_norm, brand_id, mrp, discount_pct, dealer_price, currency, description, source_file, brands(name)')
        .limit(20)
      if (activeBrandId) {
        pQuery = pQuery.eq('brand_id', activeBrandId)
      }
      if (partPrefix.length >= 2 && cleanTerm.length >= 2) {
        pQuery = pQuery.or(`part_no_norm.ilike.${partPrefix}%,description.ilike.%${cleanTerm}%`)
      } else if (partPrefix.length >= 2) {
        pQuery = pQuery.ilike('part_no_norm', `${partPrefix}%`)
      } else if (cleanTerm.length >= 2) {
        pQuery = pQuery.ilike('description', `%${cleanTerm}%`)
      }
      const { data: npRows } = await pQuery
      namePriceHits = (npRows ?? []).map((pr) => {
        const bRel = pr.brands as unknown as { name: string } | Array<{ name: string }> | null
        const brandName = Array.isArray(bRel) ? bRel[0]?.name : bRel?.name
        return {
          part_no: pr.part_no,
          part_no_norm: pr.part_no_norm,
          brand_id: pr.brand_id,
          brand_name: brandName ?? 'Unknown',
          description: pr.description,
          mrp: pr.mrp,
          discount_pct: pr.discount_pct,
          dealer_price: pr.dealer_price,
          currency: pr.currency,
          source_file: pr.source_file,
        }
      })
    }

    res.status(200).json({
      mode_ran: 'name',
      detected_brand: detectedBrandName,
      expanded_terms: expanded.expandedTerms,
      exact_hits: [],
      price_hits: namePriceHits,
      similar_hits: [],
      results,
      has_more: hasMore,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Search failed'
    res.status(500).json({ error: message })
  }
}
