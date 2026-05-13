// We explicitly pass the tailwind config path so Tailwind picks up our
// token theme even when PostCSS is invoked from a different cwd (vite
// runs with `webview-ui/` as root, but Tailwind's autodetection has
// missed our config in that mode — explicit > implicit here).
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));

export default {
  plugins: [
    tailwindcss({ config: path.join(here, 'tailwind.config.mjs') }),
    autoprefixer()
  ]
};
