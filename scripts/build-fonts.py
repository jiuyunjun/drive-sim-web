"""Cut the handwriting fonts down to the characters the site uses.

    pip install fonttools brotli
    python scripts/build-fonts.py <folder with wenkai.ttf and klee.ttf>

Chinese uses LXGW WenKai Medium, Japanese and English use Klee One SemiBold, which WenKai is
based on. Both are under the SIL Open Font License (see public/assets/fonts/OFL-*.txt); neither
original belongs in the repository. Run again after adding interface texts: a missing character
falls back to a system font, so nothing breaks in the meantime.
"""
import re
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent / 'public'
OUT = ROOT / 'assets' / 'fonts'
ASCII = ''.join(map(chr, range(0x20, 0x7F))) + '·—–…×°←→↑↓“”‘’「」、。，：；？！（）♥♡›'


def section(text, locale):
    start = re.search(rf'^ +{locale}: \{{', text, re.M).start()
    following = re.search(r'^ {2,4}(?:zh|en|ja): \{', text[start + 8:], re.M)
    return text[start:start + 8 + following.start()] if following else text[start:]


def characters(locale):
    texts = [section((ROOT / 'assets' / name).read_text('utf8'), locale) for name in ('i18n.js', 'ui-layout.js')]
    texts.append((ROOT / 'assets' / 'map-regions.js').read_text('utf8'))
    texts += [re.sub(r'<(script|style)[\s\S]*?</\1>|<[^>]+>', ' ', page.read_text('utf8')) for page in (ROOT / locale / 'courses').rglob('*.html')]
    texts.append((ROOT / 'index.html').read_text('utf8'))  # holds all three languages
    return ''.join(sorted(set(ASCII + ''.join(texts)) - set('\r\n\t')))


def build(source, name, text):
    font = TTFont(source)
    options = subset.Options(flavor='woff2', layout_features=['kern', 'palt', 'liga'], hinting=False, notdef_outline=True)
    cutter = subset.Subsetter(options)
    cutter.populate(text=text)
    cutter.subset(font)
    font.flavor = 'woff2'
    font.save(OUT / name)
    print(name, len(text), 'characters,', (OUT / name).stat().st_size // 1024, 'KB')


if __name__ == '__main__':
    fonts = Path(sys.argv[1])
    OUT.mkdir(exist_ok=True)
    build(fonts / 'wenkai.ttf', 'hand-zh.woff2', characters('zh'))
    build(fonts / 'klee.ttf', 'hand-ja.woff2', characters('ja'))
    build(fonts / 'klee.ttf', 'hand-en.woff2', ASCII)
