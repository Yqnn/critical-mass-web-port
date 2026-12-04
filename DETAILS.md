# Critical Mass - details

Supplementary notes for the web port: rules and controls, development, build
setup, save/resume, accuracy notes, known divergences and full credits. See [PORTING.md](./PORTING.md)
for the 68K address map, A5 globals and function-level behaviour.

## Rules, opponents and options

**Critical Mass** is a turn-based board game for Mac OS Classic. You and the
computer take turns placing bombs on a 6 x 5 board. A square explodes when it
reaches critical mass: a corner holds one bomb safely (it explodes at two), an
edge square holds two (it explodes at three), and an inner square holds three
(it explodes at four). An exploding square throws one bomb to each orthogonal
neighbour, and those can explode in turn.

The original has no score and no high-score table. Its "score" is an internal
positional evaluation used by the computer player: corners are worth 3, edges
1, inner squares 0, with a bonus for the number of squares held. The port keeps
that evaluation exact and does not invent a player score.

The game has three opponents:

- **Not Too Good** - the computer only looks at its own immediate moves.
- **Not Too Bad** - it also considers your best reply.
- **Butt Kicker** - two more plies (your reply and its reply).

Options from the original Options menu are preserved: **Sound**, **Human Plays
First** and **Color** (color is off by default, so the game starts in the
original black-and-white mode). **Suggest Move** flashes the reply the
computer's search found for you. Undo restores the board saved before your last
move, even after the game has ended.

## Controls

Click or tap a square to place a bomb. Everything else is in the sidebar:
New Game, Undo and Suggest Move in the first section; Sound, Human Plays First,
Color and Level in the second; and About below them. On touch screens a bottom
bezel provides Undo and Menu; tap Menu to open the sidebar and tap the board to
close it. The port has no keyboard shortcuts.

## Development

```bash
npm install
npm run dev       # development server
npm run build     # tsc + Vite build into docs/ (committed)
npm run preview   # preview the built docs/
npm test          # Node logic tests (engine, explosions, AI, save format)
npm run test:e2e  # build + headless Chromium tests
```

The browser tests need Playwright's Chromium once:

```bash
npx playwright install chromium
```

The asset extractor is `tools/extract_assets.py`. It reads the original,
uncommitted resource fork (`Critical Mass ƒ/._Critical Mass`) and the
`resource_dasm` output (`Critical Mass.out/`) and writes `public/assets/` plus
the PWA icons. The original application, disassembly output and extracted
analysis are intentionally ignored by git; only the port's generated assets
are committed.

## PWA and docs

The build uses a **relative** Vite base so `docs/` works from any GitHub Pages
project path. `vite-plugin-pwa` precaches the JS, CSS, HTML, PNG, WAV, JSON and
TTF files. The compiled site is committed in `docs/`.

## Save / resume

The original had no persistence. The port saves a snapshot to `localStorage`
after moves and on page hide, restores it, and clears it when a game ends. This
is a port addition; the in-memory game still follows the original rules and
timing.

## Accuracy notes

- The game logic is a direct translation of the 68K CODE 5 routines: cell
  layout, thresholds, explosion generation order, owner overwrite semantics,
  winner check, positional evaluation, the three search depths, early exits,
  scan order/tie-breaking, Undo, New Game and the idle attract loop. See
  [PORTING.md](./PORTING.md) for the address map and A5 globals.
- The display is composed from the original **PICT 256-259** bomb pictures,
  using their original picture frames (22 x 22 color; 15 x 21 and 15 x 20
  monochrome), the original **CURS 128** "Bomb Site" cursor and its hotspot,
  and the original `snd ` resources (256, 266, 300, 400 and the 500-505
  explosion rotation).
- The classic Mac display curve (`out = 255 * (in/255) ^ 0.6776`) is applied
  once to the PICT-derived pixels. The application icon, favicon and PWA icons
  stay in display space.
- The original PICTs are opaque pictures, so there is no separate mask pass
  for the bombs; the cursor uses the CURS mask and the icon uses the ICN# mask.
- This release contains no `cicn`, `pltt` or `STR#` resources. The bombs are
  `PICT` 256-259, the pointer is `CURS` 128, the strings/menus live in `MENU`,
  `DITL`, `DLOG`, `ALRT` and `WIND`, and the window colours are in `wctb`. The
  port's runtime manifest records the decoded strings and geometry.
- The 6 x 5 board is stored transposed in the original: the outer loop is the
  six screen columns and the inner loop is the five screen rows. The port keeps
  that layout and scan order.
- The winner check requires a side to have **more than one** square
  (`winnerOf` / `export_18`), so a single square on an otherwise empty board is
  not a win. A cascade stops as soon as a winner is detected.
- A cell's owner is overwritten by the last exploding neighbour that reaches
  it in scan order; the port preserves that ordering, including the two-pass
  clear-then-distribute generation.
- An exploded square that receives **no** bombs during its generation becomes
  empty (owner 0). A square that receives a bomb earlier in the same generation
  keeps that bomb and the new owner. `0x00000BDC` is easy to miss, and it
  changes both the winner check and the AI evaluation.
- The idle attract loop advances the six-column outer counter first, so it
  flashes cells **left to right** before moving down a row (`export_13`).
- The computer's win jingle (`snd 400`, "Dragnet") plays when `export_23` finds
  a move whose search score is `+22222`, before the placement pulse.
- Undo restores the saved board without resetting the current player or the
  move-made flag, matching the original's `export_41`/`export_14` behaviour.

## Known divergences

These are intentional or environment-driven differences from the real Mac
application:

- **No window bezel.** The System 7 title bar, pinstripes, zoom box and window
  shadow are not drawn. The outer content margins are cropped as well, so the
  playfield is a plain 360 x 300 board that scales with the window.
- **No menu bar / no Quit.** The Mac menu bar is replaced by the requested
  right sidebar. `File > Quit` has no browser equivalent and is omitted; the
  Apple menu About item is the About button.
- **No keyboard shortcuts and no pause.** The port is pointer/touch only; the
  Pause command and overlay are removed.
- **Explosion cadence and flash.** The 68K explosion path has no explicit
  `Delay`; each generation was paced by the Window Manager update/redraw and
  the machine's speed. The port deliberately steps one cascade generation per
  45 ticks (about 750 ms) and shows a 45-tick inverted flash, so a cascade is
  a sequence of clearly visible explosions. In color mode the original inverts
  8-bit screen indices; the port inverts the composed RGB pixels, which can
  produce slightly different colors.
- **Cursor outside legal squares.** The original's "arrow" cursor buffer at
  A5-0x70 is zero-filled in the A5 world, so the game effectively hides the
  pointer off a playable square. The port uses the system cursor outside the
  playfield and the original bomb cursor over playable squares.
- **Sound gating.** The original's Undo and abort-alert sounds are not gated by
  the Sound option. The port mutes all sound effects, including those two, when
  Sound is off, because that is the documented meaning of the option.
- **Save/resume** is a port addition; the original has no persistence. There is
  no pause command.
- **Busy cursor.** During the search the port shows the browser's progress
  cursor in place of the original animated watch cursor.
- **Optional idle tune.** The original's idle loop can play `snd 404` as a
  "Cantina" interlude if that resource is added to the application. This
  release's resource fork does not contain `snd 404`, so the port does not
  ship or play it.
- **Edit menu.** The original Edit menu exposes Undo plus the standard
  TextEdit items, but the application never creates a TextEdit record, so the
  Cut/Copy/Paste/Clear/Select All items are inert. The port exposes the
  meaningful Undo command only.
- **Timing model.** The port uses a fixed 60 Hz simulation loop for the
  animation and AI pulse. The original's cascade/AI cadence is driven by the
  Mac event loop (`WaitNextEvent` / update events), so exact wall-clock timing
  can differ while the order of every game state transition is preserved.
- **Direct tap.** On touch screens a tap places a bomb directly; the original
  has no touch input and uses a pointer hover plus click. There is no separate
  mobile gameplay layout; a bottom bezel adds Undo and Menu access on touch
  screens.
- There is **no player score or high-score entry** to port: the original
  resource fork and CODE contain no score table, no name entry and no high-score
  persistence. The only "score" is `fn 0x0000C0`, the computer's positional
  evaluation, which is implemented exactly.

## Credits

| Asset | Author / source |
| --- | --- |
| Original game, design, code, graphics and sounds | Steve Budrys, Blind Squirrel Software, 1992 |
| Bomb PICTs, cursor, icon, `snd ` resources | Extracted from the original resource fork |
| Charcoal font | Classic Mac OS font, via the reference web ports |
| Shell and build conventions | [Tetris Max web port](https://github.com/Yqnn/tetris-max-web-port), [Jewelbox web port](https://github.com/Yqnn/jewelbox-web-port), [MozPong web port](https://github.com/Yqnn/mozpong-web-port) |
| 68K disassembly / resource extraction | `resource_dasm`, the skill's `resource_fork.py`, and the project-local extractor |

Critical Mass is freeware as released by its author. The original application
and its extracted resource fork are not included in this repository.
