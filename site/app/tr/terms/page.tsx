import type { Metadata } from 'next';

import { LegalPage } from '../../../components/legal/LegalPage';
import { TERMS_TR } from '../../../content/legal-tr';

export const metadata: Metadata = {
  title: 'Şartlar — Vellum Code',
  description:
    'Yazılım MIT lisanslıdır ve senin makinende çalışır; hesap isteğe bağlıdır ve planını taşır. İsim ve marka bu lisansa dâhil değildir.',
  alternates: {
    canonical: '/tr/terms',
    languages: { en: '/terms', tr: '/tr/terms' },
  },
};

export const dynamic = 'force-static';

export default function SartlarSayfasi() {
  return <LegalPage doc={TERMS_TR} lang="tr" otherHref="/terms" />;
}
