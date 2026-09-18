import type { Metadata } from 'next';

import { LegalPage } from '../../../components/legal/LegalPage';
import { PRIVACY_TR } from '../../../content/legal-tr';

export const metadata: Metadata = {
  title: 'Gizlilik — Vellum Code',
  description:
    'Kodun, anahtarların ve sohbetlerin kendi bilgisayarında kalır. Bu sayfa, web sitesinin ve isteğe bağlı hesabın neleri sakladığını ve neleri saklamadığını anlatır.',
  alternates: {
    canonical: '/tr/privacy',
    languages: { en: '/privacy', tr: '/tr/privacy' },
  },
};

export const dynamic = 'force-static';

export default function GizlilikSayfasi() {
  return <LegalPage doc={PRIVACY_TR} lang="tr" otherHref="/privacy" />;
}
