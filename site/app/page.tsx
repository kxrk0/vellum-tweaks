import { Nav } from '../components/nav/Nav';
import { Footer } from '../components/Footer';
import { Hero } from '../components/sections/Hero';
import { Tour } from '../components/tour/Tour';
import { Proof } from '../components/sections/Proof';
import { LatestChanges } from '../components/sections/LatestChanges';
import { Pricing } from '../components/sections/Pricing';
import { Faq } from '../components/sections/Faq';
import { Download } from '../components/sections/Download';
import { getRelease } from '../lib/release';
import { getReleases } from '../lib/changelog';
import { SmoothScroll } from '../components/motion/SmoothScroll';
import { Loop } from '../components/sections/Loop';
import { NightField } from '../components/sky/NightField';
import page from '../styles/components/page.module.scss';

// Four rows say the product is alive; the history lives at /changelog rather
// than turning the landing page into one.
const ON_HOME = 4;

export default async function Home() {
  const release = await getRelease();
  const releases = getReleases();

  return (
    <div className={page.page}>
      <NightField />
      <Nav />
      <main>
        <Hero version={release.version} />
        <Loop />
        <Tour />
        <Proof />
        <LatestChanges releases={releases.slice(0, ON_HOME)} />
        <Pricing />
        <Faq />
        <Download release={release} />
      </main>
      <Footer />
      <SmoothScroll />
    </div>
  );
}
