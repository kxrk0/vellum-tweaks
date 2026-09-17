import { Nav } from '../components/nav/Nav';
import { Footer } from '../components/Footer';
import { Hero } from '../components/sections/Hero';
import { AgentsWindow } from '../components/sections/AgentsWindow';
import { Features } from '../components/sections/Features';
import { Marginalia } from '../components/sections/Marginalia';
import { LatestChanges } from '../components/sections/LatestChanges';
import { Pricing } from '../components/sections/Pricing';
import { Faq } from '../components/sections/Faq';
import { Download } from '../components/sections/Download';
import { getRelease } from '../lib/release';
import { getReleases } from '../lib/changelog';

// Four rows say the product is alive; the history lives at /changelog rather
// than turning the landing page into one.
const ON_HOME = 4;

export default async function Home() {
  const release = await getRelease();
  const releases = getReleases();

  return (
    <>
      <Nav />
      <main>
        <Hero version={release.version} />
        <AgentsWindow />
        <Marginalia />
        <Features />
        <LatestChanges releases={releases.slice(0, ON_HOME)} />
        <Pricing />
        <Faq />
        <Download release={release} />
      </main>
      <Footer />
    </>
  );
}
