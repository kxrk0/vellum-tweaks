import { Nav } from '../components/nav/Nav';
import { Hero } from '../components/sections/Hero';
import { Features } from '../components/sections/Features';
import { Faq } from '../components/sections/Faq';
import { Download } from '../components/sections/Download';
import { getRelease } from '../lib/release';

export default async function Home() {
  const release = await getRelease();
  return (
    <>
      <Nav />
      <main>
        <Hero version={release.version} />
        <Features />
        <Faq />
        <Download release={release} />
      </main>
    </>
  );
}
