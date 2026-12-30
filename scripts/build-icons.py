"""Builds the site icons: the LazyDog Lab dog with a beginner driver's mark (初心者マーク).

Usage: python scripts/build-icons.py <icon.png from the lazydog-homepage project>
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw

PUBLIC = Path(__file__).resolve().parent.parent / 'public'
SCALE = 4
dog = Image.open(sys.argv[1]).convert('RGB')
assert dog.size == (604, 604), 'the positions below are for the 604 px picture'
# The paper around the dog is slightly mottled; make it plain.
dog = dog.point(lambda value: 255 if value > 244 else value)
dog = dog.resize((604 * SCALE,) * 2, Image.LANCZOS)


def add_mark(image, x, y, width):
    """A mark centred on x, y with a white edge, in pixels of the original picture."""
    draw = ImageDraw.Draw(image)
    w, h = width / 2 * SCALE, width * 0.62 * SCALE
    x, y = x * SCALE, y * SCALE
    dip = h * 0.52
    left = [(x, y - h + dip), (x - w, y - h), (x - w, y + h - dip), (x, y + h)]
    right = [(2 * x - px, py) for px, py in left]
    edge = round(width * 0.17 * SCALE)
    outline = left + right[1:3][::-1]
    draw.line(outline + outline[:2], fill='white', width=edge, joint='curve')
    draw.polygon(left, fill='#f8cb3f')
    draw.polygon(right, fill='#1a7a4c')


def save(image, size, path):
    image.resize((size, size), Image.LANCZOS).save(PUBLIC / path, optimize=True)


# Home screen: the whole dog, with the mark on the flask.
whole = dog.copy()
add_mark(whole, 462, 432, 104)
canvas = Image.new('RGB', (740 * SCALE,) * 2, 'white')
canvas.paste(whole, ((canvas.width - whole.width) // 2,) * 2)
for size in (192, 512):
    save(canvas, size, f'assets/icons/dog-{size}.png')
save(whole, 180, 'assets/icons/dog-touch-180.png')

# Tabs and search results are far too small for that: only the head.
box = (266, 94, 484, 312)
small = dog.copy()
ImageDraw.Draw(small).rectangle([value * SCALE for value in (250, 145, 281, 188)], fill='white')  # the last z
add_mark(small, 442, 265, 72)
small = small.crop([value * SCALE for value in box])
mask = Image.new('L', small.size, 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, small.width - 1, small.height - 1), radius=small.width // 5, fill=255)
small.putalpha(mask)
save(small, 96, 'favicon-96.png')
sizes = [small.resize((size, size), Image.LANCZOS) for size in (48, 32, 16)]
sizes[0].save(PUBLIC / 'favicon.ico', sizes=[image.size for image in sizes], append_images=sizes[1:])
