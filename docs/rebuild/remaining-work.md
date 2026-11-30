# Wails rebuild: what is done and what is left

Branch `gibby/wails-rebuild-ec3ff4`. Status as of 2026-11-30. Phases 1 and 2 are committed; Phase 3 is in progress; nothing from Phase 4 onward has started. `src-tauri/` and all Tauri code are still in the tree on purpose: Tauri is not removed until Phase 3 parity is judged done.

## Done

- **Phase 1** baseline and plan: `phase-1-baseline.md`.
- **Phase 2** Wails v3 foundation (commits 2924c82, 27d98b3):
  - Go native layer in `native/`: files, atomic writes, prefs/recovery storage, opaque-token media handler, display listing, GTK4 placement via cgo, presentation conceal/reveal and loss watch, identify overlays, update check, menus.
  - `NativeBridge` and `EventBus` ports in `src/app`, with Wails and Tauri hosts side by side. Bindings are generated into `src/app/hosts/bindings`.
  - Linux build and test container in `tools/linux-dev`.
  - Verified: `npm run verify`, `go vet`, `go test` on macOS and the Ubuntu 24.04 container. The app boots on macOS (confirmed by the user) and on Linux under Xvfb.
- **Phase 3, partly:** `native/integration_linux_test.go` and `tools/linux-dev/integration.sh` run real GTK4/WebKitGTK/GStreamer checks in the container (x11 or headless weston).

## Resolved: Linux video playback

WebKitGTK passes media URLs to GStreamer, which cannot open the `wails://` scheme, so every video failed with `MediaError 4` (`FormatError`) while images worked. Range, 206 and Content-Length handling were ruled out (a plain 200 failed the same way); the same files played over plain HTTP.

Fix (decided with the user): on Linux only, `Media.startLoopback` serves the same token handler on a random port of 127.0.0.1 and `Allow` returns absolute URLs to it. It serves only `/picta-media/<32-hex token>.<ext>`, rejects any `Host` other than its own address (DNS rebinding), and never serves the app UI. macOS and Windows keep the scheme handler. Verified in the Ubuntu 24.04 container (WebKitGTK 2.52.6, GStreamer 1.24): H.264/AAC MP4 (faststart and moov-at-end) and VP9/Opus WebM play and seek, images decode, and unit tests cover the loopback guards. Not verified: real GPU playback and long clips on real hardware.

## Phase 3: remaining

- Two-output placement test (`TestIntegrationPresentationPlacement`): `xrandr --setmonitor` did not produce two GDK monitors under Xvfb. Weston 13 headless exposes only one output and ignores `--output-count`; try a newer weston, a weston.ini with several headless outputs, or Xvfb with real RandR outputs (Xvfb `+extension RANDR` with `xrandr --setmonitor` did not yield separate GDK monitors) and check that fullscreen lands on the chosen output and that the loss watch closes and reports it. Real multi-monitor and real-GPU behavior still needs a physical Linux machine.
- Parity checks not yet exercised on GTK4: menu accelerators, file drop, open/save dialogs, media preflight (H.264/AAC) on Linux.
- Windows build is not verified at all.

## Phase 4: remove Tauri (approved by the user once parity holds)

- Delete `src-tauri/`, the `@tauri-apps/*` packages and `tauri` script, `src/app/hosts/tauri.ts`, `src/controller/platform/tauri.ts`, the Tauri branch of `hosts/detect.ts` and `main.tsx`, the `TAURI_` envPrefix in `vite.config.ts`, and the Rust entries in `.gitignore` and `.prettierignore`.
- Rewrite `.github/workflows/ci.yml` (Ubuntu 24.04, Node 22, Go, wails3, npm and Go caches, fmt/tsc/vitest/vite build, gofmt/vet/test, build smoke, path filters, optional macOS/Windows smoke) and `release.yml`.
- Update README, `docs/controller.md`, `docs/reliability.md`: Linux baseline Ubuntu 24.04, `npm install`, `npm run dev:app` / `wails3 dev`, `npm test`, `go test ./...`, build command.
- Run everything green and commit.

## Phases 5 to 10 (not started)

5 domain simplification (Volleyball and Basketball only; rename Console to Game, Roster to Team, Screens to Layouts), 6 shell redesign, 7 sport workflows and controllers, 8 starting lineup editor and runner (`.pictateam` v2, `.picta` v4 with migrations), 9 Media/Team/Layouts redesign, 10 polish (1280x720, visual QA, accessibility, performance). See the original brief and `phase-1-baseline.md` for the plan. Check in with the user at each phase boundary.

## How to run the Linux checks

```bash
docker build -t picta-linux-dev tools/linux-dev
docker run --rm -v "$PWD":/src -v picta-go-cache:/root/go -w /src picta-linux-dev tools/linux-dev/integration.sh x11
```

Environment knobs: `PICTA_TEST_RUN` (test name regex), `PICTA_TRACE_MEDIA=1` (log each media request), `PICTA_EXPERIMENT` (`strip-range`, `strip-range-no-accept`, `range-no-length`, `range-no-accept`). The container needs `WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1` (set by the script); never use it in the app.
