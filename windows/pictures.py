"""PackLens optional offline image codec. Only pixels and options cross the pipe."""
import base64
import io
import json
import os
import site
import struct
import sys
from pathlib import Path

# Isolated Python, no startup files, .pth processing or current directory imports.
sys.path.extend([str(Path(os.environ["LOCALAPPDATA"]) / "PackLens" / "codecs" / "heif-1.9.0-cp313"),
                 site.getusersitepackages(), *site.getsitepackages()])
from PIL import Image, ImageOps, features

Image.MAX_IMAGE_PIXELS = 40_000_000
FORMATS = dict(png="PNG", jpg="JPEG", webp="WEBP", gif="GIF", bmp="BMP", ico="ICO", tiff="TIFF")
if features.check_module("avif"):
    FORMATS["avif"] = "AVIF"
try:
    import pillow_heif
    pillow_heif.register_heif_opener(thumbnails=False, depth_images=False, decode_threads=2)
    if pillow_heif.libheif_info()["HEIF"]:
        FORMATS["heic"] = "HEIF"
except (ImportError, OSError, KeyError):
    pass


def reply(meta, data=b""):
    header = json.dumps(meta, ensure_ascii=True, separators=(",", ":")).encode("ascii")
    sys.stdout.buffer.write(struct.pack("<II", len(header), len(data)) + header)
    sys.stdout.buffer.write(data)


def thumbnail(image, side):
    scale = min(1, side / max(image.size))
    small = image.resize(tuple(max(1, round(n * scale)) for n in image.size), Image.Resampling.LANCZOS)
    small.info.clear()
    buf = io.BytesIO()
    small.save(buf, "PNG", compress_level=3)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def convert(job, data):
    ext = job.get("ext")
    with Image.open(io.BytesIO(data), formats=list(FORMATS.values())) as source:
        if max(source.size) > 16384 or source.width * source.height > Image.MAX_IMAGE_PIXELS:
            raise ValueError("图片太大，请选择不超过 4000 万像素、长边不超过 16384 的图片。")
        multi = bool(getattr(source, "is_animated", False))
        original = ImageOps.exif_transpose(source)
        rgba = original.convert("RGBA")
        alpha = rgba.getextrema()[3][0] < 255
        rgba.info.clear()
        meta = dict(width=rgba.width, height=rgba.height, alpha=alpha, multi=multi,
                    kind=next(k for k, v in FORMATS.items() if v == source.format))
        if not ext:
            meta["thumb"] = thumbnail(rgba, 64)
            return reply(meta)
        if multi and not job.get("first") and job.get("save"):
            raise ValueError("这张图有多帧，请先确认只保存第一帧。")
        fmt = FORMATS[ext]
        edge = int(job.get("edge", 0))
        quality = int(job.get("quality", 90))
        if not (0 <= edge <= 16384 and 1 <= quality <= 100):
            raise ValueError("请检查图片尺寸和画质。")
        if not job.get("save"):
            meta["before"] = thumbnail(rgba, 640)
        if edge and max(rgba.size) > edge:
            rgba.thumbnail((edge, edge), Image.Resampling.LANCZOS)
        if ext == "ico":
            side = int(job["side"])
            if side not in (16, 32, 48, 64, 128, 256):
                raise ValueError("请选择图标尺寸。")
            rgba = ImageOps.pad(rgba, (side, side), Image.Resampling.LANCZOS, color=(0, 0, 0, 0))
        if ext in ("jpg", "bmp") or job.get("flatten"):
            bg = Image.new("RGB", rgba.size, job["color"])
            bg.paste(rgba, mask=rgba.getchannel("A"))
            rgba = bg
        elif not alpha and ext != "ico":
            rgba = rgba.convert("RGB")
        options = {}
        if ext in ("jpg", "webp", "avif", "heic"):
            options["quality"] = quality
        if ext == "avif":
            options.update(speed=7, max_threads=3)
        if ext == "heic":
            options["enc_params"] = {"preset": "fast"}
        if ext == "tiff":
            options["compression"] = "tiff_deflate"
        if ext == "png":
            options["compress_level"] = int(job.get("compression", 6))
        if ext == "ico":
            options["sizes"] = [rgba.size]
        if ext == "gif" and rgba.mode == "RGBA":
            # Reserve palette index 255 for transparent pixels.
            pal = rgba.convert("RGB").quantize(255)
            pal.paste(255, mask=rgba.getchannel("A").point(lambda a: 255 if a < 128 else 0))
            rgba = pal
            options.update(transparency=255, optimize=False)
        if job.get("keep") and ext in ("jpg", "png", "webp", "avif", "heic"):
            exif = original.getexif()
            # Already rotated into display coordinates. Never restore an old thumbnail.
            for key in (274, 256, 257, 513, 514):
                exif.pop(key, None)
            if exif:
                options["exif"] = exif.tobytes()
        buf = io.BytesIO()
        rgba.save(buf, format=fmt, **options)
        encoded = buf.getvalue()
        with Image.open(io.BytesIO(encoded), formats=[fmt]) as check:
            if check.format != fmt or check.size != rgba.size:
                raise ValueError("转换后的尺寸或格式不正确，未保存。")
            check.load()
            if not job.get("keep") and check.getexif().get(34853):
                raise ValueError("无法移除定位信息，未保存。")
            meta.update(w=check.width, h=check.height, size=len(encoded))
            if not job.get("save"):
                meta["after"] = thumbnail(check.convert("RGBA"), 640)
        reply(meta, encoded if job.get("save") else b"")


if __name__ == "__main__":
    try:
        request = json.loads(sys.stdin.buffer.readline())
        if request.get("probe"):
            reply(dict(formats=list(FORMATS)))
        else:
            convert(request, sys.stdin.buffer.read(64 * 1024 * 1024 + 1))
    except Image.DecompressionBombError:
        reply(dict(error="图片像素过多，请先缩小原图。"))
    except ValueError as exc:
        text = str(exc)
        reply(dict(error=text if text.startswith(("图片太大", "请选择", "转换后", "这张图", "无法移除")) else "图片数据或转换设置无效。"))
    except Exception:
        reply(dict(error="无法读写这张图片。请检查原图能否打开，或换一种格式。"))
