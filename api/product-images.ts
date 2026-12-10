import type { IncomingMessage, ServerResponse } from 'node:http'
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

interface ImageQueryItem {
  key: string
  catalog_id: string
  page: number
  part_nos: string[]
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  try {
    const body = await readJsonBody(req)
    const items = Array.isArray(body.items) ? (body.items as ImageQueryItem[]) : []
    if (items.length === 0) {
      res.status(200).json({ images: {} })
      return
    }

    const supabase = getSupabaseAdmin()
    const catalogIds = Array.from(new Set(items.map((i) => i.catalog_id)))
    const pages = Array.from(new Set(items.map((i) => i.page)))

    const { data: products, error } = await supabase
      .from('products')
      .select('catalog_id, page, part_nos, image_path, image_kind')
      .in('catalog_id', catalogIds)
      .in('page', pages)
      .not('image_path', 'is', null)

    if (error) {
      throw new Error(error.message)
    }

    const byCatPage = new Map<
      string,
      Array<{ part_nos: string[]; image_path: string; image_kind: string }>
    >()
    for (const row of products ?? []) {
      const k = `${row.catalog_id}::${row.page}`
      const arr = byCatPage.get(k) ?? []
      arr.push({
        part_nos: Array.isArray(row.part_nos) ? row.part_nos : [],
        image_path: String(row.image_path),
        image_kind: String(row.image_kind ?? 'crop'),
      })
      byCatPage.set(k, arr)
    }

    const matchedByKey = new Map<string, { image_path: string; image_kind: string }>()
    const usedPaths = new Set<string>()

    for (const item of items) {
      const candidates = byCatPage.get(`${item.catalog_id}::${item.page}`) ?? []
      if (candidates.length === 0) continue

      const itemParts = new Set(item.part_nos.map((p) => p.toLowerCase()))
      let best = candidates.find(
        (c) =>
          c.part_nos.some((p) => itemParts.has(p.toLowerCase())) &&
          !usedPaths.has(c.image_path),
      )
      if (!best) {
        best = candidates.find((c) => !usedPaths.has(c.image_path)) ?? candidates[0]
      }
      if (best) {
        matchedByKey.set(item.key, best)
        usedPaths.add(best.image_path)
      }
    }

    const uniquePaths = Array.from(new Set(Array.from(matchedByKey.values()).map((m) => m.image_path)))
    const urlByPath = new Map<string, string>()

    if (uniquePaths.length > 0) {
      const { data: signedList, error: signErr } = await supabase.storage
        .from('product-images')
        .createSignedUrls(uniquePaths, 3600)
      if (signErr) {
        throw new Error(signErr.message)
      }
      for (const entry of signedList ?? []) {
        if (entry.path && entry.signedUrl) {
          urlByPath.set(entry.path, entry.signedUrl)
        }
      }
    }

    const images: Record<string, { url: string; image_kind: string }> = {}
    for (const [key, match] of matchedByKey.entries()) {
      const url = urlByPath.get(match.image_path)
      if (url) {
        images[key] = { url, image_kind: match.image_kind }
      }
    }

    res.status(200).json({ images })
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load product images',
    })
  }
}
