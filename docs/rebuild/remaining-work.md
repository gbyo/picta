# Wails rebuild: what is done and what is left

Branch `gibby/wails-rebuild-ec3ff4`. Status as of 2026-11-30. Phases 1 and 2 are committed; Phase 3 is in progress; nothing from Phase 4 onward has started. `src-tauri/` and all Tauri code are still in the tree on purpose: Tauri is not removed until the blocker below is resolved.

## Done

- **Phase 1** baseline and plan: `phase-1-baseline.md`.
- **Phase 2** Wails v3 foundation (commits 2924c82, 27d98b3):
  - Go native layer in `native/`: files, atomic writes, prefs/recovery storage, opaque-token media handler, display listing, GTK4 placement via cgo, presentation conceal/reveal and loss watch, identify overlays, update check, menus.
  - `NativeBridge` and `EventBus` ports in `src/app`, with Wails and Tauri hosts side by side. Bindings are generated into `src/app/hosts/bindings`.
  - Linux build and test container in `tools/linux-dev`.
  - Verified: `npm run verify`, `go vet`, `go test` on macOS and the Ubuntu 24.04 container. The app boots on macOS (confirmed by the user) and on Linux under Xvfb.
- **Phase 3, partly:** `native/integration_linux_test.go` and `tools/linux-dev/integration.sh` run real GTK4/WebKitGTK/GStreamer checks in the container (x11 or headless weston).

## Blocker: video does not play through the Wails media handler on Linux

In WebKitGTK 6.0 (2.52.6), GStreamer 1.24 and Ubuntu 24.04 arm64, in the container:

- Images served by the media handler decode fine.
- H.264/AAC MP4 (faststart and moov-at-end) and VP9/Opus WebM all fail with `MediaError 4`. WebKit logs `MediaPlayerPrivateGStreamer: Loading failed, error: FormatError`.
- The same files play and seek correctly when served by a plain loopback `net/http` server to the same WebKit window (`TestIntegrationVideoOverPlainHTTPBaseline`; the WebM baseline passed, and a second run was cut short, so MP4 baselines still need a clean re-run).
- Not the cause (tried via `PICTA_EXPERIMENT`): Range handling, 206 vs 200, `Accept-Ranges`, `Content-Length`. A plain 200 with the full body and no Range fails the same way. The handler's responses are correct.
- Codecs and demuxers are installed (isomp4, matroska, libav, vpx, opus).
- **Working hypothesis, not yet confirmed:** WebKit hands the `wails://` URL to GStreamer's playbin, and GStreamer has no URI handler for that scheme. WebKit only wraps http(s) and blob URLs. Confirm with `GST_DEBUG` (the last attempt failed on shell quoting; quote the value).

### Options once confirmed

1. **Blob URLs:** fetch the file through the handler into a `Blob` and play `blob:`. Works with the existing handler, but loads the whole file into memory, which is poor for large videos and seeking.
2. **Loopback HTTP, media only:** bind 127.0.0.1 on a random port and serve only unguessable `/picta-media/<token>` paths with Range. Robust, but it conflicts with the brief's "no localhost-controller architecture", so it needs the user's decision (it would serve media only, never the UI).
3. **`file://` URLs:** needs WebKit settings that weaken file-origin isolation. Not recommended.
4. **MediaSource Extensions:** too large for this phase.

Recommendation: decide between 1 and 2 with the user. Real playback on Linux is the production-safety gate for Phase 3.

## Phase 3: remaining

- Resolve the video blocker, update the frontend `MediaUrls` and renderer if the URL scheme changes, and make `TestIntegrationVideoPlaysAndSeeks` pass for all clips.
- Two-output placement test (`TestIntegrationPresentationPlacement`): `xrandr --setmonitor` did not produce two GDK monitors under Xvfb. Try headless weston with two outputs (`tools/linux-dev/integration.sh wayland`; weston's headless backend takes `--output-count`) and check that fullscreen lands on the chosen output and that the loss watch closes and reports it. Real multi-monitor and real-GPU behavior still needs a physical Linux machine.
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
