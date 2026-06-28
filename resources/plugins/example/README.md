# Vellum Plugin SDK — v2

This folder is a complete reference plugin showing every contribution
type supported by the v2 plugin host.

## Layout

```
my-plugin/
  vellum-plugin.json   # manifest (required)
  commands.json        # declarative slash commands (optional)
  skills/              # *.md skill files (optional, gated by contributes.skills)
  themes/              # CSS files referenced from contributes.themes (optional)
```

## Manifest schema (vellum-plugin.json)

| field        | type     | required | notes                                            |
|--------------|----------|----------|--------------------------------------------------|
| `id`         | string   | yes      | lowercase + dashes, 2-64 chars                   |
| `name`       | string   | yes      | display name                                     |
| `version`    | semver   | yes      | informational                                    |
| `description`| string   | yes      | shown in the plugin list + slash dropdown        |
| `author`     | string   | no       |                                                  |
| `homepage`   | url      | no       |                                                  |
| `api`        | `"1"`    | yes      | host API version this plugin targets             |
| `contributes`| object   | no       | what this plugin provides — see below            |
| `permissions`| array    | no       | not yet enforced — declared for future versions  |

### contributes

```json
{
  "contributes": {
    "skills": true,
    "tools": "tools.json",
    "commands": "commands.json",
    "themes": ["themes/my-dark.css"]
  }
}
```

- `skills: true` — Vellum loads every `*.md` file under `skills/` as a skill.
- `tools: "<path>"` — path to a JSON array of declarative agent tools (v1.5;
  see `tools.json` for the schema).
- `commands: "<path>"` — path to a JSON array of declarative slash commands
  (see `commands.json` in this plugin for the schema).
- `themes: [<paths>]` — additional CSS files to inject into the renderer.

## commands.json schema

Array of objects with:

| field       | type   | required | notes                                       |
|-------------|--------|----------|---------------------------------------------|
| `id`        | string | yes      | lowercase + dashes; becomes `/<id>` slash   |
| `description`| string| yes      | one-liner shown in the dropdown             |
| `body`      | string | yes      | markdown inserted into chat input on invoke |
| `label`     | string | no       | overrides the default `/<id>` label         |

The string `$ARGS` inside `body` is replaced with whatever the user typed
after the command name. Example:

    /example-hello world!

…with a `$ARGS` placeholder will inject `world!` at the substitution
point.

## tools.json schema (v2)

Array of objects. Every tool picks **one** execution backend — either
`command` (shell template, v1.5) or `script` (worker_threads JS, v2):

| field         | type   | required | notes                                              |
|---------------|--------|----------|----------------------------------------------------|
| `id`          | string | yes      | snake_case agent-tool name                         |
| `description` | string | yes      | shown to the model in its tool list                |
| `command`     | string | XOR      | shell template; `{{varname}}` tokens substituted   |
| `script`      | string | XOR      | ES module path (relative to plugin root)           |
| `input_schema`| object | no       | JSON Schema for the tool's args (default: no args) |
| `capability`  | enum   | no       | `"read"` or `"execute"` (default `"execute"`)      |
| `timeoutMs`   | number | no       | per-call timeout (default 5 min, cap 30 min)       |

**Safety**: substituted values must match `[A-Za-z0-9._:/-]*`. Anything
else (spaces, quotes, semicolons, shell metacharacters) fails the call
with a structured tool error — declarative plugins never silently
quote/escape user input. If your tool needs arbitrary string arguments,
wait for the v2 SDK or write a Vellum tool natively.

**Permission flow**: tools run through `ctx.terminal.run`, so they
respect the workspace permission engine like any other execute-capable
tool. `capability: "read"` keeps them available in read-only modes.

### Reserved template variables (v1.6)

`{{plugin_root}}` resolves to the absolute path of the plugin's
installed directory. Reserved variables bypass the SAFE_VALUE check
(the host controls the value, not user input), so the substituted path
can contain spaces or `:` characters that user-typed input cannot.

Use this to invoke a script bundled inside your plugin:

```json
{
  "id": "example_script",
  "description": "...",
  "command": "node {{plugin_root}}/scripts/echo.mjs {{query}}",
  "input_schema": { ... }
}
```

The plugin can then ship `scripts/echo.mjs` next to its manifest and
do arbitrary work in JS while keeping the manifest declarative.

## Installing locally for development

1. Put your plugin folder anywhere on disk.
2. In Vellum, open **Settings → Plugins → Install from folder…** and
   point it at your plugin directory.
3. Edits to `commands.json` are picked up on the next `/plugins`
   invocation; edits to `vellum-plugin.json` require restarting the
   app (the host caches manifests at boot).

## Script backend (v2)

When `script` is set instead of `command`, Vellum runs the tool inside
a Node `worker_threads` Worker:

- Plugin module is imported by absolute path; must export
  `export function execute(input)` (sync or async).
- `input` is the agent's argument object — JSON-passed via
  structured clone, so anything serializable is fine (no SAFE_VALUE
  check on script inputs the way shell templates require).
- Return value: `string` or `{ content: string, isError?: boolean }`.
- Memory cap: 64 MB old generation / 16 MB young.
- Timeout (`timeoutMs`) is enforced via `worker.terminate()` — overrun
  surfaces as a structured error to the agent.
- Worker has access to Node built-ins (fs, http, child_process). True
  FS / network isolation is a v2.x ship.

Example: see `scripts/count.mjs` + its `tools.json` entry.

## Future SDK versions

v2.x will add an opt-in capability model: declare what the script
needs (`fs.read`, `net.fetch`) and the worker context is restricted
to match. v3 will expose a limited host-API channel so plugins can
call back into Vellum for things like reading workspace files
through the existing permission engine.
