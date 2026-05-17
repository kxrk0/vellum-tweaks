import { CategoryPage } from './CategoryPage';

export function HardwarePage() {
  return (
    <CategoryPage
      category="hardware"
      chapter={8}
      eyebrow="Donanım"
      title="ince ayar."
      titleAccent="Donanıma"
      subtitle="GPU, CPU, RAM, çevre birimleri ve depolama — sürücü seviyesinde dokunuşlar. Her birinde net uyarı, geri alınabilir."
      subcategories={[
        { id: 'gpu', label: 'GPU' },
        { id: 'cpu', label: 'CPU' },
        { id: 'ram', label: 'RAM' },
        { id: 'audio', label: 'Ses' },
        { id: 'peripherals', label: 'Çevre' },
        { id: 'storage', label: 'Depolama' },
        { id: 'boot', label: 'Önyükleme' }
      ]}
    />
  );
}
