#!/usr/bin/env python3
"""Build the Critical Mass web assets from the original resource fork.

Inputs (not committed):
  - "Critical Mass ƒ/._Critical Mass"  (AppleDouble resource fork)
  - "Critical Mass.out/*.bmp"          (resource_dasm PICT/cursor/icon dumps)

Outputs:
  - public/assets/pict/*.png           (bomb pictures, Mac display gamma applied)
  - public/assets/icons/icon-128.png   (original application icon, no gamma)
  - public/assets/snd/*.wav            (16-bit PCM, original sample rate)
  - public/assets/manifest.json        (runtime manifest)
  - public/favicon.png, public/pwa-*.png

Only standard-library Python is used.
"""
from __future__ import annotations

import json
import struct
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FORK_CANDIDATES = [
    ROOT / "Critical Mass ƒ" / "._Critical Mass",
    ROOT / "Critical Mass ƒ" / "Critical Mass" / "..namedfork" / "rsrc",
]
OUT_DIR = ROOT / "Critical Mass.out"
PUBLIC = ROOT / "public"
ASSETS = PUBLIC / "assets"

# Recovered classic-Mac display curve used by the reference ports.
GAMMA = 0.6776

# Original icon: blue bomb with a drop shadow. The Mac icon mask marks the
# bomb + shadow; everything else is transparent.
ICON_ID = 128


def gamma8(v: int) -> int:
    return max(0, min(255, round(255.0 * ((v / 255.0) ** GAMMA))))


def read_resource_fork() -> bytes:
    for path in FORK_CANDIDATES:
        if not path.exists():
            continue
        data = path.read_bytes()
        if data[:4] == b"\x00\x05\x16\x07":  # AppleDouble
            count = struct.unpack(">H", data[24:26])[0]
            for i in range(count):
                entry_id, off, length = struct.unpack(
                    ">III", data[26 + i * 12 : 38 + i * 12]
                )
                if entry_id == 2:
                    return data[off : off + length]
            raise SystemExit("AppleDouble file has no resource fork entry")
        return data
    raise SystemExit(
        "Could not find the original resource fork. Pass the project root with "
        "the 'Critical Mass ƒ' directory present."
    )


def parse_resources(fork: bytes) -> dict[tuple[str, int], bytes]:
    data_off, map_off, data_len, map_len = struct.unpack(">IIII", fork[:16])
    type_list_off = map_off + struct.unpack(">H", fork[map_off + 24 : map_off + 26])[0]
    name_list_off = map_off + struct.unpack(">H", fork[map_off + 26 : map_off + 28])[0]
    out: dict[tuple[str, int], bytes] = {}
    n_types = struct.unpack(">H", fork[type_list_off : type_list_off + 2])[0] + 1
    pos = type_list_off + 2
    for _ in range(n_types):
        res_type = fork[pos : pos + 4].decode("mac_roman")
        n_res = struct.unpack(">H", fork[pos + 4 : pos + 6])[0] + 1
        ref_off = struct.unpack(">H", fork[pos + 6 : pos + 8])[0]
        ref_pos = type_list_off + ref_off
        for _ in range(n_res):
            res_id, name_off, attr_data = struct.unpack(
                ">hHI", fork[ref_pos : ref_pos + 8]
            )
            res_off = data_off + (attr_data & 0x00FFFFFF)
            res_len = struct.unpack(">I", fork[res_off : res_off + 4])[0]
            out[(res_type, res_id)] = fork[res_off + 4 : res_off + 4 + res_len]
            ref_pos += 12
        pos += 8
    return out


def read_bmp(path: Path) -> tuple[int, int, list[tuple[int, int, int, int]]]:
    data = path.read_bytes()
    if data[:2] != b"BM":
        raise SystemExit(f"{path} is not a BMP")
    pixel_off = struct.unpack("<I", data[10:14])[0]
    header_size = struct.unpack("<I", data[14:18])[0]
    width, height = struct.unpack("<ii", data[18:26])
    bpp = struct.unpack("<H", data[28:30])[0]
    flip = height > 0
    h = abs(height)
    pixels: list[tuple[int, int, int, int]] = []
    if bpp == 32:
        for y in range(h):
            sy = h - 1 - y if flip else y
            row = data[pixel_off + sy * width * 4 : pixel_off + (sy + 1) * width * 4]
            for x in range(width):
                b, g, r, a = row[x * 4 : x * 4 + 4]
                pixels.append((r, g, b, a))
    elif bpp == 24:
        stride = ((width * 3 + 3) // 4) * 4
        for y in range(h):
            sy = h - 1 - y if flip else y
            row = data[pixel_off + sy * stride : pixel_off + (sy + 1) * stride]
            for x in range(width):
                b, g, r = row[x * 3 : x * 3 + 3]
                pixels.append((r, g, b, 255))
    else:
        raise SystemExit(f"unsupported BMP depth {bpp} in {path}")
    return width, h, pixels


def write_png(
    path: Path, width: int, height: int, pixels: list[tuple[int, int, int, int]]
) -> None:
    def chunk(tag: bytes, body: bytes) -> bytes:
        return (
            struct.pack(">I", len(body))
            + tag
            + body
            + struct.pack(">I", zlib.crc32(tag + body) & 0xFFFFFFFF)
        )

    raw = bytearray()
    for y in range(height):
        raw.append(0)
        for x in range(width):
            r, g, b, a = pixels[y * width + x]
            raw += bytes((r, g, b, a))
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    png += chunk(b"IEND", b"")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png)


def pict_frame(resource: bytes) -> tuple[int, int, int, int]:
    # Resource payload starts with a 2-byte length word, then the picFrame.
    top, left, bottom, right = struct.unpack(">hhhh", resource[2:10])
    return left, top, right - left, bottom - top


def build_picts() -> dict[str, dict]:
    manifest: dict[str, dict] = {}
    names = {256: "human-color", 257: "computer-color", 258: "human-mono", 259: "computer-mono"}
    for res_id, name in names.items():
        bmp = OUT_DIR / f"Critical Mass_PICT_{res_id}_Picture.bmp"
        w, h, pixels = read_bmp(bmp)
        out: list[tuple[int, int, int, int]] = []
        for r, g, b, a in pixels:
            out.append((gamma8(r), gamma8(g), gamma8(b), 255))
        path = ASSETS / "pict" / f"{res_id}.png"
        write_png(path, w, h, out)
        left, top, _, _ = pict_frame(
            parse_resources(read_resource_fork())[("PICT", res_id)]
        )
        manifest[str(res_id)] = {
            "file": f"assets/pict/{res_id}.png",
            "name": name,
            "width": w,
            "height": h,
            "frameLeft": left,
            "frameTop": top,
        }
    return manifest


def build_cursor() -> dict:
    resources = parse_resources(read_resource_fork())
    raw = resources[("CURS", ICON_ID)]
    if len(raw) != 68:
        raise SystemExit(f"unexpected CURS length {len(raw)}")
    data, mask = raw[0:32], raw[32:64]
    hot_v, hot_h = struct.unpack(">hh", raw[64:68])
    pixels: list[tuple[int, int, int, int]] = []
    for y in range(16):
        for x in range(16):
            m = (mask[y * 2 + x // 8] >> (7 - x % 8)) & 1
            d = (data[y * 2 + x // 8] >> (7 - x % 8)) & 1
            if not m:
                pixels.append((0, 0, 0, 0))
            elif d:
                pixels.append((0, 0, 0, 255))
            else:
                pixels.append((255, 255, 255, 255))
    path = ASSETS / "cursor-bomb.png"
    write_png(path, 16, 16, pixels)
    return {"file": "assets/cursor-bomb.png", "hotspotX": hot_h, "hotspotY": hot_v}


def build_icon() -> None:
    bmp = OUT_DIR / "Critical Mass_icl8_128_Application color icon.bmp"
    w, h, pixels = read_bmp(bmp)
    # ICN# 128: 128 bytes of 1-bit data followed by a 128-byte mask.
    bw = parse_resources(read_resource_fork())[("ICN#", ICON_ID)]
    mask = bw[128:256]
    out: list[tuple[int, int, int, int]] = []
    for y in range(h):
        for x in range(w):
            r, g, b, a = pixels[y * w + x]
            m = (mask[y * 4 + x // 8] >> (7 - x % 8)) & 1
            out.append((r, g, b, 255 if m else 0))
    write_png(ASSETS / "icons" / "icon-128.png", w, h, out)
    write_png(PUBLIC / "favicon.png", w, h, out)

    # PWA icons: original icon at 80%, nearest-neighbour, white canvas.
    for size in (192, 512):
        target = round(size * 0.8)
        canvas = [(255, 255, 255, 255)] * (size * size)
        for y in range(target):
            sy = min(h - 1, y * h // target)
            for x in range(target):
                sx = min(w - 1, x * w // target)
                r, g, b, a = out[sy * w + sx]
                if a == 0:
                    continue
                cx = (size - target) // 2 + x
                cy = (size - target) // 2 + y
                canvas[cy * size + cx] = (r, g, b, 255)
        write_png(PUBLIC / f"pwa-{size}x{size}.png", size, size, canvas)


def build_sounds() -> dict[str, str]:
    resources = parse_resources(read_resource_fork())
    out_manifest: dict[str, str] = {}
    bmp_dir = OUT_DIR
    for res_type, res_id in sorted(resources):
        if res_type != "snd ":
            continue
        matches = list(bmp_dir.glob(f"Critical Mass_snd_{res_id}_*.wav"))
        if not matches:
            continue
        raw = matches[0].read_bytes()
        # Parse the WAV chunks; resource_dasm writes IEEE float32 mono.
        pos = 12
        fmt = None
        data = None
        while pos + 8 <= len(raw):
            tag = raw[pos : pos + 4]
            size = struct.unpack("<I", raw[pos + 4 : pos + 8])[0]
            body = raw[pos + 8 : pos + 8 + size]
            if tag == b"fmt ":
                fmt = body
            elif tag == b"data":
                data = body
            pos += 8 + size + (size & 1)
        if fmt is None or data is None:
            continue
        tag_format, channels, rate, _byte_rate, _align, bits = struct.unpack(
            "<HHIIHH", fmt[:16]
        )
        if tag_format == 3 and bits == 32:
            count = len(data) // 4
            samples = struct.unpack(f"<{count}f", data[: count * 4])
            pcm = bytearray()
            for s in samples:
                v = int(round(max(-1.0, min(1.0, s)) * 32767.0))
                pcm += struct.pack("<h", v)
            out_bytes = (
                b"RIFF"
                + struct.pack("<I", 36 + len(pcm))
                + b"WAVEfmt "
                + struct.pack("<IHHIIHH", 16, 1, channels, rate, rate * channels * 2, channels * 2, 16)
                + b"data"
                + struct.pack("<I", len(pcm))
                + bytes(pcm)
            )
        elif tag_format == 1 and bits == 16:
            out_bytes = raw
        else:
            raise SystemExit(f"unsupported sound format {tag_format}/{bits} for {res_id}")
        dest = ASSETS / "snd" / f"{res_id}.wav"
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(out_bytes)
        out_manifest[str(res_id)] = f"assets/snd/{res_id}.wav"
    return out_manifest


def build_manifest(picts: dict, cursor: dict, sounds: dict[str, str]) -> None:
    manifest = {
        "game": {
            "title": "Critical Mass",
            "version": "1.0",
            "author": "Steve Budrys",
            "publisher": "Blind Squirrel Software",
            "year": 1992,
        },
        "window": {
            "contentWidth": 382,
            "contentHeight": 304,
            "titleHeight": 20,
        },
        "board": {
            "rows": 6,
            "cols": 5,
            "cellWidth": 60,
            "cellHeight": 60,
            "originX": 10,
            "originY": 2,
        },
        "thresholds": {"corner": 2, "edge": 3, "interior": 4},
        "values": {"corner": 3, "edge": 1, "interior": 0},
        "ai": {
            "win": 22222,
            "loss": -22222,
            "levels": [
                {"index": 0, "name": "Not Too Good"},
                {"index": 1, "name": "Not Too Bad"},
                {"index": 2, "name": "Butt Kicker"},
            ],
        },
        "pict": picts,
        "cursor": cursor,
        "snd": sounds,
        "sounds": {
            "move": 300,
            "undo": 256,
            "win": 400,
            "alert": 266,
            "explosions": [500, 501, 502, 503, 504, 505],
        },
        "menus": {
            "file": [
                {"title": "New Game", "key": "N"},
                {"title": "Quit", "key": "Q"},
            ],
            "edit": [
                {"title": "Undo", "key": "Z"},
            ],
            "options": [
                {"title": "Sound", "key": "H", "checked": True},
                {"title": "Human Plays First", "key": "", "checked": True},
                {"title": "Color", "key": "K", "checked": False},
                {"title": "Suggest Move", "key": "M"},
            ],
            "level": ["Not Too Good", "Not Too Bad", "Butt Kicker"],
        },
        "dialogs": {
            "about": {
                "title": "About",
                "text": [
                    "Critical Mass",
                    "by Steve Budrys",
                    "\u00a91992 Blind Squirrel Software",
                    "",
                    "GEnie: S.BUDRYS",
                    "CompuServe: 73777,611",
                ],
            },
            "abort": {
                "text": "Abort the current game?",
                "cancel": "Cancel",
                "ok": "OK",
            },
        },
    }
    (ASSETS / "manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )


def main() -> int:
    if not (ROOT / "Critical Mass.out").exists():
        raise SystemExit("Critical Mass.out is required (resource_dasm output)")
    (ASSETS / "pict").mkdir(parents=True, exist_ok=True)
    (ASSETS / "snd").mkdir(parents=True, exist_ok=True)
    (ASSETS / "icons").mkdir(parents=True, exist_ok=True)

    picts = build_picts()
    cursor = build_cursor()
    build_icon()
    sounds = build_sounds()
    build_manifest(picts, cursor, sounds)
    print(f"assets written to {ASSETS}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
