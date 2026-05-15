# Vellum Plugin SDK — v1

This folder is a complete reference plugin showing every contribution
type supported by the v1 plugin host.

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
- `tools: "<path>"` — _reserved for v2; ignored in v1_.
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

## Installing locally for development

1. Put your plugin folder anywhere on disk.
2. In Vellum, open **Settings → Plugins → Install from folder…** and
   point it at your plugin directory.
3. Edits to `commands.json` are picked up on the next `/plugins`
   invocation; edits to `vellum-plugin.json` require restarting the
   app (the host caches manifests at boot).

## Future SDK versions

v2 will add `script: "main.mjs"` for sandboxed JS execution and the
`tools: "tools.json"` contribution surface for declaring agent tools.
v1 is intentionally declarative-only — no JS execution, no remote
fetch — to keep the trust boundary tight.
