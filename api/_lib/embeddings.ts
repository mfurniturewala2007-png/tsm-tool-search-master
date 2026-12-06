const GEMINI_MODEL = 'models/gemini-embedding-001'

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return []

  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    throw new Error('Missing GEMINI_API_KEY')
  }

  const allEmbeddings: number[][] = []
  const batchSize = 50

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize)
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${GEMINI_MODEL}:batchEmbedContents?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: batch.map((text) => ({
            model: GEMINI_MODEL,
            content: { parts: [{ text }] },
            outputDimensionality: 768,
          })),
        }),
      },
    )

    if (!response.ok) {
      const body = await response.text()
      throw new Error(`Gemini embedding failed (${response.status}): ${body.slice(0, 300)}`)
    }

    const json = (await response.json()) as {
      embeddings?: Array<{ values: number[] }>
    }

    if (!json.embeddings || json.embeddings.length !== batch.length) {
      throw new Error('Gemini embedding response count mismatch')
    }

    for (const item of json.embeddings) {
      allEmbeddings.push(item.values)
    }
  }

  return allEmbeddings
}
