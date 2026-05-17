import { CategoryPage } from './CategoryPage';

export function SystemPage() {
  return (
    <CategoryPage
      category="system"
      chapter={3}
      eyebrow="Sistem"
      title="çekirdek."
      titleAccent="Daha sade bir"
      subtitle="Görsel efektler, sayfa dosyası, çekirdek park, arama indeksleme — Windows'un içindeki sürtünmeyi düşür."
      subcategories={[
        { id: 'visual', label: 'Görsel' },
        { id: 'memory', label: 'Bellek' },
        { id: 'storage', label: 'Depolama' },
        { id: 'indexing', label: 'İndeksleme' },
        { id: 'performance', label: 'Performans' }
      ]}
    />
  );
}
