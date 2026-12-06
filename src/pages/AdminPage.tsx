interface AdminPageProps {
  section: 'catalogs' | 'brands' | 'synonyms'
}

export function AdminPage({ section }: AdminPageProps) {
  const titles = {
    catalogs: 'Catalogs',
    brands: 'Brands',
    synonyms: 'Synonyms',
  }

  return (
    <section>
      <h1 className="text-[20px] font-semibold text-ink mb-2">{titles[section]}</h1>
      <p className="text-[13px] text-ink-2">
        Admin {titles[section].toLowerCase()} management will be implemented in the next steps.
      </p>
    </section>
  )
}
