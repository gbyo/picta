# Picta rebuild — Phase 1 baseline

Snapshot of Picta 3.2.0 (`48f11cb`) before the Wails v3 migration. It records
what the app does today, which responsibilities are native, what must survive,
and the concrete plan for Phases 2–10. Nothing in the application was changed
to produce it.

## 1. Baseline verification (2026-11-30, macOS arm64, Node 24.21, Go 1.27.1)

| Check | Result |
|---|---|
| `npm ci` | ok |
| `npm run fmt:check` | ok |
| `npm run check` (tsc) | ok |
| `npm test` (vitest) | **369 tests in 36 files, all passed** (≈11 s) |
| `npm run build` | ok; `main` bundle 970 kB (296 kB gzip), `present` 13 kB |
| `cargo test` (src-tauri) | **26 passed** |

Not run: `cargo clippy`, `tauri build`, any Linux build. Picta was not launched
as a desktop app in this phase.

## 2. Repository map

```
src/core/        pure domain (≈5.4k lines): score, sports, teams, media, cues,
                 playback machine, screens/layouts, file formats, monitors, update
src/app/         non-React services: OutputController (894 lines), events,
                 ipc (Tauri invoke wrappers), show-io/resource-io (dialogs+files),
                 media-preflight, prefs, recovery, save-transaction
src/controller/  React 19 operator UI
  platform/      types.ts (Platform + OutputPort), tauri.ts, demo.ts, fake-output.ts
  boot.ts        one-time startup outside React; returns a disposer
  state/         one Zustand store, derive.ts, promise-based dialogs
  actions/       every operation as plain functions (output, document, match, cues…)
  features/      shell, program rail, console, media, roster, screens
src/present.ts   audience renderer (837 lines, no React)
src/identify.ts  Identify Displays overlay
src-tauri/       Rust native layer (≈1,750 lines incl. tests)
tests/           36 vitest files; tests/controller/* drive the full UI in jsdom
                 against a scripted platform (harness.tsx + FakeOutput)
```

Three Vite entry points: `index.html` (controller), `present.html`
(audience), `identify.html` (display number overlay).

## 3. Native responsibilities today (Rust → Go mapping)

| Rust command / behaviour | What it guarantees | Go home |
|---|---|---|
| `list_displays` | Enumerate monitors; deterministic order (x, y, name, size); id = `name\|WxH@scale#ordinal`, independent of OS array order | `displays.go` |
| `identify_displays` | Borderless, unfocused, always-on-top number panel centred on every monitor, destroyed after 2 s and on exit | `identify.go` |
| `prepare_presentation` | Create **hidden** borderless, non-closable, skip-taskbar, always-on-top, no-drop window at `present.html`; place in physical px; retry 4× for DPI; destroy on failure | `presentation.go` |
| `show_presentation` | Re-place, show, verify the OS reports the target monitor, otherwise hide+destroy+error; focus; hide cursor; macOS simple fullscreen | `presentation.go` |
| `close_presentation` | Hide + destroy; safe when absent | `presentation.go` |
| `allow_media` / `allow_images` | Add *only* png/jpg/jpeg/webp/mp4/webm files to the asset-protocol scope | replaced by `media.go` token handler |
| `paths_exist` | Exists **and** has an allowed extension | `files.go` |
| `read_document` / `write_document` (+ `_picta` variants) | Only `.picta/.pictateam/.pictaset`; ≤ 8 MiB; parent folder must exist; atomic replace (temp beside target, fsync, rename/MoveFileEx, dir fsync) | `files.go` |
| `reveal_path` | Only existing Picta documents or supported media | `files.go` |
| `load_prefs` / `save_prefs` | `preferences.json` in config dir; corrupt → null, never blocks startup | `prefs.go` |
| `load/save/clear_recovery` | `recovery.json` in data dir; ≤ 8 MiB; atomic; corrupt → null | `recovery.go` |
| `startup_file` | First non-flag argv ending `.picta` that exists | `app.go` |
| `path_style` | `win32` / `posix` | `app.go` |
| `quit_app` | Close presentation + identify, then exit | `app.go` |
| `check_for_update` | GitHub `releases/latest`, compile-time URL, 10 s timeout, 256 KiB cap, semver, never offers prereleases, never errors | `updates.go` |
| `open_releases_page` | Opens one fixed URL; no argument | `updates.go` |
| Menu | File (New/Open/Save/Save As/Save Team/Save Media Set/Close), View (Console…Screens ⌘1–4, Palette), Output (Go Live, Stop Output…, Identify — **no accelerators by design**), Help/App (Check for Updates, auto-check toggle) → `picta://menu` event | `menu.go` |
| Lifecycle | Destroying the controller or any exit path tears down presentation + identify windows | `app.go` |
| Capabilities | Presentation window may only emit/listen to events; CSP forbids network, `connect-src` only IPC | Wails window options + CSP |

The native layer holds no sport, layout, or playback logic. Keep it that way.

## 4. The Platform boundary — and where it leaks

`src/controller/platform/types.ts` is a good boundary for React: components
and actions only use `rt().platform` / `rt().output`. But **five `src/app`
modules and the renderer import Tauri directly**, so the boundary is not yet
native-agnostic below the controller:

| File | Tauri use |
|---|---|
| `src/app/output-controller.ts` | `emitTo('presentation', …)`, `listen`, `convertFileSrc` |
| `src/app/media-preflight.ts` | `convertFileSrc` (default), ipc `allowMedia`, `pathsExist` |
| `src/app/show-io.ts`, `resource-io.ts` | `@tauri-apps/plugin-dialog`, ipc read/write |
| `src/app/ipc.ts`, `prefs.ts`, `recovery-io.ts` | `invoke` |
| `src/present.ts` | `emit`, `listen` |
| `src/controller/main.tsx` | `isTauri()` |

Phase 2 fixes this by introducing two small ports in `src/app`:
`NativeBridge` (invoke-style calls) and `EventBus` (`emit`, `listen`), with
Wails, demo and test implementations. OutputController, preflight, show-io
and present.ts take them by injection. Existing tests that `vi.mock` Tauri
modules move to the injected fake bus.

Event-model difference to design for: Tauri's `emitTo('presentation', …)` is
targeted; Wails v3 events are app-wide broadcasts. All Picta event names are
already unique (`picta://present-*`), so broadcast is functionally safe, but
the bus wrapper must keep sender intent explicit and the controller must
ignore its own echoes.

## 5. Safety properties that must survive (from code, not just docs)

1. **Staged, token-correlated Go Live** (`actions/output.ts` + `OutputController.begin`):
   display re-enumerated → preflight → `prepare` (hidden) → renderer ready
   handshake (retry every 100 ms, 5 s timeout) → Screen mount ack with every
   panel id (5 s) → first media item `ready` (10 s) → `show` → only then
   `phase: live`. Any failure closes the hidden window and records an
   operator-facing failure. A per-attempt token makes Stop/New/Open/Quit
   during startup abandon cleanly.
2. **Session, media and cue tokens** on every renderer message; late events
   from an older run or an older cue are ignored on both sides.
3. **Shared media panel continuity**: switching Screens that keep the media
   panel id does not restart the rotation; a cue whose panel disappears is
   cancelled rather than stranded.
4. **Display loss**: polling every 1.5 s while live; if the selected display
   vanishes, abandon + close + failure banner. Never re-target automatically;
   re-select only on an `exact` hint match.
5. **Controller close = presentation close** on every exit path (Rust
   `WindowEvent::Destroyed`, `RunEvent::ExitRequested`, `quit_app`).
6. **Keyboard safety** (`shortcuts.ts`): no shortcuts while typing or inside
   dialogs/menus/listboxes; Space only advances media when no button/role
   owning Space has focus; arrows yield to widgets that own them; Go Live and
   Stop have no accelerators; Stop asks for confirmation.
7. **Files**: extension allow-lists in native code; documents are data, never
   grants; atomic replace; size caps; v1/v2 shows migrate in memory and are
   only rewritten on save; newer versions rejected clearly.
8. **Recovery**: dirty show/team/media snapshot, written by the sync
   subscription, discarded on clean save/exit, corrupt data ignored.
9. **Preflight**: existence + same-WebView decode/`canplay`+muted play probe,
   cached per path, invalidated on media edits; failures are skipped for the
   run and shown by name.
10. **Offline**: no network from the WebView (CSP); updates only from native,
    never while output is not `off`.

## 6. Current product behaviour (relevant to later phases)

- Workspaces: `console | media | roster | screens`, left resizable Program
  rail, bottom status bar, top bar with ON AIR pill.
- Sports: six built-in definitions + `custom` with user stats
  (`core/sports.ts`, `custom-stats.ts`, roster custom-stats pane). **Only
  volleyball has scoring**; basketball today is stats-only, with no score
  model, fouls, timeouts or possession.
- Show model: one optional `team` resource; the opponent exists only as a name
  and colour inside `VolleyballScoreState`.
- Lineups: `PlayerGroup`s with ordered `playerIds`; cues are
  `player-card | video | image | group`; `CueQueue` provides next/previous/
  cancel; preferred mode = video with card fallback.
- Screens: ≤ 4 non-overlapping normalized panels (`media | score | stats |
  blank`), one media panel, optional `cueTargetPanelId`.
- Default window 1180×820, min 760×640.
- Shortcuts: →/Space next media, ← previous, Esc end cue, 1–9 Screens,
  Q/P point left/right, Z undo score, ⇧Z undo stat, ⌘K palette, ⌘1–4
  workspaces, ? sheet, ⌘N/O/S.

## 7. Wails v3 findings that change the design

Checked against the Wails source in the Go module cache (`v3.1.0`, released
2026-11-01, `go 1.26.0`; GTK4 + WebKitGTK 6.0 is the **default** Linux build,
GTK3 is behind a `gtk3` tag; packages need GTK ≥ 4.14, glibc ≥ 2.39, which
means Ubuntu 24.04 is the practical floor).

1. **Window placement on GTK4.** `WebviewWindow.SetPosition` on Linux calls
   `XMoveWindow` only when the display is X11 *and* the surface already
   exists. On a hidden window it is a no-op; on Wayland it is always a no-op.
   `SetAlwaysOnTop` is X11-only. `getScreen()` returns the window id as the
   screen id. The Rust "place by physical coordinates, verify, then show"
   sequence cannot be reproduced on GTK4.
   **Proposal:** a small Linux-only cgo file in `native/presentation_linux.go`
   using `NativeWindow()` and GTK4's `gtk_window_fullscreen_on_monitor()`
   *before* first map (honoured on X11 and Wayland; this is what GTK4
   provides instead of positioning), then verify after map with
   `gdk_display_get_monitor_at_surface()`. To keep "nothing visible until
   verified", the renderer stays black and content-free until Go confirms
   the monitor; on mismatch the window is destroyed and Go Live fails. macOS
   and Windows keep Wails' positioning path plus the same post-show check.
2. **Display identity on Linux.** GDK reports logical geometry + fractional
   scale and a stable connector name (`HDMI-1`, `DP-2`). The Go side should
   fingerprint by connector + model + logical size + scale. Saved display
   hints from Tauri builds will not match exactly once; the app will ask the
   operator to choose the display again (no auto-guessing), which is the
   existing safe behaviour.
3. **Media.** Wails' Linux asset server passes our handler's status code and
   headers straight to `webkit_uri_scheme_request_finish`, so a Go handler
   built on `http.ServeContent` (Range, 206, `Accept-Ranges`,
   `Content-Length`) is viable. Whether GStreamer seeks correctly through a
   custom scheme on WebKitGTK 6 can only be confirmed on Linux and is the
   largest technical risk of the migration.
4. **Dialogs, menus, events, bindings** are all available in v3.1 and map
   one-to-one onto the Platform interface.

## 8. Phased plan

Every phase ends with `npm run verify`, `go vet ./...`, `go test ./...`, and a
list of what was and was not verified. No phase starts with the previous one
red.

**Phase 2 — Wails foundation (behaviour unchanged).**
`go.mod` at repo root (Wails v3.1.0, Go 1.26), `main.go` + `native/` package,
`Taskfile`-free build (`wails3 dev` / `wails3 build` driven by a short
`build/config.yml`). Add `EventBus` + `NativeBridge` ports in `src/app`;
refactor OutputController, preflight, show-io/resource-io, prefs, recovery and
`present.ts` onto them; `platform/wails.ts` implements `Platform`. Controller
runs in Wails with the demo-equivalent capabilities; Tauri still builds.

**Phase 3 — native parity.** `files.go` (allow-lists, atomic write incl.
Windows `MoveFileEx`, size caps, reveal), `prefs.go`, `recovery.go`,
`displays.go` (+ pure ordering/fingerprint tests ported from Rust),
`presentation.go` (+ Linux cgo placement as in §7.1, pure geometry tests),
`identify.go`, `media.go` (opaque tokens → registered absolute paths, extension
allow-list, `ServeContent`, 404/403/400 handling, tests for Range/206/MIME/
missing/inaccessible/bad token), `updates.go` (port Rust tests), `menu.go`,
lifecycle teardown. Feature-parity checklist against §3 and §5.

**Phase 4 — remove Tauri.** Delete `src-tauri`, Tauri npm packages, `ipc.ts`,
`platform/tauri.ts`, Tauri CI/release jobs and docs. New CI: Ubuntu 24.04 job
(npm ci, fmt, tsc, vitest, vite build, gofmt, go vet, go test, `wails3 build`
smoke); path filters so frontend-only PRs skip native jobs; optional
macOS/Windows smoke builds. Release: Linux AppImage/deb + Windows exe + macOS
dmg where Wails makes it practical.

**Phase 5 — domain simplification.** Sports become `volleyball | basketball`
only; delete soccer/football/baseball/softball/custom and the custom-stats
UI. Basketball score model (quarter, OT, possession, team fouls/bonus,
timeouts) with atomic player-score/foul actions and compound undo.
`.pictateam` v2 (sport limited to two, short name, logo, intro order, opener,
closer) with v1 migration + fixtures; v1 files with an unsupported sport open
read-only with a clear message rather than being silently rewritten. `.picta`
v4 (home/away team resources, Quick Opponent) with v3 → v4 migration.

**Phase 6 — shell redesign.** Top bar, Program Dock, Game/Media/Team/Layouts,
readiness + activity popovers, toasts; remove Program rail and status bar;
default window 1280×720.

**Phase 7 — sport controllers.** `VolleyballGameController`,
`BasketballGameController`, stats grids, correction flows.

**Phase 8 — lineups.** `StartingLineupEditor` (button reordering), focused
`StartingLineupRunner` (opener/players/closer, auto-advance, fallback cards).

**Phase 9 — Media / Team / Layouts redesign.** Layout presets incl. Score +
Ads split chosen by visual testing; media continuity tests.

**Phase 10 — polish.** 1280×720 / 1366×768 / 1920×1080 visual QA in both
themes with realistic data, accessibility pass, performance pass, Linux media
QA, dead-code removal.

## 9. Verification limits and open decisions

- This session runs on macOS. GTK4/WebKitGTK 6 behaviour cannot be observed
  here. Colima and Docker are installed but not running; an Ubuntu 24.04
  container could build the Linux binary, run `go test` with cgo against
  GTK4, and exercise WebKitGTK media playback headlessly (Weston/Xvfb +
  GStreamer). It still cannot prove multi-monitor placement or real-GPU
  playback; that needs a physical Linux machine.
- **Decision needed:** may the work start Colima for a Linux build/test
  container?
- **Decision needed:** approve the GTK4 presentation approach in §7.1
  (`fullscreen_on_monitor` + verify-after-map with a black renderer until
  confirmed), which is the only sound option on Wayland.
- **Decision needed:** this is a ten-phase rebuild. Committing locally at each
  phase boundary on `gibby/wails-rebuild-ec3ff4` (no push, no PR) keeps each
  phase reviewable and recoverable; otherwise everything stays one
  uncommitted diff.
