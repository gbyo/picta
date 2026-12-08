# `.picta` show format v4

Picta writes JSON show documents with `version: 4`. A show references or embeds its Media (and optionally a second rotation, Media 2), has a home and an away side, and stores event-only statistics, live group membership, the score, Screens and the default Screen id. (The interface calls Screens "Layouts"; the file keeps the `screens` key.)

```json
{
  "version": 4,
  "media": {
    "kind": "inline",
    "data": {
      "version": 1,
      "name": "Sponsors",
      "items": [],
      "transition": "crossfade",
      "imageSizing": "fit",
      "imageDurationSeconds": 10
    }
  },
  "media2": { "kind": "file", "path": "Sets/Halftime.pictaset" },
  "home": { "kind": "team", "team": { "kind": "file", "path": "Teams/Wildcats.pictateam" } },
  "away": { "kind": "quick", "name": "Eagles", "shortName": "EAG", "color": "#9a1b2f" },
  "event": {
    "stats": {},
    "liveGroups": {},
    "score": {
      "sport": "basketball",
      "home": { "name": "Wildcats", "primaryColor": "#0f6b46" },
      "away": { "name": "Eagles", "primaryColor": "#9a1b2f" },
      "homePoints": 0,
      "awayPoints": 0,
      "period": 1,
      "regulationPeriods": 4,
      "possession": null,
      "homeFouls": 0,
      "awayFouls": 0,
      "bonusFouls": 5,
      "homeTimeouts": 5,
      "awayTimeouts": 5,
      "timeoutsPerGame": 5
    }
  },
  "screens": [
    {
      "id": "media-score",
      "name": "Media + Score",
      "background": { "kind": "black" },
      "cueTargetPanelId": "panel-left",
      "panels": [
        {
          "id": "panel-left",
          "rect": { "x": 0, "y": 0, "width": 0.5, "height": 1 },
          "content": { "kind": "media" }
        },
        {
          "id": "panel-right",
          "rect": { "x": 0.5, "y": 0, "width": 0.5, "height": 1 },
          "content": { "kind": "score" }
        }
      ]
    }
  ],
  "defaultScreenId": "media-score"
}
```

## Media and Media 2

`media` is Media 1, the main rotation. `media2` is optional: a second, independent rotation that plays in a Screen's `media2` panel on its own timing, always muted. Each is a media resource of the same shape: either `{"kind": "inline", "data": <media set>}`, stored inside the show, or `{"kind": "file", "path": "…/Name.pictaset"}`, a link to a reusable media set (see `pictaset-format.md`). Paths are stored relative to the show file where possible. A show without `media2` is still a valid version 4 file; Picta writes the key only when the show has a Media 2.

## Sides

`home` and `away` are each either a team resource (`{"kind": "team", "team": <inline or file team resource>}`) or a Quick Opponent (`{"kind": "quick", "name", "shortName"?, "color"}`): a name and colour without a roster file. The show's own team, whose roster, statistics and lineups the operator works with, is the home team when home has one, otherwise the away team. A show without any team stores two Quick Opponents. Event statistics may reference players of either team.

## Score

`score.sport` is `volleyball` or `basketball` and follows the show's team. A volleyball score has points, sets won, set number, serve and `best-of-3`/`best-of-5` format. A basketball score has points, the period (periods after `regulationPeriods` are overtimes), the possession arrow, team fouls in the current period (they reset at each new period), the bonus threshold, and timeouts left out of `timeoutsPerGame`.

## Screens

Coordinates are normalized to the full output canvas. Panels may not overlap or extend outside it, IDs must be unique within a Screen, and one to four Panels are supported. Content is a discriminated union: `media` (Media 1), `media2` (Media 2), `score`, `stats` (optionally with `groupId`), or `blank`. A Screen has at most one `media` and one `media2` panel. `cueTargetPanelId` defaults to the `media` panel, or to the `media2` panel when there is no `media` panel.

## Exporting a show

File > Export Show… (also in the show menu and the command palette) copies a show and every file it uses to a new folder, so it can be moved to another computer and opened with Open Show. It exports the show as it is on screen, unsaved edits included, and never changes the original show or its media.

The operator picks a folder; Picta creates a new folder in it named `<show> Export` (`<show> Export 2` if that exists), then:

```text
<show> Export/
  <show>.picta
  Media/       Media 1 items
  Media 2/     Media 2 items
  Team/        logo, player photos and intro videos, opener, closer
  Opponent/    the same, when the opponent is a full team
```

- The exported `.picta` is a normal v4 file. Linked `.pictaset` and `.pictateam` files are embedded as inline data rather than copied, so the export is one show file plus media with no second document to lose. A linked file that was never loaded (it could not be read when the show was opened) has nothing to embed, stays linked at its original path, and is reported.
- Every media path in the exported show is written relative to the show file, using the same rules as Save. Nothing in it points outside the export folder.
- Files keep their names. Two different files with the same name (from different folders, or differing only in case) become `name.png` and `name 2.png`; a file used in several places is copied once. File names are made valid on Windows too (`<>:"/\|?*`, trailing dots and spaces, reserved names like `CON`), whatever computer the export is made on.
- Only supported media types are copied, and a copy never replaces an existing file. Each file is written beside its destination and renamed into place, so a failed copy leaves no partial file.
- Files that no longer exist, or could not be copied, are not skipped silently: the result lists them, and the exported show still names them at their place in the export folder, so putting the file there later fixes it.
- The show file is written last. An export folder without a `.picta` did not finish.

Export is unavailable while output is live, so copying large videos cannot disturb playback. The native side is `native/export.go` (`Exports.Begin` creates the one new folder, `Exports.Copy` copies one media file into it); the planning and path rewriting are `src/core/show-export.ts`.

## Migration

v1, v2 and v3 files are migrated only in memory; opening never modifies the source and saving writes v4.

- v1 and v2: recursive layout leaves are flattened into exact normalized rectangles, old primary media content becomes Media, the old statistics board becomes Stats, and a zeroed score is added.
- v3 → v4: the v3 `team` keeps the scoreboard side it was shown on (home, unless only the away score name matches the team name), and the other score side becomes a Quick Opponent with the same name and colour. v3 always stored a volleyball score; a basketball team gets a fresh basketball score with the same names and colours.
- A team whose sport Picta no longer supports (see `pictateam-format.md`) keeps its score unchanged and stays read-only.
