import type { IncomingMessage, ServerResponse } from 'node:http'
import { getSupabaseAdmin } from './_lib/supabaseAdmin.js'

interface ApiResponse extends ServerResponse {
  status: (code: number) => ApiResponse
  json: (data: unknown) => void
}

export default async function handler(req: IncomingMessage, res: ApiResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  try {
    const supabase = getSupabaseAdmin()
    const [catRes, brandRes] = await Promise.all([
      supabase
        .from('catalogs')
        .select('id, name, year, brand_id, brands(name)')
        .eq('is_active', true)
        .eq('status', 'ready')
        .order('name', { ascending: true }),
      supabase.from('brands').select('id, name').order('name', { ascending: true }),
    ])

    if (catRes.error) throw new Error(catRes.error.message)
    if (brandRes.error) throw new Error(brandRes.error.message)

    const scopes = (catRes.data ?? []).map((row) => {
      const bRel = row.brands as unknown as { name: string } | Array<{ name: string }> | null
      const brandName = Array.isArray(bRel) ? bRel[0]?.name : bRel?.name
      return {
        catalogId: row.id,
        catalogName: row.name,
        year: row.year,
        brandId: row.brand_id,
        brandName: brandName ?? 'Unknown',
      }
    })

    res.status(200).json({ scopes, brands: brandRes.data ?? [] })
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load catalog scopes',
    })
  }
}
