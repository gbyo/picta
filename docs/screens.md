# Screens and Panels

Runtime composition uses a flat `Screen.panels` array. Geometry has one interpretation shared by the editor preview, output orchestrator, and presentation renderer.

The common templates are Full, 50/50 left-right, 65/35 left-right, 35/65 left-right, and 50/50 top-bottom. A divider ratio is expressed against the complete Screen, not against a nested parent. Imported v2 trees are retained only by migration code and are flattened before normal runtime use.

A Screen can show two independent rotations: Media 1 in a `media` panel and Media 2 in a `media2` panel, each at most once. Each rotation keeps its own items, timers and request tokens, and the renderer tracks requests per panel, so one rotation never stalls the other.

A cue normally targets `cueTargetPanelId`, which defaults to the Media 1 panel, or to the Media 2 panel when there is no Media 1 panel. The presentation replaces only that panel for the cue, leaving Score, Stats and the other rotation untouched. A full-board cue holds both rotations. Shared panel IDs let the renderer move an existing media host when switching between Media + Score and Media + Stats, preserving the current media element and playback position.
