# ferrywaze

Interactive live 3D map of the **NYC & NJ Harbor Ferry** network, inspired by `subwaze.io`.

## Features
- **Live 60 FPS 3D Harbor Tracking** — Smooth `requestAnimationFrame` interpolation with curved Bezier channel fillets, lookahead tangent heading, gentle wave bobbing, and animated V-shaped wakes.
- **Full NYC ↔ NJ Coverage (23 Routes · 68 Piers)**
  - **NYC Ferry** (`AS`, `ER`, `RS`, `SB`, `SG` + Rockaway free shuttles `RES`, `RWS`) — official Connexionz GTFS schedule
  - **NY Waterway** (`11`, `12`, `15`, `16`, `18`, `19`, `21`, `23`, `32`, `45`, `60`, `69`, `16/23`) — official Connexionz GTFS schedule
  - **Liberty Landing Ferry** (`LL`), **Seastreak** (`SS`), and **Statue City Cruises** (`SC`)
- **Interactive 3D Ferry Model Preview** — Click any active vessel to inspect and drag-to-spin a 3D model of that exact boat right inside the left card.
- **3D Ride-Along Follow Mode** — Smooth chase camera locked onto any active ferry with live progress bar and next-landing ETAs.
- **Cross-Operator Directions** — Fastest direct and 1-transfer harbor routes across shared Manhattan hubs (`Wall St / Pier 11`, `BPC / Brookfield`, `Midtown W 39th`).
- **Layers, Time Scrubber & Local Reports** — Toggle individual operators, scrub any time of day, or drop 20-minute harbor reports.

## Controls
- **`+` / `−`** buttons (right edge) or scroll to zoom
- **`/`** search landings or routes · **`N`** near me · **`F`** follow selected ferry · **`Esc`** back · **`WASD` / Arrows** pan · **`Q` / `E`** rotate · **`?`** about

## Data & Credits
- Official GTFS schedules: NYC Ferry & NY Waterway (Connexionz Ltd)
- Additional regional routes: Liberty Landing Ferry, Seastreak, Statue City Cruises
- Basemap: MapLibre GL JS, © OpenStreetMap contributors, CARTO
- 3D Rendering: Three.js
