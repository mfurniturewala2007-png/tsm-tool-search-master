export interface ExtractedPart {
  part_no: string
  part_no_norm: string
  context: string
}

export function normalizePartNo(raw: string): string {
  return raw.toUpperCase().replace(/[\s\-._]+/g, '')
}

// Default: 4-20 chars, at least one digit, letters/digits with optional - . /
const DEFAULT_PART_REGEX = /\b[A-Za-z0-9][A-Za-z0-9\-./]{2,18}[A-Za-z0-9]\b/g

function isLikelyNonPart(token: string): boolean {
  // Must contain at least one digit
  if (!/\d/.test(token)) return true
  // Pure digits (page numbers, plain counts, years like 2024)
  if (/^\d+$/.test(token)) return true
  // Sizes like 19mm, 12.5mm, 3/8", 1/2, 10cm, 5kg, 12v, 50hz
  if (/^\d+(?:\.\d+)?(?:mm|cm|m|in|ft|kg|g|lb|oz|v|w|hz|rpm|psi|bar|nm|ml|l)$/i.test(token)) {
    return true
  }
  // Fractions like 1/2, 3/8, 15/16
  if (/^\d{1,2}\/\d{1,2}$/.test(token)) return true
  // Decimal prices or measurements like 12.50, 145.00
  if (/^\d+\.\d{1,3}$/.test(token)) return true
  // Date-like patterns 2024-01 or 01/02/2024
  if (/^\d{2,4}[-/]\d{1,2}(?:[-/]\d{2,4})?$/.test(token)) return true
  return false
}

export function extractPartsFromText(
  text: string,
  customRegex?: string | null,
): ExtractedPart[] {
  const lines = text.split(/\r?\n/)
  const results: ExtractedPart[] = []
  const seenInChunk = new Set<string>()

  let pattern: RegExp
  if (customRegex && customRegex.trim()) {
    pattern = new RegExp(customRegex.trim(), 'g')
  } else {
    pattern = new RegExp(DEFAULT_PART_REGEX.source, 'g')
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    pattern.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = pattern.exec(line)) !== null) {
      const raw = match[0].trim()
      if (!raw) continue
      if (!customRegex && isLikelyNonPart(raw)) continue

      const norm = normalizePartNo(raw)
      if (norm.length < 3 || !/\d/.test(norm)) continue

      // 1-2 lines around the match for context
      const startLine = Math.max(0, i - 1)
      const endLine = Math.min(lines.length - 1, i + 1)
      const context = lines
        .slice(startLine, endLine + 1)
        .map((l) => l.trim())
        .filter(Boolean)
        .join(' | ')
        .slice(0, 300)

      const dedupeKey = `${norm}::${i}`
      if (seenInChunk.has(dedupeKey)) continue
      seenInChunk.add(dedupeKey)

      results.push({
        part_no: raw,
        part_no_norm: norm,
        context,
      })
    }
  }

  return results
}
