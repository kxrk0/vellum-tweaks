import type { Metadata } from 'next';

import { LegalPage } from '../../components/legal/LegalPage';
import { PRIVACY } from '../../content/legal';

export const metadata: Metadata = {
  title: 'Privacy — Vellum Code',
  description:
    'Your code, your keys and your chats stay on your computer. This is what the website and the optional account store, and what they do not.',
  // Two languages of one document, so a search engine serves the right one
  // rather than treating the other as a duplicate.
  alternates: {
    canonical: '/privacy',
    languages: { en: '/privacy', tr: '/tr/privacy' },
  },
};

export const dynamic = 'force-static';

export default function PrivacyPage() {
  return <LegalPage doc={PRIVACY} lang="en" otherHref="/tr/privacy" />;
}
