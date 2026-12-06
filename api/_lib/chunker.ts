export function chunkPageText(
  text: string,
  targetSize = 600,
  overlap = 80,
): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim()
  if (!cleaned) return []
  if (cleaned.length <= targetSize) return [cleaned]

  const chunks: string[] = []
  let start = 0

  while (start < cleaned.length) {
    let end = Math.min(start + targetSize, cleaned.length)

    if (end < cleaned.length) {
      // Prefer breaking on newline or space near targetSize
      const newlinePos = cleaned.lastIndexOf('\n', end)
      const spacePos = cleaned.lastIndexOf(' ', end)
      if (newlinePos > start + targetSize * 0.6) {
        end = newlinePos
      } else if (spacePos > start + targetSize * 0.6) {
        end = spacePos
      }
    }

    const slice = cleaned.slice(start, end).trim()
    if (slice) {
      chunks.push(slice)
    }

    if (end >= cleaned.length) break
    const nextStart = Math.max(start + 1, end - overlap)
    start = nextStart
  }

  return chunks
}
