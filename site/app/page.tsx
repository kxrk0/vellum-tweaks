import { Nav } from '../components/nav/Nav';
import { Hero } from '../components/sections/Hero';
import { getRelease } from '../lib/release';

export default async function Home() {
  const release = await getRelease();
  return (
    <>
      <Nav />
      <main>
        <Hero version={release.version} />
      </main>
    </>
  );
}
