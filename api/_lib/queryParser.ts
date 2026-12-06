import { normalizePartNo } from './partExtractor.js'

export interface BrandRecord {
  id: string
  name: string
  part_regex: string | null
}

export interface SynonymRecord {
  canonical: string
  aliases: string[]
}

export function isPartNumberQuery(
  rawQuery: string,
  brandRegexes: Array<string | null>,
): boolean {
  const trimmed = rawQuery.trim()
  if (trimmed.length < 3 || !/\d/.test(trimmed)) return false

  for (const rx of brandRegexes) {
    if (!rx || !rx.trim()) continue
    try {
      const re = new RegExp(`^(?:${rx.trim()})$`, 'i')
      if (re.test(trimmed)) return true
    } catch {
      // Ignore invalid regex
    }
  }

  // Reject obvious size/measurement expressions like "19mm", "1/2", "3/8\""
  if (/^\d+(?:\.\d+)?\s*(?:mm|cm|m|in|inch|ft|pc|pcs|piece)$/i.test(trimmed)) {
    return false
  }
  if (/^\d{1,2}\/\d{1,2}"?$/.test(trimmed)) {
    return false
  }

  // Single token with no spaces, contains letter + digit (or dash/dot + digit)
  if (!/\s/.test(trimmed)) {
    return /^[A-Za-z0-9\-._/]+$/.test(trimmed) && /[A-Za-z]/.test(trimmed) && /\d/.test(trimmed)
  }

  // Spaces or dashes only between letter-digit groups (e.g. "frx 1200", "SOEXM 710")
  if (/^[A-Za-z]{1,10}[\s-]+\d{2,10}(?:[\s-]+[A-Za-z0-9]{1,8})?$/.test(trimmed)) {
    return true
  }

  return false
}

function singularizeWord(word: string): string {
  if (word.length <= 3) return word
  if (word.endsWith('ies') && word.length > 4) return word.slice(0, -3) + 'y'
  if (word.endsWith('ches') || word.endsWith('shes') || word.endsWith('xes')) {
    return word.slice(0, -2)
  }
  if (word.endsWith('s') && !word.endsWith('ss') && word !== 'pliers' && word !== 'plas') {
    return word.slice(0, -1)
  }
  return word
}

export function normalizeNameQuery(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^\w\s/."'-]+/g, ' ')
    .replace(/\s+/g, ' ')
}

export function extractSpecTerms(raw: string): string[] {
  const specs = new Set<string>()
  const lower = raw.toLowerCase()

  // Metric/imperial sizes: "19mm", "19 mm", "1/2\"", "1/2", "3/8"
  const sizeMatches = lower.matchAll(/(\d+(?:\.\d+)?)\s*(mm|cm|in|inch)\b/g)
  for (const m of sizeMatches) {
    specs.add(`${m[1]}${m[2]}`)
    specs.add(`${m[1]} ${m[2]}`)
  }

  const fracMatches = lower.matchAll(/\b(\d{1,2}\/\d{1,2})"?\b/g)
  for (const m of fracMatches) {
    specs.add(m[1])
    specs.add(`${m[1]}"`)
  }

  // Piece counts: "12pc", "12 pcs", "12 piece"
  const pcMatches = lower.matchAll(/(\d+)\s*(pc|pcs|piece|pieces)\b/g)
  for (const m of pcMatches) {
    specs.add(`${m[1]}pc`)
    specs.add(`${m[1]} pcs`)
    specs.add(`${m[1]} piece`)
  }

  return Array.from(specs)
}

export function detectBrandInQuery(
  normalizedQuery: string,
  brands: BrandRecord[],
): { brand: BrandRecord | null; remainingQuery: string } {
  const compactQuery = normalizedQuery.replace(/[\s\-_.]+/g, '')
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean)

  for (const brand of brands) {
    const brandLower = brand.name.toLowerCase()
    const brandCompact = brandLower.replace(/[\s\-_.]+/g, '')

    if (normalizedQuery.includes(brandLower)) {
      const remaining = normalizedQuery.replace(brandLower, ' ').replace(/\s+/g, ' ').trim()
      return { brand, remainingQuery: remaining }
    }

    // Match compact form on individual tokens (e.g. "snapon" -> "Snap-on")
    const idx = tokens.findIndex((t) => t.replace(/[\s\-_.]+/g, '') === brandCompact)
    if (idx !== -1 && compactQuery.includes(brandCompact)) {
      const remainingTokens = tokens.filter((_, i) => i !== idx)
      return { brand, remainingQuery: remainingTokens.join(' ').trim() }
    }
  }

  return { brand: null, remainingQuery: normalizedQuery }
}

export interface ExpandedQueryResult {
  originalTerms: string[]
  expandedTerms: string[]
  expansionMap: Array<{ source: string; expanded: string }>
  ftsQuery: string
  embeddingText: string
  trgmQuery: string
}

export function expandWithSynonyms(
  query: string,
  synonyms: SynonymRecord[],
  excludedTerms: string[],
): ExpandedQueryResult {
  const excludedSet = new Set(excludedTerms.map((t) => t.toLowerCase().trim()))
  const words = query.split(/\s+/).filter(Boolean).map(singularizeWord)
  const queryLower = query.toLowerCase()

  const expandedSet = new Set<string>()
  const expansionMap: Array<{ source: string; expanded: string }> = []

  for (const syn of synonyms) {
    const group = [syn.canonical, ...syn.aliases].map((s) => s.toLowerCase().trim()).filter(Boolean)
    const matchedSource = group.find(
      (term) => queryLower.includes(term) || words.includes(singularizeWord(term)),
    )

    if (matchedSource) {
      for (const candidate of group) {
        if (candidate === matchedSource) continue
        if (queryLower.includes(candidate)) continue
        if (excludedSet.has(candidate)) continue
        if (!expandedSet.has(candidate)) {
          expandedSet.add(candidate)
          expansionMap.push({ source: matchedSource, expanded: candidate })
        }
      }
    }
  }

  const expandedTerms = Array.from(expandedSet)
  const allPhrases = [query.trim(), ...expandedTerms].filter(Boolean)
  // Build websearch_to_tsquery OR expression
  const ftsQuery = allPhrases
    .map((p) => (p.includes(' ') ? `"${p}"` : p))
    .join(' OR ')

  const embeddingText = allPhrases.join(', ')
  const trgmQuery = normalizePartNo(query)

  return {
    originalTerms: words,
    expandedTerms,
    expansionMap,
    ftsQuery,
    embeddingText,
    trgmQuery,
  }
}
