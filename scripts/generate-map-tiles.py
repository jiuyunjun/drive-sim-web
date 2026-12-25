"""Cut each course map into tiles so the simulator only loads the part near the vehicle.

For every map in public/assets/maps/index.json this writes
  maps/tiles/<name>/overview.webp   the whole map, 2048 px wide
  maps/tiles/<name>/<col>_<row>.webp  full-resolution tiles with a shared border
and records the grid as "tiles" in maps/<name>.json. Needs Pillow: pip install pillow.
Maps that already have tiles are skipped; pass --force to rebuild them.
"""

import json
import os
import shutil
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image

MAPS = Path(__file__).resolve().parent.parent / "public" / "assets" / "maps"
SIZE = 1024
# Neighbouring tiles repeat these pixels, so filtering and mipmaps show no seams.
GUTTER = 8
OVERVIEW_WIDTH = 2048
Image.MAX_IMAGE_PIXELS = None


def build(name):
    source = next((MAPS / (name + ext) for ext in (".jpg", ".jpeg", ".webp") if (MAPS / (name + ext)).exists()), None)
    if source is None:
        raise FileNotFoundError(f"No source image for {name}")
    image = Image.open(source).convert("RGB")
    width, height = image.size
    final = MAPS / "tiles" / name
    working = MAPS / "tiles" / (name + ".partial")
    shutil.rmtree(working, ignore_errors=True)
    working.mkdir(parents=True)

    overview_width = min(OVERVIEW_WIDTH, width)
    overview = image.resize((overview_width, round(overview_width * height / width)), Image.LANCZOS)
    overview.save(working / "overview.webp", quality=78, method=4)
    for row in range(-(-height // SIZE)):
        for col in range(-(-width // SIZE)):
            left, top = col * SIZE, row * SIZE
            # Past the image's edge crop() would pad with black, which would bleed inward.
            box = (max(0, left - GUTTER), max(0, top - GUTTER), min(width, left + SIZE + GUTTER), min(height, top + SIZE + GUTTER))
            image.crop(box).save(working / f"{col}_{row}.webp", quality=76, method=4)

    shutil.rmtree(final, ignore_errors=True)
    working.rename(final)
    config_path = MAPS / (name + ".json")
    config = json.loads(config_path.read_text(encoding="utf-8"))
    config["tiles"] = {"width": width, "height": height, "size": SIZE, "gutter": GUTTER}
    config_path.write_text(json.dumps(config, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")


def main():
    names = json.loads((MAPS / "index.json").read_text(encoding="utf-8"))["maps"]
    if "--force" not in sys.argv:
        names = [name for name in names if not (MAPS / "tiles" / name / "overview.webp").exists()]
    # Half the cores: each worker holds a decoded map of a few hundred megabytes.
    with ProcessPoolExecutor(max(1, min(6, (os.cpu_count() or 2) // 2))) as pool:
        list(pool.map(build, names))
    print(f"Built tiles for {len(names)} map(s).")


if __name__ == "__main__":
    main()
