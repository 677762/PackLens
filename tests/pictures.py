"""Exercise the embedded, isolated worker over its actual binary protocol."""
import io
import json
from pathlib import Path
import struct
import subprocess
import sys

from PIL import Image

WORKER = Path(__file__).resolve().parents[1] / "windows" / "pictures.py"


def call(data=b"", **options):
    header = json.dumps(options).encode("ascii") + b"\n"
    run = subprocess.run([sys.executable, "-I", "-B", "-S", str(WORKER)],
                         input=header + data, capture_output=True, check=True, timeout=90)
    n, size = struct.unpack_from("<II", run.stdout)
    assert len(run.stdout) == n + size + 8
    return json.loads(run.stdout[8:8 + n]), run.stdout[8 + n:]


def image_bytes(img, fmt, **options):
    output = io.BytesIO()
    img.save(output, fmt, **options)
    return output.getvalue()


def run_tests():
    formats = call(probe=True)[0]["formats"]
    rgba = Image.new("RGBA", (128, 64), (24, 150, 76, 255))
    rgba.paste((0, 0, 0, 0), (64, 0, 128, 64))
    data = image_bytes(rgba, "PNG")
    opts = dict(edge=96, side=256, quality=90, color="#ffeedd", save=True)
    for fmt in formats:
        meta, encoded = call(data, ext=fmt, **opts)
        assert meta.get("size") == len(encoded) and len(encoded) > 0, (fmt, meta)
        dest = call(encoded)[0]
        assert dest["kind"] == fmt and dest["alpha"] == (fmt not in ("bmp", "jpg")), (fmt, dest)
        assert (dest["width"], dest["height"]) == ((256, 256) if fmt == "ico" else (96, 48))
        if fmt in ("bmp", "jpg"):
            sample = Image.open(io.BytesIO(encoded)).convert("RGB").getpixel((85, 24))
            assert max(abs(a - b) for a, b in zip(sample, (255, 238, 221))) <= 4
        print("PASS round trip", fmt)
    exif = Image.Exif()
    exif[274] = 6
    exif[271] = "TEST CAMERA"
    exif[34853] = {1: "N", 2: (0, 0, 0), 3: "E", 4: (0, 0, 0)}
    photo = image_bytes(rgba.convert("RGB"), "JPEG", exif=exif)
    for keep in (False, True):
        result, encoded = call(photo, ext="jpg", keep=keep, **opts)
        assert not result.get("error"), result
        with Image.open(io.BytesIO(encoded)) as img:
            tags = img.getexif()
            assert img.size == (48, 96) and 274 not in tags
            assert bool(tags.get(271)) == keep and bool(tags.get_ifd(34853)) == keep
    print("PASS EXIF orientation, camera and GPS removal / explicit retention")
    for fmt in ("GIF", "TIFF", "WEBP", "PNG"):
        movie = image_bytes(Image.new("RGB", (48, 24), "red"), fmt, save_all=True,
                            append_images=[Image.new("RGB", (48, 24), "blue")], duration=100)
        assert call(movie)[0]["multi"], fmt
        assert call(movie, ext="png", **opts)[0].get("error"), fmt
        frame = call(movie, ext="png", first=True, **opts)[1]
        assert Image.open(io.BytesIO(frame)).convert("RGB").getpixel((20, 12))[0] > 240
        print("PASS first frame confirmation", fmt)
    assert call(b"not-a-picture", ext="png", **opts)[0].get("error")
    if len(sys.argv) > 1:
        photo = Path(sys.argv[1]).read_bytes()
        meta = call(photo, ext="webp", edge=1280, quality=85, save=True)[0]
        assert max(meta["w"], meta["h"]) == 1280 and meta["size"] > 0
        print("PASS photo", meta)


if __name__ == "__main__":
    run_tests()
