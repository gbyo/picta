# Picta

Picta is a local desktop app for putting useful things on digital scorer's tables: scores, sponsor ads, player stats, lineup videos, and the occasional giant school logo.

It started as a way to make some old Sideline Interactive LED tables useful again. Picta supports **volleyball and basketball**.

## What it does

During a game, Picta can handle:

- volleyball and basketball scoring
- player statistics
- sponsor image and video rotations
- starting-lineup videos
- player cards and introductions
- reusable team rosters
- reusable ad/media sets
- different score/media layouts
- a separate audience output on the scorer's table
- previewing what's actually being sent to that output

Everything important is kept locally. If the gym Wi-Fi disappears, which it inevitably will, Picta should continue doing its job.

## Game

The **Game** workspace is where most of the button pressing happens.

### Volleyball

Picta tracks:

- points
- sets
- serving team
- set and match progression
- player statistics
- undo/corrections

Common scoring actions have keyboard shortcuts so operating it does not require carefully hunting for a 24-pixel button while somebody is serving.

### Basketball

Picta tracks:

- score
- quarters/halves and overtime
- possession
- team fouls and bonus state
- timeouts
- player stats and fouls

Player scoring actions can update the player's stats and team score together, and Undo reverses the whole action instead of leaving half of it behind.

Picta intentionally does **not** try to maintain a second game clock. There are already enough clocks in a gym.

## Media

Sponsor content lives in a media rotation.

Picta supports local images and videos, including:

- advertisements
- sponsor graphics
- school branding
- announcements
- whatever PNG somebody emails you ten minutes before tipoff

Images can use a fixed display time. Videos normally play through to the end.

Media rotations can be saved as reusable `.pictaset` files, so the same sponsor rotation does not have to be rebuilt for every game.

A show can have two independent rotations, **Media 1** and **Media 2**. Switch between them with the toggle at the top of the Media workspace. Each has its own items, image timing and transition, and each can be stored in the show or linked to its own `.pictaset`. Media 2 plays in a Layout's Media 2 panel, always muted. Cues and the keyboard shortcuts stay on Media 1, and the Program dock has separate Previous and Next buttons for Media 2.

Missing or unplayable media is flagged before it becomes an exciting live-production surprise.

## Teams

Teams can be saved as reusable `.pictateam` files.

A team can include:

- name and short name
- team colors
- logo
- roster
- player numbers and positions
- player photos
- player intro videos
- starting-lineup order
- lineup opener and closer media

Picta can also use a **Quick Opponent** when creating an entire reusable team file for the visiting school would be excessive.

Older Picta team files are migrated when possible. Files for sports Picta no longer supports open read-only rather than being quietly mangled.

## Starting lineups

Players can have individual introduction videos.

A lineup can be advanced manually or automatically as each video finishes. If somebody does not have a usable video, Picta can fall back to their player card instead of giving up on the entire lineup.

Optional opener and closer media can wrap the sequence.

This feature is primarily here because playing six videos manually from a file manager is a bad production workflow, despite having been done before.

## Layouts

A **Layout** determines what appears where on the table.

Panels can contain:

- Media 1
- Media 2
- score
- statistics
- blank space

Picta supports split layouts such as **Score + Ads** and **Media 1 + Media 2** (two rotations side by side, each on its own timing), as well as full-screen media and scoring layouts.

The output adapts to the scorer's table's actual aspect ratio, including the extremely wide resolutions these things tend to use.

Switching compatible layouts preserves the media rotation where possible instead of restarting the first sponsor every time.

## Output

Picta uses a separate window for the audience display.

The operator interface stays on the computer while the scorer's table gets the actual program output.

Starting output is intentionally more careful than `open window; hope for the best`:

1. Check the selected display and required media.
2. Prepare the audience renderer.
3. Load the initial layout and content.
4. Verify the output is where it is supposed to be.
5. Reveal it.

If Picta cannot establish a safe output, it stays off air rather than deciding that the operator's laptop display is probably close enough.

Disconnecting the audience display also stops output instead of helpfully relocating it somewhere unfortunate.

## Files

Picta uses three local file types:

| File | Contains |
| --- | --- |
| `.picta` | A complete game/show |
| `.pictateam` | A reusable team and roster |
| `.pictaset` | A reusable media/ad rotation |

Current show files use format version 4. Team files use version 2.

Older supported versions are migrated in memory and only rewritten when explicitly saved.

More detail:

- [Show format](docs/picta-format-v4.md)
- [Team format](docs/pictateam-format.md)
- [Media set format](docs/pictaset-format.md)

Writes are atomic, and unsaved work has local crash recovery because losing an entire game setup to one badly timed crash would be irritating.

## Keyboard shortcuts

Some useful ones:

| Shortcut | Action |
| --- | --- |
| `Space` / `→` | Next media item |
| `←` | Previous media item |
| `Q` / `P` | Add a point to the left / right team |
| `Z` | Undo the last score action |
| `Shift+Z` | Undo the last stat action |
| `Esc` | End the active cue |
| `1`–`9` | Switch layouts |
| `Cmd/Ctrl+K` | Command palette |
| `Cmd+1`–`Cmd+4` | Switch workspaces |
| `?` | Keyboard shortcuts |

Shortcuts are suppressed while typing or using dialogs and menus, because advancing an advertisement while entering a player's name would be a strange feature.

## Hardware

Picta was built primarily around **Sideline Interactive LED scorer's tables**, but it is not tied to their hardware.

If a display system can accept normal video output from the computer, Picta can generally treat it as an audience display.

It does not configure proprietary LED controllers or replace the manufacturer's hardware setup software.

Picta is an independent project and is not affiliated with or endorsed by Sideline Interactive.

## Offline by design

There is no required account, cloud backend, telemetry service, CDN, or runtime internet connection.

Shows, teams, media, statistics, layouts, and settings live on the machine.

The only optional network feature is checking whether a newer version of Picta exists, and that check does not run while output is live.

## Development

Picta is built with:

- **Go**
- **Wails v3**
- **React 19**
- **TypeScript**
- **Vite**
- **Tailwind CSS**

Linux is the primary platform. macOS and Windows are also built and tested.

The audience output has its own lightweight renderer (`present.html`) rather than sharing the whole operator interface.

Native functionality lives in `native/`, including:

- files and atomic saves
- preferences
- crash recovery
- media serving
- display handling
- presentation-window management
- update checks

Architecture notes live in [docs/controller.md](docs/controller.md).

The rebuild archaeology is in [docs/rebuild/](docs/rebuild/), for anyone interested in how many questionable decisions were required to get here.

### Requirements

- Node.js 22.22+
- Go 1.26+
- Wails v3.1.0

Install Wails:

```sh
go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0
```

On Ubuntu 24.04+:

```sh
sudo apt install pkg-config libgtk-4-dev libwebkitgtk-6.0-dev
```

Video playback also requires the appropriate GStreamer plugins:

```sh
sudo apt install \
  gstreamer1.0-plugins-good \
  gstreamer1.0-plugins-bad \
  gstreamer1.0-libav
```

### Run it

```sh
npm ci

npm run dev
# Browser preview with simulated output.

npm run dev:app
# Actual Wails desktop app.
```

### Check it

```sh
npm run verify
go vet ./...
go test ./...
```

### Build it

```sh
npm run build:app
```

The resulting production binary is written to `bin/picta`.

Packaging helpers are in `tools/package/`.

If exported Go methods used by the frontend change, regenerate the bindings:

```sh
npm run bindings
```

---

Picta is mostly intended to do one thing: keep an old scorer's table useful without requiring a subscription, an internet connection, or software from 2014.
