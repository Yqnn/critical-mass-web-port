# Porting notes - Critical Mass (68K)

This document records the address map, A5 globals and behavioral details used
by the web port. Addresses are resource offsets in the `resource_dasm`
listings (`Critical Mass_CODE_N.txt`); they are not the runtime segment
addresses of the original application. The target is the 68K build (no PEF,
no PowerPC code).

## Inputs

- `/Critical Mass ƒ/._Critical Mass` - AppleDouble resource fork, 59 resources.
- `/Critical Mass.out/` - `resource_dasm` output (CODE_0..6, DATA_0,
  DREL_0, decoded BMP/WAV resources and dialog/menu templates).
- `/Critical Mass ƒ/Critical Mass.txt` - the author's notes and rules.

Resource types: `CODE` (7), `PICT` (256-259), `CURS` (128), `snd ` (256, 266,
300, 400, 500-505), `MENU` (256-260), `DLOG` (257), `DITL` (257, 258), `ALRT`
(258), `WIND` (256), `MBAR` (1), `SIZE`, `BNDL`, `FREF`, `vers`, `ICN#`,
`icl8`, `ics8`, `icl4`, `ics4`, `wctb`, `actb`, `dctb`, `ictb`, `DATA`,
`DREL`, `ZERO`, `Capp`, `MasS`.

## CODE resources

- **CODE 0** - application startup and the exported A5 jump table. `export_0`
  clears FPState and runs the `ZERO`/`DATA`/`DREL` A5-world initializer before
  `ExitToShell`. Exports 1-9 are the 68K SANE fixed-point helpers.
- **CODE 1** - SANE fixed-point multiply/divide helpers (not used by the game
  rules).
- **CODE 2** - event/menu dispatch, alert/modal helpers, menu item handlers,
  window update/activate/click trampolines.
- **CODE 3** - block move/compare/fill primitives (`export_67` is the
  `BlockMove`-style copy used by the board snapshot code).
- **CODE 4** - Toolbox shell: startup (`export_66`), main event loop,
  menu setup, window/dialog handling, About and abort alerts, quickdraw
  window decoration.
- **CODE 5** - **all game logic**: board setup, drawing, exploding, input
  hover, undo, the computer player.
- **CODE 6** - CPU/OS feature detection (`SysEnvirons`, `Gestalt`, trap
  dispatch) and the `STR#` resource reader.

## CODE 4 shell

| Address | Role |
| --- | --- |
| `0x000000` | `SetUpA5Features` - clears globals, calls `SysEnvirons`, checks Gestalt selectors (Color QuickDraw, FPU, 32-bit, TextEdit etc.). |
| `0x0000017C` | Process one event (menu/dialog/game window dispatch). |
| `0x000001F2` | keyDown handler; command-key menu equivalents via `MenuKey`. |
| `0x000002A8` | activate/deactivate event handler. |
| `0x0000030A` | grow-window handler. |
| `0x00000400` | drag-window handler. |
| `0x0000048E` | go-away handler (disabled in the window). |
| `0x000004D8` | click in the main window. |
| `0x0000052C` | update event: `BeginUpdate` -> `export_10` (redraw board) -> `DrawControls` -> `EndUpdate`. |
| `0x000005AE` | `export_66`: main entry - toolbox init, menus, window, new game. |
| `0x0000085E` | abort-game alert (`ALRT 258`), plays `snd 266`. |
| `0x00000B20` | dialog item setup helper. |
| `0x00000BCC` / `0x00000C8A` | center/move windows. |
| `0x00000CDE` | `export_54` stub. |
| `0x00000DFE` | About dialog update routine. |
| `0x00000E82` | About dialog modal loop (`DLOG 257`). |
| `0x00000FAE` | menu bar setup (`MBAR 1`, `MENU 256-260`). |
| `0x00001028` | Apple menu handler (About / desk accessories). |
| `0x00001094` | File menu handler (New Game / Quit). |
| `0x000010DE` | Edit menu handler (Undo / SystemEdit). |
| `0x00001152` | Options menu handler. |
| `0x0000119A` | Level menu handler. |
| `0x000011DC` | menu command dispatcher (menu IDs 0x100-0x104). |
| `0x00001340` | create/show the main window. |
| `0x00001444` | click handling in the main window. |

## CODE 5 game logic

| Address | Port name | Role |
| --- | --- | --- |
| `0x000000C0` | `evaluate` | positional evaluation (`fn 0x0000C0`). |
| `0x00000126` | `humanDeepReply` | 4th ply, minimising human reply; returns `-22222` immediately on a wipeout. |
| `0x000001B8` | `computerBestReply` | 3rd ply, maximising computer reply; returns `+22222` on a win. |
| `0x0000027C` | `humanBestReply` | 2nd ply, minimising human reply, records the suggestion at FA88/FA8A. |
| `0x00000348` | `chooseComputerMove` (`export_23`) | 1st ply move chooser; scans outer r (0-5) then inner c (0-4), strict improvement keeps the first best. |
| `0x00000478` | `export_22` | one-time game init: PICTs, sounds, cell rects, thresholds, default options. |
| `0x0000068A` | `saveBackup` | live board -> backup. |
| `0x000006D0` | `restoreBackup` (`export_14`) | backup -> live board (Undo). |
| `0x00000716` | `delayTicks` | `Delay` wrapper used by the pulse/idle loop. |
| `0x0000072A` | `invalidateCell` | `InvalRect` + redraw-pending flag. |
| `0x0000073E` | `updateLegalFlags` | marks empty / current-player cells. |
| `0x0000078C` | `export_15` | mouse hover, cursor and hover cell. |
| `0x00000822` | `clearBoard` (`export_16`) | clears counts, owners and critical flags. |
| `0x00000860` | `isCorner` | corner test. |
| `0x000008B2` | `isEdge` | edge test. |
| `0x000008E0` | `setThresholds` | 2/3/4 thresholds and 3/1/0 values. |
| `0x0000095A` | `pulseCell` | 3 x (count+1 / count) placement flash for the AI or a suggestion. |
| `0x000009DC` | `detectCriticals` (`export_17`) | winner short-circuit, then set per-cell critical flags. |
| `0x00000A20` | `clearCriticalCounts` | clear counts of flagged cells and invert their rects. |
| `0x00000A5C` | `explodeGeneration` (`export_19`) | clear counts, distribute one bomb per orthogonal neighbour in scan order, play the next 500-series sound. |
| `0x00000C16` | `winnerOf` (`export_18`) | needs more than one square on the surviving side. |
| `0x00000C72` | `commitMove` (`export_20`) | save backup for human moves, pulse AI moves, increment count, set owner, detect criticals. |
| `0x00000D18` | `export_21` | Suggest Move: pulse the stored suggestion as player 1. |
| `0x00000D50` | `choosePicture` | owner + color -> PICT 256/257/258/259. |
| `0x00000D8A` | `drawOne` | draw a single-bomb cell. |
| `0x00000DDC` | `drawTwo` | draw two bombs. |
| `0x00000E66` | `drawThree` | draw three bombs. |
| `0x00000F1E` | `drawFour` | draw four bombs. |
| `0x00001004` | `drawCell` | count -> erase/one/two/three/four. |
| `0x00001068` | `export_10` | full board redraw; caps display at four; plays the pending move sound. |
| `0x000010FA` | `export_11` | invalidate/redraw the window (color toggle, undo). |
| `0x00001138` | `export_12` | click: commit if a legal hover cell exists. |
| `0x00001144` | `export_13` | idle attract loop: invert a non-empty cell for 10 ticks, advancing the six-column (left-to-right) counter first. |

## A5 globals

| A5 offset | Absolute | Port name | Meaning |
| --- | --- | --- | --- |
| `-0x0E0C` | | `board` | 30 cells, 12 bytes each, `60*r + 12*c`. |
| `-0x0CA4` | | `backup` | board saved before the human move. |
| `-0x0B3C`, `-0x09D4`, `-0x086C`, `-0x0704` | | scratch boards | search snapshots for the deeper plies. |
| `-0x1034`, `-0x0F44` | | cell rects | QuickDraw rect arrays for the board and drawing. |
| `-0x0E50` | | bomb cursor | CURS 128 copy. |
| `-0x110C` | 0xEEF4 | PICT 259 | computer monochrome bomb. |
| `-0x1110` | 0xEEF0 | PICT 258 | human monochrome bomb. |
| `-0x1114` | 0xEEEC | PICT 257 | computer color bomb. |
| `-0x1118` | 0xEEE8 | PICT 256 | human color bomb. |
| `-0x1108`+ | | explosion sounds | `snd 500..505` handles. |
| `-0x1040` | 0xEFC0 | `snd 256` | undo ("bewitched"). |
| `-0x103C` | 0xEFC4 | `snd 300` | move click ("ping"). |
| `-0x1038` | 0xEFC8 | `snd 400` | AI win jingle ("Dragnet"). |
| `-0x0588` | 0xFA78 | `turn` | current player, 1 human / 2 computer. |
| `-0x0586` | 0xFA7A | `color` | Color option. |
| `-0x0584` | 0xFA7C | `sound` | Sound option. |
| `-0x0582` | 0xFA7E | `hoverValid` | pointer over a playable square. |
| `-0x0580` | 0xFA80 | `hoverC` | hover inner/vertical index 0-4. |
| `-0x057E` | 0xFA82 | `hoverR` | hover outer/horizontal index 0-5. |
| `-0x0578` | 0xFA88 | `suggestC` | suggested reply inner index. |
| `-0x0576` | 0xFA8A | `suggestR` | suggested reply outer index. |
| `-0x0574` | 0xFA8C | `pulseReps` | 3. |
| `-0x0572` | 0xFA8E | `pulseDelay` | 10 ticks. |
| `-0x0570` | 0xFA90 | `criticalExists` | any cell at critical mass. |
| `-0x056E` | 0xFA92 | `moveSoundPending` | play the move click. |
| `-0x056C` | 0xFA94 | | unused in port (menu redraw helper). |
| `-0x056A` | 0xFA96 | `searchQuiet` | suppress sounds/flashes while searching. |
| `-0x0568` | 0xFA98 | `running` | game in progress. |
| `-0x0566` | 0xFA9A | `abortConfirmed` | abort alert result. |
| `-0x0564` | 0xFA9C | `moveMade` | a placement is waiting for the turn switch. |
| `-0x0562` | 0xFA9E | `redrawPending` | window invalidation pending. |
| `-0x0560` | 0xFAA0 | `humanFirst` | Human Plays First option. |
| `-0x055E` | 0xFAA2 | `level` | 0 Not Too Good, 1 Not Too Bad, 2 Butt Kicker. |
| `-0x055C` | 0xFAA4 | `copyBytes` | 0x168 (board copy length). |
| `-0x055A` | 0xFAA6 | `explosionMode` | cascade in progress (set once). |
| `-0x0558` | 0xFAA8 | `idleCounter` | idle tick counter. |
| `-0x0556` | 0xFAAA | `explosionCount` | number of 500-series sounds minus one (6). |
| `-0x0554` | 0xFAAC | `explosionIndex` | rotating explosion sound index. |

## Cell record

```
+0x00 count       bombs in the square
+0x02 threshold   2 corner, 3 edge, 4 interior
+0x04 owner       0 empty, 1 human, 2 computer
+0x06 legal       empty or current player's square (recomputed)
+0x08 critical    count >= threshold (set by detectCriticals)
+0x0A value       3 corner, 1 edge, 0 interior (evaluation weight)
```

Board index: `r * 5 + c`, where `r` is the outer loop (screen column, 0-5)
and `c` the inner loop (screen row, 0-4). The display cell is at
`x = 10 + 60*r`, `y = 2 + 60*c` in the 382 x 304 content area. The port crops
the outer content margins and renders the 360 x 300 playfield itself. Cell
neighbours
are `(r+1,c)`, `(r-1,c)`, `(r,c+1)`, `(r,c-1)` in that order.

## Explosion generation

`export_19` is one generation. The 68K code has no explicit delay in this
path: the next generation waited for the Window Manager update/redraw. For the
port, one generation is one 45-tick step so the cascade remains clearly
stepped.

1. `fn 0xA20`: for every flagged cell, clear its count and (when sound is on
   and the search is not quiet) invert its rectangle.
2. Walk all flagged cells in scan order. For each, read its **current** owner
   and add one bomb of that owner to each orthogonal neighbour. After the
   distribution, if the current cell's count is 0, clear its owner
   (`0x00000BDC`). An exploded square that received nothing becomes empty; one
   that received a bomb earlier in the pass keeps the bomb and the new owner.
3. `export_17` recomputes flags. If the winner check fires, the scan is skipped
   and the cascade ends.

Because step 2 walks the same flagged set and owners can be overwritten during
the pass, a cell that receives bombs before its own turn distributes the new
owner. The port preserves this exact ordering.

## Computer player

`evaluate` (`fn 0xC0`):

```
score = sum(owner2.value) - sum(owner1.value)
      + (30 - count(owner1)) * 5 + count(owner2)
if count(owner1) == 0: score = +22222
if count(owner2) == 0: score = -22222
```

Depth conditions (all use the level at A5-0x055E):

```
chooseComputerMove (1 ply, max)   -> humanBestReply      if level > 0
humanBestReply     (2 ply, min)   -> computerBestReply   if level > 1
computerBestReply  (3 ply, max)   -> humanDeepReply      if level > 2
humanDeepReply     (4 ply, min)   -> stop
```

Early exits:

- max search: a candidate scoring `+22222` skips deeper search; a best of
  `+22222` returns/breaks.
- min search: a candidate scoring `+22222` skips deeper search; a best of
  `-22222` returns immediately.
- `humanBestReply` records the minimising reply in the global suggestion
  (FA88/FA8A). `chooseComputerMove` snapshots that global whenever it finds a
  strictly better computer move, and restores it at the end (this is the
  "Suggest Move" target).
- Ties keep the first move in the scan order (outer r 0..5, inner c 0..4).

## Tests

`tests/engine.test.ts` covers the board classification, thresholds, winner
rule, evaluation weights/sentinels, corner/cascade explosions, owner-overwrite
order, the winner short-circuit, the forced-win search at all three levels, the
search snapshot, New Game/Human Plays First, Undo and save round-trips.

`tests/e2e.mjs` boots the built site in headless Chromium and checks the
loading flash, mouse/touch placement, the computer reply, color pixels, level
selection, Suggest Move, Undo, the abort alert, About, save/restore, win
detection, the AI win jingle, explosion step timing, the PWA manifest, the
service worker and the precache.

## Open points / environment limits

The original could not be booted here, so the following were inferred from the
assembly and the two available Macintosh Repository screenshots:

- The exact wall-clock duration of the explosion inversion. The 68K path has
  no Delay; it waits for the Window Manager update/redraw. The port uses one
  45-tick step per generation and a 45-tick inverted flash so the cascade is
  clearly stepped on a modern machine.
- The original's blank arrow cursor buffer (the port keeps a usable cursor).
- The original's 8-bit palette index inversion in color mode (the port inverts
  RGB).
