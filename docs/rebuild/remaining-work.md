# Wails rebuild: what is done and what is left

Branch `gibby/wails-rebuild-ec3ff4` (PR gbyo/picta#18). Status as of 2026-11-30. Phases 1, 2, 4 to 8 are done; Phase 3 has the open items below; Phase 9 is mostly done (see its section); Phase 10 has not started.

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

## Phase 4: Tauri removal (done)

`src-tauri/`, all `@tauri-apps/*` packages, both Tauri hosts and the Tauri branches of host detection are gone. Icons moved to `build/icons`. The production CSP Tauri had is restored as a build-time meta tag (`vite.config.ts`), allowing media only from the app origin and `http://127.0.0.1:*`. CI (`.github/workflows/ci.yml`) is Ubuntu 24.04 + Node 22 + Go with npm and Go caches, path filters, a bindings-drift check, an advisory Linux integration job, and Windows/macOS smoke builds. The release workflow (`release.yml`) builds a Linux tarball, Windows x64/arm64 executables and a universal macOS DMG via `tools/package/`.

Verified locally: `npm run verify` (370 tests), `go vet`, `go test`, production build; the production binary boots and renders the full controller under Xvfb on Ubuntu 24.04 (`tools/linux-dev/smoke.sh`); the macOS DMG builds universal and ad-hoc signed; the Windows executable cross-compiles and vets for amd64 and arm64.

Not verified: the GitHub workflows have never run (YAML only passes a prettier check); the Linux tarball has only been built for arm64 in the container, not x86_64; the Windows executable has never been run; DMG is not notarized; Windows has no embedded icon or manifest yet.

## Phase 5: domain simplification (done)

- Sports are `volleyball | basketball`. Soccer, football, baseball, softball, the custom sport and the custom-statistics UI are gone.
- Basketball score model (`src/core/basketball.ts`): points, quarters or halves with overtime labels, possession arrow, team fouls per period with bonus, timeouts. `src/core/game-log.ts` keeps one undo history so a player's basket or foul and the team score or team fouls change and undo together. The controller has a basketball score panel, the statistics deck routes basketball points and fouls through the game log, and the audience scoreboard renders basketball.
- `.pictateam` v2: `shortName`, `logo`, `introOrder`, `opener`, `closer`. v1 volleyball/basketball teams upgrade in memory (intro order from the starting group). v1 teams of a dropped sport open read-only with a message, edits are refused, and they are written back unchanged as v1. Fixtures in `tests/fixtures/teams`.
- `.picta` v4: `home`/`away` sides, each a team resource or a Quick Opponent. v1 to v3 migrate in memory; a basketball team's old volleyball score becomes a basketball score. Recovery snapshots use the v4 shape (this also fixes recovery of inline teams with player photos, which failed to parse before).
- Interface names: Console → Game, Roster → Team, Screens → Layouts (labels only; code ids and the file's `screens` key are unchanged).
- Not done in Phase 5: an editor for Quick Opponent short name or for choosing a full opponent team (the opponent's name and colour follow the scoreboard), editors for team logo/short name/opener/closer/intro order (Phase 8/9), and a visual check of the basketball panel in a real window.

## Phase 6: shell and Program Dock (done)

- The Program rail, its resizable splitter and the bottom status bar are gone. The shell is a 44 px top bar, a Program Dock (104 px, 132 px on windows 860 px or taller via the `tall:` variant) and the workspace.
- Top bar: Picta mark, show title with the unsaved dot (and "(unsaved changes)" in its accessible name), Game / Media / Team / Layouts, command palette, activity popover (history with a dot for unseen warnings), display picker, readiness chip, ON AIR/Go Live. A new release shows as a small dismissible button.
- Program Dock (`features/program/program-dock.tsx`): PREVIEW/PROGRAM monitor with a thin red tally when live; Layout quick switches (first six, the rest under "More", number keys unchanged, context menu for Edit/Make Default); NOW and NEXT with thumbnails and a hold meter, previous/next, and a rundown popover with Go to and Show now. Off air the first slot reads FIRST. A Layout without a media panel says the rotation is held. While a cue covers the program the media slots are replaced by a violet cue block (title, kind, target, elapsed time, Previous / End / Next for lineups, and which sponsor the rotation is held at).
- Readiness is a chip ("Ready" or "N issues") with a popover. Go Live with a blocking issue opens it as a preflight ("Can't go live yet") with inline display choices instead of a disabled button; warnings offer "Go Live Anyway".
- Default window 1280x720; minimum is now 1024x600 (was 760x640). The dock and Game layout are not designed below 1024 px wide.
- Real-window QA tooling: `tools/linux-dev/qa.sh` drives the production build under Xvfb in the Ubuntu 24.04 container (resize, keys, clicks, screenshots), and `tools/qa/fixtures.qa.ts` writes realistic volleyball and basketball shows, teams and a sponsor set with one missing file. Verified at 1280x720, 1366x768 and 1920x1080 (Xvfb only).

## Phase 7: Game workspace (done)

- `features/game/` replaces `features/console/`. The Game workspace is a scoreboard band (left team, centre column, right team), then player stats and a Production column side by side. Verified to fit 1280x720 without scrolling for both sports in the real Linux window (Xvfb).
- Volleyball: large POINT buttons (Q/P), serve toggle per team, set dots, set/match point in the centre column, Undo naming what it reverses, Swap, Correct, End Set showing the result it will record. Format and reset are in the centre menu.
- Basketball: +1/+2/+3 per team, team foul and timeout buttons, fouls/timeouts/bonus at a glance, possession arrow (two arrow buttons), Undo, Swap, Correct, "Next · Q4". No game clock.
- Corrections: the live controls only add. "Correct" on the scoreboard opens a dialog with steppers for points, sets or fouls/timeouts, set number or period, serve, names and colours (each change is one Undo step). "Correct" on the stats table switches every stat button to remove one, with an amber banner, until "Done correcting". No minus buttons on the live surfaces.
- Player stats is a table: one row per player on court (bench on demand), one button per stat with the running value; basketball rows have +1/+2/+3 (player and team score together), REB/AST/STL/BLK and FOUL (amber at 4, red at 5), with PTS shown. Row menu: card, intro video, substitute, take off/put on court.
- Production column: Run starting lineup (Phase 8 replaces the interim ordered cue), player cards and intros with search, and where cues land.
- Fixed a Linux bug found in real-window QA: Wails attaches the application menu bar to every window on Linux, so the audience output and the identify overlays showed "File View Output Help". Both now call `SetMenu(nil)`.
- QA rig: `qa.sh raise` shrinks the output into a corner of the single Xvfb monitor so the controller and the audience output can be captured together.

## Game and dock simplification (after Phase 7 review)

The Phase 7 screen fitted 1280x720 but read as a component dashboard. Reworked before continuing:

- Program Dock is one quiet line: PREVIEW/PROGRAM label and thumbnail, the Layout name as a menu (with number-key hints and Edit Layouts…), "current → next" media as plain text that opens the rundown, and ◀ ▶. No boxed Layout buttons, no FIRST/NEXT/LAYOUT labels. A cue tints the line violet and replaces the media status with the cue title, kind, elapsed time and End (Previous/Next for lineups).
- The scoreboard has no container: quiet team names, scores at up to 168 px, set/period between them, one row of filled scoring buttons, and one text toolbar (Undo with what it reverses, Swap sides, Correct, End set or Next period). The ⋯ menus are gone; format, periods, bonus, timeouts per game and Reset live in the Adjust dialog.
- One correction mode for the whole Game screen (store `correcting`): Correct turns Point, +1/+2/+3, team fouls/timeouts and every stat value into removals, shows "Correcting · presses remove one", offers Adjust… for sets/serve/period/names, and Done.
- Stats are a plain table: numbers and hairlines, values pressable but invisible as buttons until hover/focus/press, restrained headers, row menu only on hover/focus. "On court n/n" sits in the header and holds the on-court checklist and a bench switch.
- Production is "▶ Run starting lineup" and a calm roster; Card/Intro appear on the selected, hovered or focused row only.
- The Game workspace is capped at 1360 px wide so wide windows keep one composition.

## Phase 8: starting lineup production (done)

- `core/lineup-run.ts`: the lineup is opener, the starters in `introOrder`, closer. A starter with a usable intro video gets a video cue carrying their player card as `fallback`; without one they get the card. Missing opener/closer files are left out. Defaults: volleyball 6, basketball 5.
- Team → Starting lineup tab (`features/roster/lineup-pane.tsx`): intro order with drag handles (dnd-kit, so also Space/arrows/Space on the handle), Move earlier/later and Remove buttons, video status per starter (ready / no video · card / missing · card), opener and closer pickers, roster with Add, Preview lineup (the exact sequence), Run lineup.
- Runner (`features/game/lineup-runner.tsx`): replaces the Game workspace while on air: STARTING LINEUP n OF m, current step and its kind and time, previous and next names, Previous / End / Next (Finish on the last), a step strip and an Auto-advance switch. Esc ends it. The Program Dock shows the lineup cue with its position.
- Cue queue (`core/cues.ts`): video→card fallback (one bad file never stops a lineup), hold mode for auto-advance off (cards stay up, ended videos hold their last frame until Next; switching auto-advance back on releases the held step), and `play()` now resolves only when the sequence really ends (it used to resolve as soon as Next or Previous was pressed).
- Bugs found and fixed while testing this in the real window:
  - Ending a cue early never asked the renderer to resume the sponsor rotation; it stalled.
  - The rotation was resumed between cues of a sequence, so a background image could land in the cue panel, tear down the next intro video (shown as "could not play") and, because one function cleared both timers, cancel the next card's hold so the lineup stopped. The rotation now resumes only when the sequence ends, image results never touch the cue timer, and the rotation never advances under a cue.
  - Team logo, opener and closer were never checked for existence or registered with the media server. `teamMediaRefs`/`withTeamMediaPresence` now cover every team file in show load, team open and document setup, and every cue registers its files before playing. A cue whose file the host has not granted now fails (so fallback/skip runs) instead of waiting forever.
  - Linux: WebKitGTK's default autoplay policy is "allow without sound", so intro videos and lineup openers (which have sound) failed with NotAllowedError on the output. `native/webview_linux.go` answers each navigation of the output window with autoplay ALLOW (`webkit_policy_decision_use_with_policies`; the view's own policy is construct-only) and reloads the page once. `TestIntegrationVideoPlaysWithSound` covers it (passes in the container; failed before the fix).
- QA: lineup verified end to end in the real Linux window under Xvfb with a null ALSA device (opener, intro videos with sound, card for a starter without video, card for a missing video, Previous/Next/End, auto-advance). Not verified: audible output on real hardware, real GPU decoding.
- Open: the output player card wraps long names letter by letter in narrow panels (seen with the 50/50 Media + Score layout); to fix with the Phase 9 layout work.

## Phase 9: New Game, team identity, Layouts (partly done)

- New Game (`core/new-game.ts`, `newGame()` in `actions/match.ts`): a dialog for the opponent (name, short name, colour) and whether the team plays home or away. It resets the score, player statistics and tonight's group changes; the team, media, Layouts and the season's format settings (best of 3/5, halves, bonus, timeouts) stay. The toast's Undo restores the previous game. In the File menu (Cmd/Ctrl+Shift+N), the command palette and the Adjust dialog.
- Team header: logo tile (pick, change, remove; missing file shown in red) and a short-name field next to the team name.
- Layouts: a sixth default Layout, Score + Ads (media 65 % left, score 35 % right). The split was chosen by rendering the production scoreboard and player card at 16:9, 4:1 and 8:1 for 50/50, 65/35, 70/30 and 75/25 (`tests/fixtures/layouts.html` on the dev server): 70/30 and narrower crowd the basketball footer, 50/50 leaves the score panel mostly empty on a wide table. It is last so existing number keys keep their Layouts; Media + Score stays the default.
- Output fixes found with that fixture: the player card name now wraps only between words and shrinks to fit two lines (`app/player-card-ui.ts`, previously letter-by-letter in narrow panels); basketball possession moved from the footer to a dot before the team name so the footer ("FOULS · TOL", BONUS) no longer clips at 4:1; both sides of the scoreboard size their digits to the longer score so 102 and 99 match.
- Media continuity: a test now covers switching into Score + Ads (same media panel, nothing re-sent) and on to Full Media (same item carried into the new panel).
- Not done: choosing a full `.pictateam` as the opponent in New Game (Quick Opponent only); using team/opponent short names on the audience scoreboard; the Media workspace was reviewed at 1280x720 and left as it is; the operator preview's player card still truncates long names (it is a simplified drawing, not the output card).

## Phase 10 (not started)

Polish and QA: 1280x720 / 1366x768 / 1920x1080 visual QA in both themes, accessibility pass, performance pass, Linux media QA, dead-code removal.

## How to run the Linux checks

Real-window QA (Xvfb; not evidence for real X11, Wayland, GPUs or monitors):

```bash
docker build -t picta-qa - <<<'FROM picta-linux-dev
RUN apt-get update && apt-get install -y xdotool x11-apps imagemagick x11-xserver-utils'
PICTA_QA_DIR=$PWD/bin/qa npx vitest run --config tools/qa/vitest.qa.config.ts
npm run build
docker run -d --name picta-qa -v "$PWD":/src -v "$PWD/bin/qa":"$PWD/bin/qa" -v picta-go-cache:/root/go -w /src picta-qa sleep infinity
docker exec picta-qa tools/linux-dev/qa.sh media "$PWD/bin/qa"
docker exec picta-qa tools/linux-dev/qa.sh start "$PWD/bin/qa/Varsity Volleyball.picta"
docker exec picta-qa tools/linux-dev/qa.sh size 1280 720
docker exec picta-qa tools/linux-dev/qa.sh shot bin/qa/shots/game.png
```

Integration tests:

```bash
docker build -t picta-linux-dev tools/linux-dev
docker run --rm -v "$PWD":/src -v picta-go-cache:/root/go -w /src picta-linux-dev tools/linux-dev/integration.sh x11
```

Environment knobs: `PICTA_TEST_RUN` (test name regex), `PICTA_TRACE_MEDIA=1` (log each media request), `PICTA_EXPERIMENT` (`strip-range`, `strip-range-no-accept`, `range-no-length`, `range-no-accept`). The container needs `WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1` (set by the script); never use it in the app.
