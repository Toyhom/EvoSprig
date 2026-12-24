"""Deterministic 3D blockout previs and keyframe renderer for Film Studio.

Generates neutral architectural white-box blockout previews and lit render frames
locally on CPU so the full workflow can run and replay without external GPU clusters.
Replace `assets/final-cut.mp4` with any 16:9 film to preview custom outputs in Studio.
"""

from __future__ import annotations

import hashlib
import shutil
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ASSETS_DIR = Path(__file__).with_name("assets")


def _font(size: int):
    for candidate in (
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ):
        if Path(candidate).exists():
            try:
                return ImageFont.truetype(candidate, size=size)
            except OSError:
                continue
    return ImageFont.load_default(size=size)


def render_blockout_previs(
    output: Path,
    *,
    title: str = "MAIN TOWER · 3D WHITE-BOX BLOCKOUT",
    caption: str = "Modeler layout · 7-bay tower · 12m camera clearance",
) -> str:
    """Render a crisp 1280x720 3D clay white-box previsualization matching final render framing."""
    output.parent.mkdir(parents=True, exist_ok=True)
    w, h = 1280, 720
    img = Image.new("RGB", (w, h), "#d6d9de")
    draw = ImageDraw.Draw(img)

    # Neutral matte 3D viewport sky gradient
    for y in range(0, 440, 4):
        ratio = y / 440
        shade = int(218 - 18 * ratio)
        draw.rectangle((0, y, w, y + 4), fill=(shade, shade + 2, shade + 5))

    # Perspective ground & water plane
    draw.rectangle((0, 440, w, h), fill="#c7ccd3")
    vanish_x, vanish_y = w // 2, 440
    # Perspective depth rays
    for gx in range(-960, w + 961, 120):
        draw.line((vanish_x, vanish_y, gx, h), fill="#b3bac3", width=1)
    # Horizontal foreshortened grid lines
    for step in (6, 16, 30, 48, 72, 102, 140, 188, 244):
        gy = 440 + step
        if gy < h:
            draw.line((0, gy, w, gy), fill="#b3bac3", width=1)
    draw.line((0, 440, w, 440), fill="#8e97a3", width=2)

    def draw_clay_box(x0: int, y0: int, x1: int, y1: int, depth: int = 16, front: str = "#eceef1", side: str = "#cfd4dc"):
        # Side extrusion (3D clay bevel)
        draw.polygon(
            [(x1, y0), (x1 + depth, y0 + depth // 2), (x1 + depth, y1), (x1, y1)],
            fill=side,
            outline="#6b7480",
        )
        # Front face
        draw.rectangle((x0, y0, x1, y1), fill=front, outline="#59626e", width=2)

    # Distant skyline white-box volumes
    for bx, bw, bh in (
        (60, 74, 120), (150, 92, 165), (265, 68, 110),
        (910, 82, 145), (1010, 110, 190), (1140, 86, 130),
    ):
        draw_clay_box(bx, 440 - bh, bx + bw, 440, depth=12, front="#dfe3e8", side="#c4cbd4")

    # Hero landmark tower clay blockout (exact 7-bay proportions matching Take 2)
    tower_w, tower_h = 216, 285
    tx = (w - tower_w) // 2
    ty = 440 - tower_h
    draw_clay_box(tx, ty, tx + tower_w, 440, depth=24, front="#f4f5f7", side="#d4d9e0")

    # Structural wireframe bay grid (7 columns x 9 floors)
    cols, rows = 7, 9
    pad_x, pad_y = 18, 22
    cw = (tower_w - pad_x * 2) / cols
    ch = (tower_h - pad_y * 2) / rows
    for c in range(cols + 1):
        lx = int(tx + pad_x + c * cw)
        draw.line((lx, ty + pad_y, lx, 440 - pad_y), fill="#9aa3af", width=1)
    for r in range(rows + 1):
        ly = int(ty + pad_y + r * ch)
        draw.line((tx + pad_x, ly, tx + tower_w - pad_x, ly), fill="#9aa3af", width=1)

    # Tiered crown & spire blockout
    crown_w = int(tower_w * 0.56)
    cx0 = (w - crown_w) // 2
    draw_clay_box(cx0, ty - 38, cx0 + crown_w, ty, depth=14, front="#eceef1", side="#cbd1da")
    spire_top = ty - 108
    draw.line((w // 2, ty - 38, w // 2, spire_top), fill="#4a535e", width=3)
    draw.ellipse((w // 2 - 5, spire_top - 5, w // 2 + 5, spire_top + 5), fill="#1f6f54", outline="#2e3742", width=1)

    # Cross-river truss bridge clay spans
    bridge_y = 408
    draw_clay_box(140, bridge_y, 505, bridge_y + 28, depth=10, front="#e8ebef", side="#c7cdd6")
    draw_clay_box(775, bridge_y, 1140, bridge_y + 28, depth=10, front="#e8ebef", side="#c7cdd6")
    for step in range(150, 476, 28):
        draw.line((step, bridge_y, step + 14, bridge_y + 28), fill="#7c8591", width=1)
        draw.line((step + 14, bridge_y + 28, step + 28, bridge_y), fill="#7c8591", width=1)
    for step in range(785, 1112, 28):
        draw.line((step, bridge_y, step + 14, bridge_y + 28), fill="#7c8591", width=1)
        draw.line((step + 14, bridge_y + 28, step + 28, bridge_y), fill="#7c8591", width=1)

    # Camera spline path & frustum cone (restrained pine green accent)
    cam_pts = [(190, 565), (340, 515), (485, 488), (640, 492), (825, 512), (995, 558)]
    for i in range(len(cam_pts) - 1):
        draw.line((cam_pts[i], cam_pts[i + 1]), fill="#1f6f54", width=3)
    for idx, (px, py) in enumerate(cam_pts):
        draw.ellipse((px - 5, py - 5, px + 5, py + 5), fill="#ffffff", outline="#1f6f54", width=2)
        if idx in {0, 3, 5}:
            draw.text((px - 18, py + 10), f"CAM-{idx + 1}", font=_font(12), fill="#1f6f54")
    # Frustum guide from CAM-4 pointing at main tower
    draw.line((640, 492, tx, ty + 30), fill="#1f6f54", width=1)
    draw.line((640, 492, tx + tower_w, ty + 30), fill="#1f6f54", width=1)

    # Architectural dimension callouts
    dim_x = tx - 28
    draw.line((dim_x, spire_top, dim_x, 440), fill="#59626e", width=1)
    draw.line((dim_x - 6, spire_top, dim_x + 6, spire_top), fill="#59626e", width=1)
    draw.line((dim_x - 6, 440, dim_x + 6, 440), fill="#59626e", width=1)
    draw.text((dim_x - 52, (spire_top + 440) // 2 - 8), "116m", font=_font(14), fill="#333c47")

    # Top-left 3D viewport mode pill
    draw.rounded_rectangle((36, 32, 372, 72), radius=8, fill="#f6f7f8", outline="#9ba4b0", width=1)
    draw.ellipse((50, 47, 60, 57), fill="#1f6f54")
    draw.text((70, 43), "3D PREVIS · WHITE-BOX BLOCKOUT", font=_font(15), fill="#18181b")

    # Bottom-left layout info pill
    draw.rounded_rectangle((56, 594, 576, 668), radius=10, fill="#f4f5f7", outline="#9ba4b0", width=1)
    draw.text((74, 608), title, font=_font(18), fill="#18181b")
    draw.text((74, 636), caption, font=_font(13), fill="#52525b")

    # Bottom-right viewport XYZ axis gizmo
    ox, oy = 1190, 628
    draw.line((ox, oy, ox + 36, oy), fill="#52525b", width=2)
    draw.line((ox, oy, ox, oy - 36), fill="#1f6f54", width=2)
    draw.line((ox, oy, ox - 24, oy + 20), fill="#71717a", width=2)
    draw.text((ox + 40, oy - 7), "X", font=_font(12), fill="#52525b")
    draw.text((ox - 4, oy - 52), "Z", font=_font(12), fill="#1f6f54")
    draw.text((ox - 36, oy + 16), "Y", font=_font(12), fill="#71717a")

    img.save(output, format="PNG")
    return hashlib.sha256(output.read_bytes()).hexdigest()


def render_keyframe(
    output: Path,
    *,
    take: int,
    title: str,
    caption: str,
    revised: bool,
) -> str:
    """Render a crisp 1280x720 lit architectural frame showing Take 1 vs Take 2 calibration."""
    output.parent.mkdir(parents=True, exist_ok=True)
    w, h = 1280, 720
    img = Image.new("RGB", (w, h), "#111418" if revised else "#16181d")
    draw = ImageDraw.Draw(img)

    # Architectural dusk sky gradient bands
    for y in range(0, 440, 4):
        ratio = y / 440
        if revised:
            r = int(20 + 28 * ratio)
            g = int(28 + 34 * ratio)
            b = int(34 + 32 * ratio)
        else:
            r = int(26 + 20 * ratio)
            g = int(28 + 20 * ratio)
            b = int(34 + 18 * ratio)
        draw.rectangle((0, y, w, y + 4), fill=(r, g, b))

    # Horizon & river water band
    draw.rectangle((0, 440, w, h), fill="#142329" if revised else "#1b2028")
    for x in range(0, w, 64):
        draw.line((x, 440, x, h), fill="#1b3038" if revised else "#222832", width=1)
    for y in range(440, h, 36):
        draw.line((0, y, w, y), fill="#1c333c" if revised else "#242a34", width=1)

    # Distant skyline silhouettes
    for bx, bw, bh in (
        (60, 74, 120), (150, 92, 165), (265, 68, 110),
        (910, 82, 145), (1010, 110, 190), (1140, 86, 130),
    ):
        draw.rectangle((bx, 440 - bh, bx + bw, 440), fill="#1f252d", outline="#2e3742", width=1)

    # Hero landmark tower (Take 1 intentionally +8% wide & shorter spire; Take 2 matches blockout)
    tower_w = 216 if revised else 242
    tower_h = 285 if revised else 264
    tx = (w - tower_w) // 2
    ty = 440 - tower_h
    draw.rectangle((tx, ty, tx + tower_w, 440), fill="#e6e5df", outline="#a8a79f", width=2)
    cols = 7 if revised else 6
    rows = 9
    pad_x, pad_y = 18, 22
    cw = (tower_w - pad_x * 2) / cols
    ch = (tower_h - pad_y * 2) / rows
    for row in range(rows):
        for col in range(cols):
            wx0 = int(tx + pad_x + col * cw + 3)
            wy0 = int(ty + pad_y + row * ch + 3)
            wx1 = int(tx + pad_x + (col + 1) * cw - 3)
            wy1 = int(ty + pad_y + (row + 1) * ch - 4)
            lit = revised and ((row + col) % 5 == 0)
            fill = "#92c4b0" if lit else "#2f3d47"
            draw.rectangle((wx0, wy0, wx1, wy1), fill=fill)

    # Tiered crown & spire
    crown_w = int(tower_w * 0.56)
    cx0 = (w - crown_w) // 2
    draw.rectangle((cx0, ty - 38, cx0 + crown_w, ty), fill="#d8d7d0", outline="#9c9b93", width=2)
    spire_top = ty - (108 if revised else 78)
    draw.line((w // 2, ty - 38, w // 2, spire_top), fill="#f2f2ef", width=4)
    draw.ellipse((w // 2 - 7, spire_top - 7, w // 2 + 7, spire_top + 7), fill="#3ba57e" if revised else "#d99b38")

    # Cross-river truss bridge & corridor
    bridge_y = 408
    draw.rectangle((140, bridge_y, 505, bridge_y + 28), fill="#d9d8d2", outline="#8c8c84", width=2)
    draw.rectangle((775, bridge_y, 1140, bridge_y + 28), fill="#d9d8d2", outline="#8c8c84", width=2)
    for step in range(150, 476, 28):
        draw.line((step, bridge_y, step + 14, bridge_y + 28), fill="#6c757d", width=2)
        draw.line((step + 14, bridge_y + 28, step + 28, bridge_y), fill="#6c757d", width=2)
    for step in range(785, 1112, 28):
        draw.line((step, bridge_y, step + 14, bridge_y + 28), fill="#6c757d", width=2)
        draw.line((step + 14, bridge_y + 28, step + 28, bridge_y), fill="#6c757d", width=2)

    # Planar water reflections (missing in Take 1, calibrated in Take 2)
    if revised:
        for ry in range(448, 632, 8):
            alpha_mix = max(0, 1 - (ry - 448) / 190)
            shade = int(34 + 62 * alpha_mix)
            wobble = (ry % 16) - 8
            draw.rectangle(
                (tx + 10 + wobble // 2, ry, tx + tower_w - 10 + wobble // 2, ry + 4),
                fill=(shade, shade + 24, shade + 20),
            )
        for ry in range(452, 512, 10):
            draw.rectangle((155, ry, 495, ry + 3), fill="#2c494d")
            draw.rectangle((785, ry, 1125, ry + 3), fill="#2c494d")

    # Alignment review markers
    if not revised:
        draw.rectangle((tx - 4, ty - 4, tx + tower_w + 4, 444), outline="#e5a93c", width=3)
        draw.line((tx, ty - 20, tx + tower_w, ty - 20), fill="#e5a93c", width=2)
        draw.rectangle((tx + tower_w + 14, ty + 16, tx + tower_w + 250, ty + 68), fill="#2b2112", outline="#e5a93c", width=1)
        draw.text((tx + tower_w + 26, ty + 28), "WIDTH DRIFT +8%", font=_font(16), fill="#f5c66c")
        draw.text((tx + tower_w + 26, ty + 48), "SPIRE RATIO LOW", font=_font(13), fill="#d4b170")
    else:
        for px, py in (
            (tx, ty), (tx + tower_w, ty), (w // 2, spire_top),
            (tx, 440), (tx + tower_w, 440), (320, bridge_y), (960, bridge_y),
        ):
            draw.ellipse((px - 5, py - 5, px + 5, py + 5), fill="#1f6f54", outline="#86efac", width=2)

    # Safe-zone HUD bar (bottom-left)
    hud_x, hud_y = (56, 586) if revised else (24, 624)
    hud_w, hud_h = 520, 82
    draw.rounded_rectangle(
        (hud_x, hud_y, hud_x + hud_w, hud_y + hud_h),
        radius=10,
        fill="#101215",
        outline="#3ba57e" if revised else "#e5a93c",
        width=2,
    )
    draw.rounded_rectangle((hud_x + 14, hud_y + 14, hud_x + 76, hud_y + 68), radius=6, fill="#192127", outline="#33414a", width=1)
    draw.line((hud_x + 20, hud_y + 42, hud_x + 70, hud_y + 42), fill="#3ba57e", width=3)
    draw.ellipse((hud_x + 41, hud_y + 30, hud_x + 49, hud_y + 38), fill="#f4f4f5")
    draw.text((hud_x + 92, hud_y + 16), title, font=_font(20), fill="#f4f4f5")
    draw.text((hud_x + 92, hud_y + 46), caption, font=_font(14), fill="#9ae6c5" if revised else "#f5c66c")

    # Top-right take status pill
    badge_text = f"TAKE {take} · APPROVED (0.92)" if revised else f"TAKE {take} · REVISION REQUESTED (0.64)"
    bw = 336 if not revised else 274
    draw.rounded_rectangle(
        (w - bw - 40, 32, w - 40, 72),
        radius=8,
        fill="#101215",
        outline="#3ba57e" if revised else "#e5a93c",
        width=2,
    )
    draw.text((w - bw - 24, 43), badge_text, font=_font(15), fill="#86efac" if revised else "#f5c66c")

    img.save(output, format="PNG")
    return hashlib.sha256(output.read_bytes()).hexdigest()


def ensure_demo_assets(target_dir: Path | None = None) -> dict[str, Path]:
    """Ensure local 3D blockout previs, render frames, and sample MP4 exist inside assets/."""
    dest = target_dir or ASSETS_DIR
    dest.mkdir(parents=True, exist_ok=True)
    previs = dest / "previs-blockout.png"
    take1 = dest / "take1-frame.png"
    take2 = dest / "take2-frame.png"
    poster = dest / "poster.png"
    film = dest / "final-cut.mp4"

    paths = {"previs": previs, "take1": take1, "take2": take2, "poster": poster, "film": film}
    if all(p.is_file() and p.stat().st_size > 0 for p in paths.values()):
        return paths

    if not (previs.is_file() and previs.stat().st_size > 0):
        render_blockout_previs(
            previs,
            title="MAIN TOWER · 3D WHITE-BOX BLOCKOUT",
            caption="Modeler clay staging · 7-bay tower · 12m camera clearance",
        )
    if not (take1.is_file() and take1.stat().st_size > 0):
        render_keyframe(
            take1,
            take=1,
            title="MAIN TOWER · WATERFRONT CAMPUS",
            caption="Draft render · width +8% · missing bridge reflection",
            revised=False,
        )
    if not (take2.is_file() and take2.stat().st_size > 0):
        render_keyframe(
            take2,
            take=2,
            title="MAIN TOWER · WATERFRONT CAMPUS",
            caption="Calibrated ratio · planar reflections · safe-zone HUD",
            revised=True,
        )
    if not (poster.is_file() and poster.stat().st_size > 0):
        shutil.copy2(take2, poster)

    if not (film.is_file() and film.stat().st_size > 0):
        fallback = Path(__file__).resolve().parents[1] / "video-studio" / "assets" / "evosprig.mp4"
        if fallback.exists():
            shutil.copy2(fallback, film)
    return paths


if __name__ == "__main__":
    paths = ensure_demo_assets()
    for name, path in paths.items():
        print(f"{name}: {path} ({path.stat().st_size if path.exists() else 0} bytes)")
