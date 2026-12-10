export interface Brand {
  id: string
  name: string
  part_regex: string | null
  created_at: string
  catalog_count?: number
}

export type CatalogStatus = 'queued' | 'processing' | 'ready' | 'failed'

export interface Catalog {
  id: string
  brand_id: string
  name: string
  year: number | null
  file_path: string
  page_count: number
  pages_done: number
  empty_pages: number
  empty_page_numbers: number[]
  status: CatalogStatus
  error_message: string | null
  is_active: boolean
  created_at: string
  brand_name?: string
}

export interface SynonymRow {
  id: string
  canonical: string
  aliases: string[]
}
