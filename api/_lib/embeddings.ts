const GEMINI_MODEL = 'models/gemini-embedding-001'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchBatchWithRetry(
  apiKey: string,
  batch: string[],
): Promise<Array<number[] | null>> {
  const url = `https://generativelanguage.googleapis.com/v1beta/${GEMINI_MODEL}:batchEmbedContents?key=${encodeURIComponent(apiKey)}`
  const payload = JSON.stringify({
    requests: batch.map((text) => ({
      model: GEMINI_MODEL,
      content: { parts: [{ text }] },
      outputDimensionality: 768,
    })),
  })

  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    })

    if (response.status === 429) {
      if (attempt === 0) {
        await sleep(1500)
        continue
      }
      // Quota exhausted: allow FTS + part-number indexing/search to proceed without vectors
      return batch.map(() => null)
    }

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

    return json.embeddings.map((item) => item.values)
  }

  return batch.map(() => null)
}

export async function embedTextsOptional(texts: string[]): Promise<Array<number[] | null>> {
  if (texts.length === 0) return []

  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    throw new Error('Missing GEMINI_API_KEY')
  }

  const allEmbeddings: Array<number[] | null> = []
  const batchSize = 25

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize)
    const result = await fetchBatchWithRetry(apiKey, batch)
    allEmbeddings.push(...result)
  }

  return allEmbeddings
}
