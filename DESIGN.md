# LoreCraft — Warcraft III–Style RTS Design

## 1. Core Vision
**LoreCraft** is a real-time strategy game inspired by *Warcraft III: Reign of Chaos*, built for mouse-and-keyboard play with authentic classic WC3 controls, Hero-centric combat, creep camps, upkeep/food economy, and base building.

## 2. Classic Warcraft III Controls & Hotkeys

### Mouse Controls
- **Left-Click**: Select unit/building; **Double-Click** selects all visible units of the same type; **Drag Box** selects up to 12 units (sorted by Hero → melee → ranged → worker).
- **Right-Click (Smart Command)**: Move on terrain, Attack on enemy, Gather on Gold Mine / Trees, Build/Repair on friendly buildings, Follow on friendly units.
- **Shift + Command**: Queue waypoints, builds, and attack orders.
- **Minimap**: Left-click/drag moves camera; Right-click issues move/attack-move order.
- **Camera**: Edge-pan with mouse, Arrow keys, Mouse Wheel zoom, Middle-mouse drag pan.

### Selection, Groups & Navigation
| Key | Action |
|---|---|
| `Ctrl + 1..9` | Assign control group |
| `1..9` (double-tap) | Select group (center camera) |
| `Shift + 1..9` | Add selected units to group |
| `F1`, `F2`, `F3` | Select Hero 1 / 2 / 3 |
| `F8` | Cycle Idle Workers |
| `Tab` / `Shift+Tab` | Cycle active subgroup in selection |
| `Backspace` | Cycle Town Halls |
| `Space` | Jump to last alert (attack / training complete) |
| `Alt` (hold) | Show all unit/building health bars |

### Classic Command Card (3×4 Grid)
- **Standard Unit Orders**: `M` Move, `S` Stop, `H` Hold Position, `P` Patrol, `A` Attack-Move
- **Worker (Peasant / Peon)**: `G` Gather, `R` Repair, `B` Build Structure (`H` Town Hall, `F` Farm, `B` Barracks, `L` Lumber Mill, `A` Altar, `T` Tower)
- **Production**: `P` Peasant, `F` Footman, `R` Rifleman, `K` Knight; `Y` Set Rally Point
- **Hero & Spells**: `O` Open Skill Menu to spend level-up points; classic spell hotkeys (e.g., `B` Blizzard, `W` Water Elemental, `T` Storm Bolt, `H` Holy Light), plus optional modern QWER toggle
- **Inventory (6 Slots)**: `Numpad 7, 8, 4, 5, 1, 2`

## 3. Core Gameplay Systems (Playable Milestones)

### Milestone 1 — Playable Skirmish Vertical Slice (Human vs AI)
- **Economy**: Gold (Gold Mines with mine-entry harvesting), Lumber (chopping trees & returning to Town Hall/Lumber Mill), Food Cap (Farms) & Upkeep tiers (No / Low / High).
- **Units & Hero**: Peasant, Footman, Rifleman, and a playable Hero (Paladin or Archmage) with XP, Leveling (1–10), 4 abilities (3 basic + Ultimate at level 6), and 6-slot inventory.
- **Buildings**: Town Hall, Farm, Barracks, Altar, Scout Tower.
- **Combat & AI**: Melee & ranged attacks, armor/damage types, creep camps that drop items & grant Hero XP, and an enemy AI base that harvests, trains, and attacks.
- **UI**: Classic bottom HUD (Minimap, Unit Portrait & Stats/Selection Grid, Inventory, 3×4 Command Card with hotkey highlights) + Top Resource Bar (Gold, Lumber, Food, Upkeep, Day/Night clock).
- **Fog of War**: Unexplored (black), Explored (shrouded), and Active Vision per unit/building.

### Milestone 2 — Factions, Tech Tiers & Upgrades
- Town Hall → Keep → Castle upgrades, Blacksmith weapon/armor research, full Human & Orc rosters, Shop (Goblin Merchant / Arcane Vault).

### Milestone 3 — Polish, Audio & Maps
- Procedural/synthesized Warcraft-style unit voice acknowledgments & SFX, multiple skirmish maps, and a built-in Map Editor.

## 4. Technical Stack Options
Because Node/Python/Godot are not currently installed on this machine, we can go either of two routes:
1. **Browser RTS (HTML5 + Three.js 3D or Crisp 2.5D Canvas)** — Runs immediately in your browser with zero installs (or with Node/Vite installed via `winget` for TypeScript + clean bundling).
2. **Native Engine (Godot 4 via `winget`)** — Dedicated desktop RTS engine if you prefer a native Windows executable.
