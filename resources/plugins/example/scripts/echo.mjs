#!/usr/bin/env node
// Vellum example plugin — echo.mjs
//
// Invoked by the `example_script` tool defined in tools.json:
//   command: "node {{plugin_root}}/scripts/echo.mjs {{query}}"
//
// Receives one CLI arg (the query string), prints a structured response
// to stdout, and exits 0. The plugin tool builder captures stdout +
// status code and surfaces the result to the agent verbatim.
//
// This is the canonical pattern for any plugin tool that needs more
// than a one-liner shell template — write a script, ship it inside
// the plugin folder, invoke it via {{plugin_root}}.

const arg = process.argv[2] ?? '(no arg)';
console.log(JSON.stringify({
  pluginId: 'vellum-example',
  tool: 'example_script',
  received: arg,
  node: process.version,
  cwd: process.cwd(),
  ts: new Date().toISOString(),
}, null, 2));
