# statusliney on omp 19: design

## Why

omp 19 replaced the component-based `@oh-my-pi/pi-tui` with a reactive node tree. omp now refuses to load any extension that imports a removed `pi-tui` subpath. statusliney imports several of them:

- `pi-tui/status-line`, `pi-tui/theme`, `pi-tui/chrome/*`, `pi-tui/components/*`
- `Component`/`TUI`
- `SelectList`/`SettingsList`/`Input`
- `truncateToWidth`

On omp 19.4.0 it fails at load with `config.ts imports "@oh-my-pi/pi-tui/status-line", which omp no longer provides`.

The status line was rebuilt too:

- `StatusLineComponent`, `SEGMENTS` and `SegmentContext` are gone.
- `SessionStatusLine` (`modes/interactive/status-line.ts`) computes one `StatusFacts` signal.
- The terminal look comes from pi-tui *role painters* registered per `(node kind, role)`:
  - `status|omp.status.top`: the composer's top chrome;
  - `status|omp.status`: the bar;
  - `col|omp.status.panel`: the panel under the composer;
  - `seg|omp.status.*`: one segment.
- `ctx.ui.setFooter` is a no-op in interactive mode.

## What an extension can reach (verified against omp 19.4.0)

The compiled binary resolves `@oh-my-pi/*` imports from a module registry built from each package's `exports`.

| Package | Reachable | Not reachable |
| --- | --- | --- |
| `pi-tui` | every nested `.ts` (`term/paint`, `text/width`, `theme/*`, root `jsx`) | — |
| `pi-utils` | top-level files | — |
| `pi-coding-agent` | `./config/*`, `./modes/*` (recursive, `.ts` only), `./session/*`, `./utils/*`, … | `ui/**`, and every `.tsx` file (`modes/interactive/frame.tsx` with `AppFrame`, `ui/status/*`, `ui/styles/*`) |

Type-only imports of unreachable files are fine; they are erased at runtime.

Extensions that register no shortcut, shape, provider or renderer load *deferred*, after the composer is live. `session_start` is replayed to them. This plugin is deferred from its second launch on.

## Goal

Ship v2.0.0. It does everything v1 did, on omp `>=19.4.0 <20` only. It drops omp 18.

Everything v1 did means:

- The same config file and format: `~/.omp/agent/statusliney.json`, `version: 1`.
- The same widgets.
- Built-in segment ids follow omp's catalog, now including `tree`.
- The same placement rules.
- The same appearance options and presets.
- The same `/statusliney-settings` with live preview.
- The same failure guard.
- No built-in segments in the startup prepaint.

## Non-goals

- omp 18 support.
- A Tern/TSP native bar. Native rendering never calls terminal painters, so Tern keeps the built-in bar automatically.
- Click actions on plugin segments.
- New widgets.

## Anti-goals

- Copying omp's segment renderers. Built-in segments must look exactly like omp's, so the plugin paints omp's own `seg` nodes.
- Takeover state that cannot be restored in-process. After 3 consecutive failing frames, every seam delegates to omp's original.

## Seams (decided)

Every runtime import of omp internals lives in `src/host.ts`.

1. **Role painters** (`@oh-my-pi/pi-tui/term/paint`: `defineRolePainter`, `painterFor`).
   - The originals are fetched with `painterFor` on stub nodes, once per process, then replaced:
     - `status|omp.status.top` (the composer's top chrome, attachment in `look.attachment`) paints the plugin's slot line for `top-border`/`top-band`, and nothing for `top-rule-chip`.
     - `col|omp.status.panel` (under the composer; `look.placement` has `bar`/`gap`/`autocomplete`) paints the plugin's bottom lines and hook rows.
     - `status|omp.status` (the bar alone: the chrome's bottom bar and omp's settings preview) paints the first bottom line.
   - The plugin also registers 2 roles of its own: `col|statusliney.above` (the above-editor widget node) and `col|statusliney.settings` (the settings panel root).
   - Every plugin paint therefore has a real `PaintContext`: theme, clock, spinner, hyperlinks.
2. **Built-in segment looks.**
   - omp's bar node keeps one `seg` child per visible configured segment, keyed by segment id. The plugin paints a built-in widget with `cx.paint(seg, width)`, which runs omp's own seg painter.
   - Narrowing the path or title means painting at a smaller width; omp's painter cuts from the right end.
   - The top/bar/panel painters receive the bar's segs. They publish the bar node in a signal, written in a microtask so no signal is set inside a computed, and the plugin's own roles read it from there.
3. **`statusLineHost.getSettings`** (`modes/status-line-host`, a plain object) is patched.
   - It returns the user's settings as `preset: "custom"`, with the effective left list plus every built-in id the plugin config uses, and `git` when a git-extra widget is used.
   - It also merges each used segment's per-item option overrides; the first item of a type wins.
   - This keeps omp's fact sources alive for every widget: git, hostname, prompt cache, pricing timer, clock.
   - It passes the real settings through while `nativeRendering()` is true or the takeover is disabled.
4. **`SessionStatusLine.prototype.setHookStatus`** (`modes/interactive/status-line`) records `this`, the live status line.
   - `attach` triggers it with `ctx.ui.setStatus("statusliney", undefined)`.
   - The plugin reads `facts()` from it and calls `reloadSettings()` after install, on config changes, and on native-mode flips.
5. **`StartupCache.prototype.writeStatus`** (`modes/interactive/startup-cache`) writes predictions with empty segment lists and `showHookStatus: false`. A one-time SQL scrub of `$.settings.*` covers rows written earlier.

The composer shape's attachment comes from `cfgComposerShape`. The built-ins are box → `top-border`, band → `top-band`, claude/rule → `top-rule-chip`, others none. Any shape the top painter is called for is recorded as having that attachment.

## Ported helpers (unreachable in omp, small)

- `effectiveStatusSettings` (preset merge)
- `thinkingWord(facts)`
- `contextLevel`/`contextColor`
- `separatorOf`/`bgSgr` (for the plugin's own line layout)

The session accent colour for the context gauge is not ported: the plugin paints a 1-cell synthetic `seg` with a `sessionAccent` piece through omp's painter and reuses its colour code.

## Widgets

They read `StatusFacts`:

- `context`, `usage`, `git`, `activeRepoRoot`, `jobs`, `quota`, `compaction`, `autoCompact`
- `thinkingLevel`/`autoThinking`/`autoResolvedLevel`/`model`
- `hooks`, `sessionName`

`RenderEnv` carries `cx`, `facts`, `segs` (`Map<id, UiNode>`), `width`, `surface`, `builtin`, `data`, `preview` and `requestRender`.

## Refresh

- Paints read `facts()`, the bar's seg props, and a plugin `tick` signal. All of these are tracked, so omp repaints on fact changes.
- The ticker bumps `tick` every `refreshMs`.
- Async results (git extras, custom commands) bump `tick`.

## Settings UI (decided)

- `ctx.ui.custom` returns `jsx("col", { role: "statusliney.settings", onKey, term })`, painted by the plugin's role painter.
- Keys are `KeyEvent` ids.
- The removed `SelectList` (with search), `SettingsList` and `Input` become 3 small plugin controls.
- Views keep their structure and bindings.

## Known regression

Duplicate built-in widgets of one type share options (the first item's). v1 allowed per-item options for duplicates.

## Left to the builder

Exact spacing in the settings panel.
