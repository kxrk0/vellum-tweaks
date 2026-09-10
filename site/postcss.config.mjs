/**
 * Deliberately empty, and it has to exist.
 *
 * The repository root carries a postcss.config.mjs for the Electron app's
 * Tailwind. PostCSS config resolution walks UP the directory tree, so without
 * a file here the site inherits that one, tries to load Tailwind out of a
 * node_modules that has never contained it, and fails with "An unknown PostCSS
 * plugin was provided ([object Object])" — an error that points at neither
 * Tailwind nor the parent directory.
 *
 * The site needs no PostCSS plugins of its own: @stylexswc/nextjs-plugin does
 * the whole transform in Rust, and Next handles nesting and autoprefixing.
 */
const config = { plugins: {} };

export default config;
