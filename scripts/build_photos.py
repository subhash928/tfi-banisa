#!/usr/bin/env python3
"""Builds src/photos/*.webp and src/photo-credits.js from freely licensed photos.

scripts/photos.json maps a cast id to {"file": Commons file name, "box": [x, y, w]}.
box is optional: the left, top and width of the crop as fractions of the picture.
Without it, the crop is placed around the largest face found.
wiki is optional: a language-specific Wikipedia host for a locally hosted free image;
without it the file is looked up through English Wikipedia (including Commons).
For manually verified non-Commons sources, credit may supply the image URL,
source page, author and free license explicitly. For a cropped video storyboard,
set localOnly so the game never displays the uncropped storyboard as a fallback.
src/photo-credits.js also holds each picture's source address. Until a cropped copy is in
src/photos, the game shows the picture from there.
Only files with a free licence are accepted. Needs: pip install pillow 'opencv-python-headless<5'
Usage: build_photos.py [id ...]   (no ids: the ones still missing)
"""
import html, io, json, re, sys, tempfile, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'src' / 'photos'
CREDITS = ROOT / 'src' / 'photo-credits.js'
FREE = re.compile(r'^(CC0|CC BY(-SA)? \d|Public domain|GODL-India)')
SIZE = (360, 390)
CACHE = Path(tempfile.gettempdir()) / 'tfi-photo-originals'
faces = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'tfi-banisa-photo-build/1.0 (python-urllib)'})
    for _ in range(12):
        try:
            return urllib.request.urlopen(req, timeout=60).read()
        except urllib.error.HTTPError as e:
            if e.code != 429:
                raise
            wait = max(30, int(e.headers.get('retry-after') or 30) + 1)
            print(f'  asked to wait {wait}s', flush=True)
            time.sleep(wait)
    raise SystemExit(f'gave up on {url}')


def text(s):
    return re.sub(r'\s+', ' ', html.unescape(re.sub('<[^>]+>', ' ', s or ''))).strip()


def thumb(url, width, limit=960):
    # Commons limits full-size downloads far more than these standard preview sizes.
    size = next((n for n in (960, 500, 330, 250) if n < width and n <= limit), None)
    base = re.sub(r'(/wikipedia/[^/]+/)', r'\1thumb/', url, count=1)
    return f"{base}/{size}px-{url.rsplit('/', 1)[1]}" if size else url


def metadata(files, wiki='en.wikipedia.org'):
    found = {}
    for i in range(0, len(files), 50):
        q = urllib.parse.urlencode({
            'action': 'query', 'format': 'json', 'formatversion': 2, 'prop': 'imageinfo',
            'titles': '|'.join('File:' + f for f in files[i:i + 50]),
            'iiprop': 'url|size|extmetadata', 'iiextmetadatafilter': 'LicenseShortName|LicenseUrl|Artist|Attribution'})
        for p in json.loads(get('https://' + wiki + '/w/api.php?' + q))['query']['pages']:
            ii = p['imageinfo'][0]
            m = {k: v['value'] for k, v in ii['extmetadata'].items()}
            found[p['title'][5:]] = {
                'src': thumb(ii['url'].split('?')[0], ii['width'], 500), 'page': ii['descriptionurl'],
                'by': text(m.get('Attribution') or m.get('Artist')) or 'See the file page',
                'license': m.get('LicenseShortName', ''), 'licenseUrl': m.get('LicenseUrl', '')}
    return found


def crop(img, box):
    w, h = img.size
    ratio = SIZE[1] / SIZE[0]
    if box:
        cw = box[2] * w
        x, y = box[0] * w, box[1] * h
    else:
        grey = cv2.cvtColor(np.asarray(img), cv2.COLOR_RGB2GRAY)
        hits = faces.detectMultiScale(grey, 1.08, 6, minSize=(w // 8, w // 8))
        if len(hits):
            fx, fy, fw, fh = max(hits, key=lambda f: f[2])
            cw = min(w, h / ratio, fw * 1.9)
            x, y = fx + fw / 2 - cw / 2, fy + fh / 2 - cw * ratio * .47
        else:
            print('  no face found, using the top of the picture')
            cw = min(w, h / ratio)
            x, y = (w - cw) / 2, 0
    ch = cw * ratio
    x, y = max(0, min(x, w - cw)), max(0, min(y, h - ch))
    return img.crop((round(x), round(y), round(x + cw), round(y + ch))).resize(SIZE, Image.LANCZOS)


def main():
    chosen = json.loads((ROOT / 'scripts' / 'photos.json').read_text())
    info = {}
    wiki_files = [p for p in chosen.values() if 'credit' not in p]
    for wiki in sorted({p.get('wiki', 'en.wikipedia.org') for p in wiki_files}):
        info.update(metadata([p['file'] for p in wiki_files
                              if p.get('wiki', 'en.wikipedia.org') == wiki], wiki))
    # A manually verified non-Commons source can provide reusable metadata directly.
    for p in chosen.values():
        if 'credit' in p:
            info[p['file']] = p['credit']
    OUT.mkdir(exist_ok=True)
    for id_, p in chosen.items():
        if not FREE.match(info[p['file']]['license']):
            raise SystemExit(f"{id_}: licence {info[p['file']]['license']!r} is not free")
    credits = {id_: {k: info[p['file']][k] for k in ('src', 'by', 'license', 'licenseUrl', 'page', 'localOnly')
                     if k in info[p['file']]} for id_, p in chosen.items()}
    CREDITS.write_text('// Generated by scripts/build_photos.py. All photos are cropped and resized.\n'
                       'export const CREDITS = ' + json.dumps(credits, ensure_ascii=False, indent=1) + ';\n')
    # With ids, rebuild those. Without, build only the photos that are missing.
    for id_ in sys.argv[1:] or [i for i in chosen if not (OUT / f'{i}.webp').exists()]:
        p, m = chosen[id_], info[chosen[id_]['file']]
        print(id_, flush=True)
        kept = CACHE / f'{id_}-{Path(p["file"]).stem[:60]}'
        if not kept.exists():
            CACHE.mkdir(parents=True, exist_ok=True)
            kept.write_bytes(get(m['src']))
            time.sleep(3)
        img = Image.open(io.BytesIO(kept.read_bytes()))
        img.draft('RGB', (1600, 1600))
        img = ImageOps.exif_transpose(img).convert('RGB')
        img.thumbnail((1600, 1600))
        crop(img, p.get('box')).save(OUT / f'{id_}.webp', quality=80, method=6)


main()
