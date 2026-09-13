import type { Metadata } from 'next';

import { LegalPage } from '../../components/legal/LegalPage';
import { TERMS } from '../../content/legal';

export const metadata: Metadata = {
  title: 'Terms — Vellum Code',
  description:
    'Vellum Code is MIT licensed and runs on your machine with your own provider keys. These are the terms for the website and the optional account.',
};

export const dynamic = 'force-static';

export default function TermsPage() {
  return <LegalPage doc={TERMS} />;
}
