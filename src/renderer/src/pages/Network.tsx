import { CategoryPage } from './CategoryPage';

export function NetworkPage() {
  return (
    <CategoryPage
      category="network"
      chapter={1}
      eyebrow="Ağ"
      title="bağlantısı."
      titleAccent="Daha duyarlı bir"
      subtitle="Düşük gecikme, kararlı throughput. TCP yığını, DNS çözümleyici ve adaptör sürücü tarafına ince ayar."
      subcategories={[
        { id: 'tcp', label: 'TCP' },
        { id: 'nic', label: 'Adaptör' },
        { id: 'dns', label: 'DNS' },
        { id: 'ipv6', label: 'IPv6' }
      ]}
    />
  );
}
