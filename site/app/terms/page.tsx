import type { Metadata } from 'next';

import { LegalPage } from '../../components/legal/LegalPage';
import { TERMS } from '../../content/legal';

export const metadata: Metadata = {
  title: 'Terms — Vellum Code',
  description:
    'The software is MIT licensed and runs on your machine; the account is optional and carries your plan. The name and the mark are not part of that licence.',
  alternates: {
    canonical: '/terms',
    languages: { en: '/terms', tr: '/tr/terms' },
  },
};

export const dynamic = 'force-static';

export default function TermsPage() {
  return <LegalPage doc={TERMS} lang="en" otherHref="/tr/terms" />;
}
