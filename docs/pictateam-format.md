# The `.pictateam` format

`.pictateam` is a reusable, portable team file. It stores roster identity and
presentation preferences, not tonight's event counters or substitutions.

## Schema

```json
{
  "version": 2,
  "id": "team-wildcats",
  "name": "Ninety Six Wildcats",
  "shortName": "WILD",
  "season": "2025",
  "sport": "volleyball",
  "colors": { "primary": "#004b32", "secondary": "#ffffff" },
  "logo": "Art/logo.png",
  "players": [
    {
      "id": "player-7",
      "number": "7",
      "name": "Avery Chen",
      "position": "OH",
      "media": {
        "photo": "Players/avery.png",
        "introVideo": "Players/avery.mp4"
      },
      "featuredStats": ["kills", "digs", "aces"]
    }
  ],
  "groups": [
    {
      "id": "starting-lineup",
      "name": "Starting Lineup",
      "playerIds": ["player-7"],
      "maxPlayers": 6
    }
  ],
  "introOrder": ["player-7"],
  "opener": "Art/intro-open.mp4",
  "closer": "Art/intro-close.png"
}
```

Required top-level fields are `version`, `id`, `name`, `sport`, `colors`,
`players` and `groups`. `sport` is `volleyball` or `basketball`.

Optional fields: `shortName` (at most 12 characters, for tight score panels),
`season` (at most 20 characters, e.g. `"2025"` or `"2025–26"`),
`logo` (an image), `introOrder` (player IDs in the order the starting lineup
is introduced; each player at most once), and `opener` and `closer` (an image
or video played before the first and after the last player of the intro).

Player IDs and group IDs are persistent opaque strings. Group order and
`playerIds` order are meaningful. Group references must point to existing
players, must not duplicate an ID, and must respect `maxPlayers` when present.
Player numbers remain strings so `"0"` and `"00"` stay distinct.

Player media references are strings, not embedded data. Photos are PNG, JPEG or
WebP; intro videos are MP4 or WebM. `featuredStats` selects at most four known
statistics for that player's card. Missing media is retained and surfaced by
the controller so it can be relinked.

## What is not stored

`.pictateam` never stores event statistics, current live-group membership,
current cue, playback position, monitor selection, output layout or window
geometry. Those belong to the `.picta` show or to local preferences. Opening a
team for a new event therefore starts with a clean event state.

## Paths and validation

Media paths are stored relative to the `.pictateam` file whenever practical and
use forward slashes. The native boundary accepts only the documented file
extensions; a path in JSON is not an arbitrary filesystem grant. Invalid JSON,
unknown sports, duplicate IDs, missing group references, invalid colors and
unsupported media extensions are rejected with a controller-side message.

Version 2 is the current format. Newer versions are rejected clearly rather
than guessed at.

## Version 1

Version 1 files still open. A v1 `volleyball` or `basketball` team is upgraded
in memory: its `starting-lineup` or `starters` group order becomes the intro
order. Saving writes version 2.

Version 1 also allowed `soccer`, `football`, `baseball`, `softball` and
`custom` (with a `customSport` block). Picta no longer supports those sports.
Such a team opens read-only with a message saying why: its players and groups
are shown, it has no statistics, edits are refused, and if it is written at
all (for example inside a show) it is written back in its original version 1
shape, `customSport` included, so it is never silently converted.
