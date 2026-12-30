"""Turn the generated sheets into heritage-plate pages and register them.

Usage:
  python tools/gx_sheets.py plan      # print the prompt for every sheet
  python tools/gx_sheets.py compose   # crop the original generated sheets into pages
  python tools/gx_sheets.py compose --source runtime/gx-art-v2 --full-grid
"""
import argparse
import json
import sys
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from gx_briefs import BRIEFS  # noqa: E402
from build_guangxi_catalog import build  # noqa: E402

RAW = ROOT / "runtime/gx-art"
PAGES = ROOT / "web/assets"
FIRST_PAGE = 29
CELL = 300
STYLE = ("自然光写实美食摄影，采用近距离俯拍或四分之三视角。暖米色背景，食物居中，四周留白。"
         "每组摆盘完整位于自己的格子内。格子之间无分隔线、无边框、无文字、无水印。")


def ordered():
    # The original sheet order includes the six customs now filed with festivals.
    dishes = {item["id"]: item for source in ("dishes", "food-customs")
              for item in json.loads((ROOT / f"data/{source}.json").read_text(encoding="utf-8"))}
    return [dishes[item["id"]] for item in build()]


def sheets():
    items = ordered()
    missing = [item["name"] for item in items if item["name"] not in BRIEFS]
    if missing:
        raise SystemExit("缺少视觉描述：" + "、".join(missing))
    return [items[index:index + 16] for index in range(0, len(items), 16)]


def plan():
    for number, group in enumerate(sheets()):
        lines = [f"{i + 1} {item['name']}（{BRIEFS[item['name']]}）" for i, item in enumerate(group)]
        lines.extend(f"{i + 1} 留空，仅保留米色底" for i in range(len(group), 16))
        print(f"===== SHEET {number} =====")
        print("一张正方形 4×4 网格图集，共 16 个等大的格子，按说明拍摄各格的广西地方美食。"
              "从左到右、从上到下依次为：" + "；".join(lines) + "。" + STYLE)
        print()


def lift_mark(cell):
    """The generator stamps light text over the last cell; repaint it with paper tone."""
    width, height = cell.size
    paper = cell.crop((4, 4, 26, 26)).resize((1, 1), Image.BOX).getpixel((0, 0))
    paper_lum = sum(paper) / 3
    region = cell.crop((int(width * .42), int(height * .73), width, height))
    pixels = region.load()
    for y in range(region.height):
        for x in range(region.width):
            red, green, blue = pixels[x, y]
            if (red + green + blue) / 3 > paper_lum + 4:
                pixels[x, y] = paper
    region = region.filter(ImageFilter.MedianFilter(5))
    cell.paste(region, (int(width * .42), int(height * .73)))
    return cell


def compose(source_dir=RAW, *, full_grid=False):
    groups = sheets()
    entries = {}
    for number, group in enumerate(groups):
        files = sorted(source_dir.glob(f"sheet-{number:02d}.*"))
        if len(files) != 1:
            raise SystemExit(f"找不到唯一的源图：{source_dir}/sheet-{number:02d}")
        source = files[0]
        sheet = Image.open(source).convert("RGB")
        if sheet.width != sheet.height:
            raise SystemExit(f"图集必须是一张正方形：{source}")
        columns = 4 if full_grid or len(group) > 9 else 3
        edges = [round(index * sheet.width / columns) for index in range(columns + 1)]
        # Trim narrow lines some contact sheets draw between otherwise aligned tiles.
        margin = round(sheet.width / columns * .02) if full_grid else 0
        page = Image.new("RGB", (CELL * 4, CELL * 4), (251, 246, 236))
        for index, item in enumerate(group):
            column, row = index % columns, index // columns
            box = (edges[column] + margin, edges[row] + margin,
                   edges[column + 1] - margin, edges[row + 1] - margin)
            cell = sheet.crop(box).resize((CELL, CELL), Image.LANCZOS)
            if not full_grid and index == len(group) - 1:
                cell = lift_mark(cell)
            page.paste(cell, ((index % 4) * CELL, (index // 4) * CELL))
            entries[item["id"]] = [FIRST_PAGE + number, index, item["name"]]
        target = PAGES / f"heritage-plate-{FIRST_PAGE + number}.webp"
        page.save(target, "WEBP", quality=88, method=6)
        print("写出", target.name)
    print(json.dumps(entries, ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("plan", "compose"))
    parser.add_argument("--source", type=Path, default=RAW)
    parser.add_argument("--full-grid", action="store_true", help="所有源图固定使用 4×4 网格")
    args = parser.parse_args()
    if args.command == "plan":
        plan()
    else:
        compose(args.source, full_grid=args.full_grid)
