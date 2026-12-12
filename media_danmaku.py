"""File uploads, DOCX import, rich HTML sanitization, and AlphaYplayer-compatible danmaku backend."""

import base64
from email.utils import formatdate
import ftplib
from hashlib import sha1, sha256
import hmac
from html import escape
from html.parser import HTMLParser
import io
import json
import os
from pathlib import Path
import re
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote, unquote, urlsplit
from urllib.request import Request, urlopen
from uuid import uuid4
import xml.etree.ElementTree as ET
import zipfile

from community import PAGE_SIZE, RequestError, now_text

SCHEMA = """
CREATE TABLE IF NOT EXISTS uploaded_files (
    id TEXT PRIMARY KEY,
    uploader INTEGER NOT NULL REFERENCES users(id),
    filename TEXT NOT NULL,
    category TEXT NOT NULL CHECK(category IN ('image','video','audio','document')),
    mime TEXT NOT NULL,
    ext TEXT NOT NULL,
    size INTEGER NOT NULL,
    storage_name TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL,
    storage_mode TEXT NOT NULL DEFAULT 'local',
    remote_url TEXT NOT NULL DEFAULT '',
    storage_dir TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS uploaded_files_created ON uploaded_files(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS uploaded_files_uploader ON uploaded_files(uploader, created_at DESC);
CREATE INDEX IF NOT EXISTS uploaded_files_category ON uploaded_files(category, created_at DESC);

CREATE TABLE IF NOT EXISTS upload_settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS danmaku_settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS danmaku_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pool_id TEXT NOT NULL,
    videotime REAL NOT NULL DEFAULT 0,
    type TEXT NOT NULL CHECK(type IN ('right','top','bottom')) DEFAULT 'right',
    color TEXT NOT NULL DEFAULT '#ffffff',
    size TEXT NOT NULL DEFAULT '22px',
    text TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id),
    author TEXT NOT NULL DEFAULT '游客',
    ip TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS danmaku_items_pool ON danmaku_items(pool_id, videotime ASC, id ASC);
CREATE INDEX IF NOT EXISTS danmaku_items_created ON danmaku_items(created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS danmaku_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    danmaku_id INTEGER NOT NULL REFERENCES danmaku_items(id) ON DELETE CASCADE,
    pool_id TEXT NOT NULL,
    text TEXT NOT NULL,
    reason TEXT NOT NULL,
    reporter_ip TEXT NOT NULL DEFAULT '',
    reporter_user INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS danmaku_reports_created ON danmaku_reports(created_at DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS danmaku_reports_unique ON danmaku_reports(danmaku_id, reporter_ip);

CREATE TABLE IF NOT EXISTS danmaku_rate_limits (
    ip TEXT PRIMARY KEY,
    last_sent REAL NOT NULL
);
"""

UPLOAD_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
POOL_ID = re.compile(r"[A-Za-z0-9_-]{1,80}")
HEX_COLOR = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")
RGB_COLOR = re.compile(r"^rgb\(\s*(?:[0-9]{1,3})\s*,\s*(?:[0-9]{1,3})\s*,\s*(?:[0-9]{1,3})\s*\)$")
ALLOWED_SIZES = frozenset({"16px", "18px", "22px", "25px", "28px", "34px", "small", "normal", "large", "xlarge"})
ALLOWED_TYPES = frozenset({"right", "top", "bottom"})
REPORT_REASONS = frozenset({
    "违法违禁", "色情低俗", "恶意刷屏", "赌博诈骗", "人身攻击", "侵犯隐私", "垃圾广告", "剧透", "引战",
})

# Extension -> (category, mime, max_bytes)
UPLOAD_MAX_VIDEO_MB = max(10, min(500, int(os.environ.get("XUNWEI_UPLOAD_MAX_MB", "100"))))
ALLOWED_UPLOADS = {
    "jpg": ("image", "image/jpeg", 12 * 1024 * 1024),
    "jpeg": ("image", "image/jpeg", 12 * 1024 * 1024),
    "png": ("image", "image/png", 12 * 1024 * 1024),
    "webp": ("image", "image/webp", 12 * 1024 * 1024),
    "gif": ("image", "image/gif", 12 * 1024 * 1024),
    "mp4": ("video", "video/mp4", UPLOAD_MAX_VIDEO_MB * 1024 * 1024),
    "m4v": ("video", "video/mp4", UPLOAD_MAX_VIDEO_MB * 1024 * 1024),
    "mov": ("video", "video/mp4", UPLOAD_MAX_VIDEO_MB * 1024 * 1024),
    "webm": ("video", "video/webm", UPLOAD_MAX_VIDEO_MB * 1024 * 1024),
    "ogv": ("video", "video/ogg", UPLOAD_MAX_VIDEO_MB * 1024 * 1024),
    "m3u8": ("video", "application/vnd.apple.mpegurl", 4 * 1024 * 1024),
    "mp3": ("audio", "audio/mpeg", 30 * 1024 * 1024),
    "wav": ("audio", "audio/wav", 30 * 1024 * 1024),
    "m4a": ("audio", "audio/mp4", 30 * 1024 * 1024),
    "ogg": ("audio", "audio/ogg", 30 * 1024 * 1024),
    "pdf": ("document", "application/pdf", 20 * 1024 * 1024),
    "doc": ("document", "application/msword", 20 * 1024 * 1024),
    "docx": ("document", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 20 * 1024 * 1024),
    "xls": ("document", "application/vnd.ms-excel", 20 * 1024 * 1024),
    "xlsx": ("document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 20 * 1024 * 1024),
    "ppt": ("document", "application/vnd.ms-powerpoint", 20 * 1024 * 1024),
    "pptx": ("document", "application/vnd.openxmlformats-officedocument.presentationml.presentation", 20 * 1024 * 1024),
    "txt": ("document", "text/plain; charset=utf-8", 5 * 1024 * 1024),
    "md": ("document", "text/markdown; charset=utf-8", 5 * 1024 * 1024),
    "csv": ("document", "text/csv; charset=utf-8", 10 * 1024 * 1024),
    "zip": ("document", "application/zip", 20 * 1024 * 1024),
}
MAX_UPLOAD_REQUEST_BYTES = UPLOAD_MAX_VIDEO_MB * 1024 * 1024 + 256 * 1024

UPLOAD_MODES = frozenset({"local", "cos", "oss", "qiniu", "ftp"})
UPLOAD_TYPE_LIMITS = {
    "all": frozenset({"image", "video", "audio", "document"}),
    "image": frozenset({"image"}),
    "media": frozenset({"image", "video", "audio"}),
    "document": frozenset({"document"}),
    "image_doc": frozenset({"image", "document"}),
}
QINIU_UPLOAD_HOSTS = frozenset({
    "https://up.qiniup.com",
    "https://up-cn-east-2.qiniup.com",
    "https://up-z1.qiniup.com",
    "https://up-z2.qiniup.com",
    "https://up-na0.qiniup.com",
    "https://up-as0.qiniup.com",
})

DEFAULT_UPLOAD_SETTINGS = {
    "mode": "local",
    "typeLimit": "all",
    "publicBaseUrl": "",
    "localDir": "",
    "maxImageMb": 12,
    "maxMediaMb": UPLOAD_MAX_VIDEO_MB,
    "maxOtherMb": 20,
    "cos": {
        "accessKey": "",
        "secretKey": "",
        "region": "",
        "bucket": "",
        "domain": "",
        "folder": "",
    },
    "oss": {
        "endpoint": "",
        "accessKeyId": "",
        "accessKeySecret": "",
        "bucket": "",
        "domain": "",
        "folder": "",
    },
    "qiniu": {
        "domain": "",
        "accessKey": "",
        "secretKey": "",
        "bucket": "",
        "uploadHost": "https://up.qiniup.com",
    },
    "ftp": {
        "host": "",
        "port": 21,
        "username": "",
        "password": "",
        "rootDir": "",
        "passive": True,
        "useTls": False,
    },
}

DEFAULT_DANMAKU_SETTINGS = {
    "danmuon": True,
    "requireLogin": False,
    "color": "#00a1d6",
    "logo": "/assets/logo.svg",
    "waittime": 3,
    "sendtime": 3,
    "dmrule": "",
    "pbgjz": "草,操,妈,逼,滚,网址,网站,支付宝,微信,wx,qq,QQ,广告",
    "ads": {
        "state": False,
        "type": "pic",
        "picTime": 3,
        "picImg": "",
        "picLink": "",
        "vodUrl": "",
        "vodLink": "",
        "pauseState": False,
        "pausePic": "",
        "pauseLink": "",
    },
}


# ---------------------------------------------------------------------------
# URL & Rich HTML Sanitization
# ---------------------------------------------------------------------------

def safe_media_url(value, *, allow_hash=False, allow_empty=True, label="链接"):
    if value is None or value == "":
        if allow_empty:
            return ""
        raise RequestError(400, f"请填写有效的{label}")
    if not isinstance(value, str) or len(value) > 1000 or "\x00" in value:
        raise RequestError(400, f"{label}格式无效")
    cleaned = value.strip()
    if not cleaned:
        if allow_empty:
            return ""
        raise RequestError(400, f"请填写有效的{label}")
    if allow_hash and cleaned.startswith("#"):
        if re.fullmatch(r"#[A-Za-z0-9_.:-]{1,120}", cleaned):
            return cleaned
        raise RequestError(400, f"{label}锚点无效")
    if cleaned.startswith(("/api/uploads/", "/api/archive-photos/", "/assets/")):
        if ".." in cleaned or "\\" in cleaned or any(ord(c) < 33 for c in cleaned):
            raise RequestError(400, f"{label}路径无效")
        return cleaned
    parsed = urlsplit(cleaned)
    if parsed.scheme in ("http", "https") and parsed.hostname and not parsed.username and not parsed.password:
        return cleaned
    raise RequestError(400, f"{label}须为有效的 HTTP/HTTPS 地址或本站上传文件地址")


ALLOWED_TAGS = frozenset({
    "p", "br", "h1", "h2", "h3", "strong", "b", "em", "i", "u", "s", "del",
    "code", "pre", "blockquote", "ul", "ol", "li", "hr",
    "a", "figure", "img", "figcaption", "video", "source",
    "table", "thead", "tbody", "tr", "th", "td",
    "div", "span", "sup", "sub", "section", "nav",
})
VOID_TAGS = frozenset({"br", "hr", "img", "source"})
DROP_CONTENT_TAGS = frozenset({"script", "style", "iframe", "object", "embed", "svg", "template", "noscript"})
ALLOWED_CLASS = re.compile(r"^re-[a-z0-9-]+$")
ALLOWED_ID = re.compile(r"^re-[a-z0-9_-]{1,80}$")
ALLOWED_ATTRS = {
    "*": frozenset({"class", "id", "title"}),
    "a": frozenset({
        "href", "target", "rel", "download",
        "data-card-url", "data-card-title", "data-card-desc",
        "data-file-url", "data-file-name", "data-file-size", "data-file-type",
        "data-fn-ref", "data-fn-back",
    }),
    "img": frozenset({"src", "alt", "width", "height", "loading", "data-size"}),
    "figure": frozenset({"data-size", "data-align", "data-kind", "data-video-url"}),
    "video": frozenset({"src", "poster", "controls", "preload", "playsinline"}),
    "source": frozenset({"src", "type"}),
    "pre": frozenset({"data-lang"}),
    "code": frozenset({"data-lang"}),
    "span": frozenset({"data-latex", "data-display", "data-footnote", "data-fn-id", "data-fn-note"}),
    "div": frozenset({
        "data-latex", "data-display", "data-toc", "data-card",
        "data-card-url", "data-card-title", "data-card-desc",
        "data-attachment", "data-file-url", "data-file-name", "data-file-size", "data-file-type",
        "data-video", "data-video-url", "data-video-title", "data-footnotes",
    }),
    "sup": frozenset({"data-footnote", "data-fn-id", "data-fn-note"}),
    "th": frozenset({"colspan", "rowspan", "scope"}),
    "td": frozenset({"colspan", "rowspan"}),
    "section": frozenset({"data-footnotes", "data-toc"}),
    "nav": frozenset({"data-toc", "aria-label"}),
}


class _RichSanitizer(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.stack = []
        self.drop_depth = 0

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if tag in DROP_CONTENT_TAGS:
            self.drop_depth += 1
            return
        if self.drop_depth > 0 or tag not in ALLOWED_TAGS:
            return
        allowed = ALLOWED_ATTRS["*"] | ALLOWED_ATTRS.get(tag, frozenset())
        cleaned = []
        seen = set()
        has_href = False
        is_external = False
        for key, raw in attrs:
            key = key.lower()
            if key not in allowed or key in seen:
                continue
            val = "" if raw is None else str(raw).replace("\x00", "").strip()
            if key == "class":
                tokens = [t for t in val.split() if ALLOWED_CLASS.fullmatch(t)]
                if not tokens:
                    continue
                val = " ".join(tokens[:8])
            elif key == "id":
                if not ALLOWED_ID.fullmatch(val):
                    continue
            elif key in ("href", "data-card-url", "data-file-url", "data-video-url"):
                try:
                    val = safe_media_url(val, allow_hash=(key == "href"), allow_empty=False)
                except RequestError:
                    continue
                if key == "href":
                    has_href = True
                    is_external = val.startswith(("http://", "https://"))
            elif key in ("src", "poster"):
                try:
                    val = safe_media_url(val, allow_hash=False, allow_empty=False)
                except RequestError:
                    continue
            elif key in ("width", "height", "colspan", "rowspan"):
                if not re.fullmatch(r"[0-9]{1,4}", val):
                    continue
            elif key == "data-size":
                if val not in ("small", "medium", "large", "full") and not re.fullmatch(r"[0-9]{2,3}%", val):
                    continue
            elif key == "data-display":
                if val not in ("inline", "block"):
                    continue
            elif key == "target":
                if val != "_blank":
                    continue
            elif key == "rel":
                val = "noopener noreferrer"
            elif key == "preload":
                if val not in ("none", "metadata"):
                    val = "metadata"
            elif key == "loading":
                val = "lazy"
            elif key in ("controls", "playsinline", "download"):
                val = key if key != "download" else val[:180]
            else:
                val = val[:4000]
            seen.add(key)
            cleaned.append((key, val))
        if tag == "a" and has_href and is_external:
            if "target" not in seen:
                cleaned.append(("target", "_blank"))
            if "rel" not in seen:
                cleaned.append(("rel", "noopener noreferrer"))
        if tag == "video" and "controls" not in seen:
            cleaned.append(("controls", "controls"))
        attr_text = "".join(f' {k}="{escape(v, quote=True)}"' for k, v in cleaned)
        self.parts.append(f"<{tag}{attr_text}>")
        if tag not in VOID_TAGS:
            self.stack.append(tag)

    def handle_endtag(self, tag):
        tag = tag.lower()
        if tag in DROP_CONTENT_TAGS:
            if self.drop_depth > 0:
                self.drop_depth -= 1
            return
        if self.drop_depth > 0 or tag not in ALLOWED_TAGS or tag in VOID_TAGS:
            return
        if tag in self.stack:
            while self.stack:
                top = self.stack.pop()
                self.parts.append(f"</{top}>")
                if top == tag:
                    break

    def handle_data(self, data):
        if self.drop_depth == 0:
            self.parts.append(escape(data, quote=False))

    def finish(self):
        while self.stack:
            self.parts.append(f"</{self.stack.pop()}>")
        return "".join(self.parts).strip()


def sanitize_rich_html(raw, maximum=120_000):
    if raw is None or raw == "":
        return ""
    if not isinstance(raw, str) or len(raw) > maximum or "\x00" in raw:
        raise RequestError(400, f"图文详述内容不能超过 {maximum} 个字符")
    parser = _RichSanitizer()
    parser.feed(raw)
    parser.close()
    cleaned = parser.finish()
    # Treat empty placeholder paragraphs as empty.
    plain = re.sub(r"<[^>]+>", "", cleaned).replace("\u00a0", "").strip()
    if not plain and not re.search(r"<(?:img|video|hr|table|div\s[^>]*data-(?:latex|attachment|card|video))", cleaned):
        return ""
    return cleaned


# ---------------------------------------------------------------------------
# Multipart Form-Data Parser (Python 3.10-3.14 stdlib, no cgi module)
# ---------------------------------------------------------------------------

def _decode_filename(disposition):
    star = re.search(r"filename\*\s*=\s*(?:utf-8''|UTF-8'')([^;\r\n]+)", disposition)
    if star:
        return unquote(star.group(1).strip().strip('"'))
    basic = re.search(r'filename\s*=\s*"([^"\r\n]*)"', disposition)
    if basic:
        return basic.group(1)
    bare = re.search(r"filename\s*=\s*([^;\r\n]+)", disposition)
    return bare.group(1).strip() if bare else ""


def parse_multipart_file(content_type_header, raw_body):
    match = re.search(r'boundary=(?:"([^"]+)"|([^;\s]+))', content_type_header or "", re.IGNORECASE)
    if not match:
        raise RequestError(400, "缺少 multipart 边界信息")
    boundary = (match.group(1) or match.group(2)).encode("latin-1", errors="ignore")
    if not boundary or len(boundary) > 200:
        raise RequestError(400, "上传边界格式无效")
    delimiter = b"--" + boundary
    sections = raw_body.split(delimiter)
    file_part = None
    fields = {}
    for section in sections[1:]:
        if section.startswith(b"--"):
            break
        if section.startswith(b"\r\n"):
            section = section[2:]
        elif section.startswith(b"\n"):
            section = section[1:]
        if section.endswith(b"\r\n"):
            section = section[:-2]
        elif section.endswith(b"\n"):
            section = section[:-1]
        sep_idx = section.find(b"\r\n\r\n")
        sep_len = 4
        if sep_idx == -1:
            sep_idx = section.find(b"\n\n")
            sep_len = 2
        if sep_idx == -1:
            continue
        header_blob = section[:sep_idx].decode("utf-8", errors="replace")
        payload = section[sep_idx + sep_len:]
        headers = {}
        for line in header_blob.splitlines():
            k, _, v = line.partition(":")
            if k:
                headers[k.strip().lower()] = v.strip()
        disp = headers.get("content-disposition", "")
        name_match = re.search(r'name="([^"]+)"', disp)
        field_name = name_match.group(1) if name_match else ""
        filename = _decode_filename(disp)
        if filename or field_name == "file":
            if file_part is None:
                file_part = (filename or "upload.bin", headers.get("content-type", "application/octet-stream"), payload)
        elif field_name:
            fields[field_name] = payload.decode("utf-8", errors="replace").strip()
    if file_part is None:
        raise RequestError(400, "请选择要上传的文件")
    return file_part[0], file_part[1], file_part[2], fields


# ---------------------------------------------------------------------------
# File Upload Validation, Storage & Management
# ---------------------------------------------------------------------------

def _clean_display_name(raw_name, ext):
    base = Path(raw_name.replace("\\", "/")).name
    base = re.sub(r"[\x00-\x1f<>:\"/\\|?*]+", "_", base).strip(" .")
    if not base:
        base = f"file.{ext}"
    if len(base) > 140:
        stem = Path(base).stem[:120]
        base = f"{stem}.{ext}"
    return base


def _validate_magic(ext, data):
    if not data:
        raise RequestError(400, "上传文件不能为空")
    head = data[:32]
    if ext in ("jpg", "jpeg"):
        return head.startswith(b"\xff\xd8\xff")
    if ext == "png":
        return head.startswith(b"\x89PNG\r\n\x1a\n")
    if ext == "webp":
        return len(data) >= 16 and head.startswith(b"RIFF") and data[8:12] == b"WEBP"
    if ext == "gif":
        return head.startswith((b"GIF87a", b"GIF89a"))
    if ext in ("mp4", "m4v", "mov", "m4a"):
        return len(data) >= 12 and (data[4:8] == b"ftyp" or b"ftyp" in data[:64])
    if ext == "webm":
        return head.startswith(b"\x1a\x45\xdf\xa3")
    if ext in ("ogg", "ogv"):
        return head.startswith(b"OggS")
    if ext == "mp3":
        return head.startswith(b"ID3") or (len(data) >= 2 and data[0] == 0xFF and (data[1] & 0xE0) == 0xE0)
    if ext == "wav":
        return len(data) >= 12 and head.startswith(b"RIFF") and data[8:12] == b"WAVE"
    if ext == "m3u8":
        return b"#EXTM3U" in data[:256]
    if ext == "pdf":
        return head.startswith(b"%PDF-")
    if ext in ("docx", "xlsx", "pptx", "zip"):
        return head.startswith((b"PK\x03\x04", b"PK\x05\x06"))
    if ext in ("doc", "xls", "ppt"):
        return head.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1")
    if ext in ("txt", "md", "csv"):
        if b"\x00" in data[:4096]:
            return False
        return True
    return False


def migrate_uploads(db):
    cols = {row[1] for row in db.execute("PRAGMA table_info(uploaded_files)")}
    if "storage_mode" not in cols:
        db.execute("ALTER TABLE uploaded_files ADD COLUMN storage_mode TEXT NOT NULL DEFAULT 'local'")
    if "remote_url" not in cols:
        db.execute("ALTER TABLE uploaded_files ADD COLUMN remote_url TEXT NOT NULL DEFAULT ''")
    if "storage_dir" not in cols:
        db.execute("ALTER TABLE uploaded_files ADD COLUMN storage_dir TEXT NOT NULL DEFAULT ''")


def _clean_text_field(val, label, maximum=256):
    if val is None:
        return ""
    if not isinstance(val, str) or len(val) > maximum or "\x00" in val or any(ord(c) < 32 for c in val):
        raise RequestError(400, f"{label}格式无效，最多 {maximum} 个字符")
    return val.strip()


def _clean_folder(val, label="文件夹名称"):
    cleaned = _clean_text_field(val, label, 120).strip("/")
    if not cleaned:
        return ""
    if ".." in cleaned or "\\" in cleaned or not re.fullmatch(r"[A-Za-z0-9_./-]+", cleaned):
        raise RequestError(400, f"{label}仅支持字母、数字、短横线、下划线及层级路径，不要包含特殊字符")
    return cleaned


def _clean_http_url(val, label, *, require_trailing_slash=None):
    cleaned = _clean_text_field(val, label, 500)
    if not cleaned:
        return ""
    parsed = urlsplit(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password:
        raise RequestError(400, f"{label}须为有效的 HTTP 或 HTTPS 地址")
    if require_trailing_slash is True and not cleaned.endswith("/"):
        cleaned += "/"
    elif require_trailing_slash is False:
        cleaned = cleaned.rstrip("/")
    return cleaned


def _clean_host(val, label):
    cleaned = _clean_text_field(val, label, 253)
    if not cleaned:
        return ""
    if "://" in cleaned or "/" in cleaned or any(c.isspace() for c in cleaned):
        raise RequestError(400, f"{label}只需填写域名或 IP，不要包含协议头或路径")
    return cleaned


def _merge_upload_settings(saved):
    merged = {
        **DEFAULT_UPLOAD_SETTINGS,
        "cos": {**DEFAULT_UPLOAD_SETTINGS["cos"]},
        "oss": {**DEFAULT_UPLOAD_SETTINGS["oss"]},
        "qiniu": {**DEFAULT_UPLOAD_SETTINGS["qiniu"]},
        "ftp": {**DEFAULT_UPLOAD_SETTINGS["ftp"]},
    }
    if isinstance(saved, dict):
        for k in ("mode", "typeLimit", "publicBaseUrl", "localDir", "maxImageMb", "maxMediaMb", "maxOtherMb"):
            if k in saved:
                merged[k] = saved[k]
        for group in ("cos", "oss", "qiniu", "ftp"):
            if isinstance(saved.get(group), dict):
                for k in merged[group]:
                    if k in saved[group]:
                        merged[group][k] = saved[group][k]
    return merged


def _redact_upload_settings(full):
    return {
        "mode": full["mode"],
        "typeLimit": full["typeLimit"],
        "publicBaseUrl": full["publicBaseUrl"],
        "localDir": full["localDir"],
        "maxImageMb": full["maxImageMb"],
        "maxMediaMb": full["maxMediaMb"],
        "maxOtherMb": full["maxOtherMb"],
        "cos": {
            "accessKey": full["cos"]["accessKey"],
            "hasSecretKey": bool(full["cos"]["secretKey"]),
            "region": full["cos"]["region"],
            "bucket": full["cos"]["bucket"],
            "domain": full["cos"]["domain"],
            "folder": full["cos"]["folder"],
        },
        "oss": {
            "endpoint": full["oss"]["endpoint"],
            "accessKeyId": full["oss"]["accessKeyId"],
            "hasAccessKeySecret": bool(full["oss"]["accessKeySecret"]),
            "bucket": full["oss"]["bucket"],
            "domain": full["oss"]["domain"],
            "folder": full["oss"]["folder"],
        },
        "qiniu": {
            "domain": full["qiniu"]["domain"],
            "accessKey": full["qiniu"]["accessKey"],
            "hasSecretKey": bool(full["qiniu"]["secretKey"]),
            "bucket": full["qiniu"]["bucket"],
            "uploadHost": full["qiniu"]["uploadHost"],
        },
        "ftp": {
            "host": full["ftp"]["host"],
            "port": full["ftp"]["port"],
            "username": full["ftp"]["username"],
            "hasPassword": bool(full["ftp"]["password"]),
            "rootDir": full["ftp"]["rootDir"],
            "passive": bool(full["ftp"]["passive"]),
            "useTls": bool(full["ftp"]["useTls"]),
        },
    }


def upload_settings(db, *, include_secrets=False):
    row = db.execute("SELECT data FROM upload_settings WHERE id=1").fetchone()
    try:
        full = _merge_upload_settings(json.loads(row["data"]) if row else {})
    except ValueError:
        full = _merge_upload_settings({})
    return full if include_secrets else _redact_upload_settings(full)


def upload_max_request_bytes(db):
    cfg = upload_settings(db)
    peak_mb = max(cfg["maxImageMb"], cfg["maxMediaMb"], cfg["maxOtherMb"], 1)
    return min(peak_mb, 2048) * 1024 * 1024 + 256 * 1024


def save_upload_settings(db, body):
    if not isinstance(body, dict):
        raise RequestError(400, "上传设置参数无效")
    if body.get("reset") is True:
        fresh = _merge_upload_settings({})
        db.execute(
            """INSERT INTO upload_settings (id, data, updated_at) VALUES (1, ?, ?)
               ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at""",
            (json.dumps(fresh, ensure_ascii=False), now_text()),
        )
        return _redact_upload_settings(fresh)

    cur = upload_settings(db, include_secrets=True)
    section = body.get("section", "all")
    if section not in ("all", "general", "cos", "oss", "qiniu", "ftp"):
        raise RequestError(400, "配置分组无效")

    if section in ("all", "general"):
        mode = body.get("mode", cur["mode"])
        if mode not in UPLOAD_MODES:
            raise RequestError(400, "不支持的上传模式")
        type_limit = body.get("typeLimit", cur["typeLimit"])
        if type_limit not in UPLOAD_TYPE_LIMITS:
            raise RequestError(400, "文件类型上传限制无效")
        public_base = _clean_http_url(body.get("publicBaseUrl", cur["publicBaseUrl"]), "本地或 FTP 访问地址", require_trailing_slash=True)
        local_dir = _clean_text_field(body.get("localDir", cur["localDir"]), "本地存储地址", 400)
        if local_dir and ".." in Path(local_dir).parts:
            raise RequestError(400, "本地存储地址不能包含上级目录跳转 (..)")
        for key, label, cap in (
            ("maxImageMb", "图片最大上传大小", 500),
            ("maxMediaMb", "媒体最大上传大小", 2048),
            ("maxOtherMb", "其他文件最大上传大小", 2048),
        ):
            raw_num = body.get(key, cur[key])
            if type(raw_num) is not int or not 1 <= raw_num <= cap:
                raise RequestError(400, f"{label}须为 1–{cap} 的整数（MB）")
            cur[key] = raw_num
        cur["mode"] = mode
        cur["typeLimit"] = type_limit
        cur["publicBaseUrl"] = public_base
        cur["localDir"] = local_dir

    if section in ("all", "cos"):
        src = body.get("cos", body if section == "cos" else {})
        if not isinstance(src, dict):
            raise RequestError(400, "COS 配置格式无效")
        clear = bool(src.get("clearSecretKey", False))
        new_secret = _clean_text_field(src.get("secretKey", ""), "COS SecretKey", 256)
        cur["cos"] = {
            "accessKey": _clean_text_field(src.get("accessKey", cur["cos"]["accessKey"]), "COS AccessKey", 256),
            "secretKey": "" if clear else (new_secret or cur["cos"]["secretKey"]),
            "region": _clean_host(src.get("region", cur["cos"]["region"]), "COS 地域节点"),
            "bucket": _clean_text_field(src.get("bucket", cur["cos"]["bucket"]), "COS 存储桶名称", 128),
            "domain": _clean_http_url(src.get("domain", cur["cos"]["domain"]), "COS 访问地址", require_trailing_slash=False),
            "folder": _clean_folder(src.get("folder", cur["cos"]["folder"]), "COS 文件夹名称"),
        }

    if section in ("all", "oss"):
        src = body.get("oss", body if section == "oss" else {})
        if not isinstance(src, dict):
            raise RequestError(400, "OSS 配置格式无效")
        clear = bool(src.get("clearAccessKeySecret", False))
        new_secret = _clean_text_field(src.get("accessKeySecret", ""), "OSS AccessKeySecret", 256)
        cur["oss"] = {
            "endpoint": _clean_host(src.get("endpoint", cur["oss"]["endpoint"]), "OSS 地域节点 Endpoint"),
            "accessKeyId": _clean_text_field(src.get("accessKeyId", cur["oss"]["accessKeyId"]), "OSS AccessKeyId", 256),
            "accessKeySecret": "" if clear else (new_secret or cur["oss"]["accessKeySecret"]),
            "bucket": _clean_text_field(src.get("bucket", cur["oss"]["bucket"]), "OSS 存储桶名称", 128),
            "domain": _clean_http_url(src.get("domain", cur["oss"]["domain"]), "OSS 访问地址", require_trailing_slash=True),
            "folder": _clean_folder(src.get("folder", cur["oss"]["folder"]), "OSS 文件夹名称"),
        }

    if section in ("all", "qiniu"):
        src = body.get("qiniu", body if section == "qiniu" else {})
        if not isinstance(src, dict):
            raise RequestError(400, "七牛云配置格式无效")
        clear = bool(src.get("clearSecretKey", False))
        new_secret = _clean_text_field(src.get("secretKey", ""), "七牛云 SecretKey", 256)
        up_host = _clean_http_url(src.get("uploadHost", cur["qiniu"]["uploadHost"]), "七牛上传节点", require_trailing_slash=False) or "https://up.qiniup.com"
        if up_host not in QINIU_UPLOAD_HOSTS:
            raise RequestError(400, "请选择有效的七牛云上传区域节点")
        cur["qiniu"] = {
            "domain": _clean_http_url(src.get("domain", cur["qiniu"]["domain"]), "七牛云访问域名", require_trailing_slash=False),
            "accessKey": _clean_text_field(src.get("accessKey", cur["qiniu"]["accessKey"]), "七牛云 AccessKey", 256),
            "secretKey": "" if clear else (new_secret or cur["qiniu"]["secretKey"]),
            "bucket": _clean_text_field(src.get("bucket", cur["qiniu"]["bucket"]), "七牛云存储桶名称", 128),
            "uploadHost": up_host,
        }

    if section in ("all", "ftp"):
        src = body.get("ftp", body if section == "ftp" else {})
        if not isinstance(src, dict):
            raise RequestError(400, "FTP 配置格式无效")
        clear = bool(src.get("clearPassword", False))
        new_pwd = _clean_text_field(src.get("password", ""), "FTP 密码", 256)
        port = src.get("port", cur["ftp"]["port"])
        if type(port) is not int or not 1 <= port <= 65535:
            raise RequestError(400, "FTP 端口号须为 1–65535 的整数")
        passive = src.get("passive", cur["ftp"]["passive"])
        use_tls = src.get("useTls", cur["ftp"]["useTls"])
        if not isinstance(passive, bool) or not isinstance(use_tls, bool):
            raise RequestError(400, "FTP 模式开关须为布尔值")
        root_dir = _clean_text_field(src.get("rootDir", cur["ftp"]["rootDir"]), "FTP 根目录", 200)
        if root_dir and (".." in root_dir or "\\" in root_dir):
            raise RequestError(400, "FTP 根目录格式无效")
        cur["ftp"] = {
            "host": _clean_host(src.get("host", cur["ftp"]["host"]), "FTP 地址"),
            "port": port,
            "username": _clean_text_field(src.get("username", cur["ftp"]["username"]), "FTP 用户名", 160),
            "password": "" if clear else (new_pwd or cur["ftp"]["password"]),
            "rootDir": root_dir,
            "passive": passive,
            "useTls": use_tls,
        }

    db.execute(
        """INSERT INTO upload_settings (id, data, updated_at) VALUES (1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at""",
        (json.dumps(cur, ensure_ascii=False), now_text()),
    )
    return _redact_upload_settings(cur)


def _object_key(folder, storage_name):
    return f"{folder}/{storage_name}" if folder else storage_name


def _cos_auth_header(secret_id, secret_key, method, path, host, now_ts=None):
    ts = int(now_ts if now_ts is not None else time.time())
    key_time = f"{ts - 60};{ts + 600}"
    sign_key = hmac.new(secret_key.encode("utf-8"), key_time.encode("utf-8"), sha1).hexdigest()
    http_str = f"{method.lower()}\n{path}\n\nhost={quote(host.lower(), safe='')}\n"
    str_to_sign = f"sha1\n{key_time}\n{sha1(http_str.encode('utf-8')).hexdigest()}\n"
    signature = hmac.new(sign_key.encode("utf-8"), str_to_sign.encode("utf-8"), sha1).hexdigest()
    return (
        f"q-sign-algorithm=sha1&q-ak={secret_id}&q-sign-time={key_time}"
        f"&q-key-time={key_time}&q-header-list=host&q-url-param-list=&q-signature={signature}"
    )


def _upload_cos(cfg, storage_name, mime, data):
    cos = cfg["cos"]
    if not (cos["accessKey"] and cos["secretKey"] and cos["region"] and cos["bucket"]):
        raise RequestError(503, "腾讯云 COS 尚未完成配置，请在后台「上传配置 → COS模式」补全参数")
    key = _object_key(cos["folder"], storage_name)
    host = f"{cos['bucket']}.cos.{cos['region']}.myqcloud.com"
    path = "/" + quote(key, safe="/")
    auth = _cos_auth_header(cos["accessKey"], cos["secretKey"], "PUT", path, host)
    req = Request(
        f"https://{host}{path}", data=data, method="PUT",
        headers={"Host": host, "Authorization": auth, "Content-Type": mime},
    )
    try:
        with urlopen(req, timeout=30) as resp:
            if resp.status not in (200, 201, 204):
                raise RequestError(502, "腾讯云 COS 上传返回异常状态")
    except (HTTPError, URLError, OSError) as cause:
        raise RequestError(502, f"腾讯云 COS 上传失败：{cause}") from cause
    base = cos["domain"].rstrip("/") if cos["domain"] else f"https://{host}"
    return f"{base}/{key}", key


def _oss_auth_header(access_key_id, access_key_secret, method, content_type, date_hdr, bucket, key):
    canonical_res = f"/{bucket}/{key}"
    string_to_sign = f"{method}\n\n{content_type}\n{date_hdr}\n{canonical_res}"
    sig = base64.b64encode(
        hmac.new(access_key_secret.encode("utf-8"), string_to_sign.encode("utf-8"), sha1).digest()
    ).decode("ascii")
    return f"OSS {access_key_id}:{sig}"


def _upload_oss(cfg, storage_name, mime, data):
    oss = cfg["oss"]
    if not (oss["endpoint"] and oss["accessKeyId"] and oss["accessKeySecret"] and oss["bucket"]):
        raise RequestError(503, "阿里云 OSS 尚未完成配置，请在后台「上传配置 → OSS模式」补全参数")
    key = _object_key(oss["folder"], storage_name)
    host = f"{oss['bucket']}.{oss['endpoint']}"
    date_hdr = formatdate(usegmt=True)
    auth = _oss_auth_header(oss["accessKeyId"], oss["accessKeySecret"], "PUT", mime, date_hdr, oss["bucket"], key)
    req = Request(
        f"https://{host}/{quote(key, safe='/')}", data=data, method="PUT",
        headers={"Host": host, "Date": date_hdr, "Content-Type": mime, "Authorization": auth},
    )
    try:
        with urlopen(req, timeout=30) as resp:
            if resp.status not in (200, 201, 204):
                raise RequestError(502, "阿里云 OSS 上传返回异常状态")
    except (HTTPError, URLError, OSError) as cause:
        raise RequestError(502, f"阿里云 OSS 上传失败：{cause}") from cause
    base = oss["domain"].rstrip("/") if oss["domain"] else f"https://{host}"
    return f"{base}/{key}", key


def _upload_qiniu(cfg, storage_name, mime, data):
    qn = cfg["qiniu"]
    if not (qn["domain"] and qn["accessKey"] and qn["secretKey"] and qn["bucket"]):
        raise RequestError(503, "七牛云存储尚未完成配置，请在后台「上传配置 → 七牛模式」补全参数")
    key = storage_name
    policy = json.dumps({"scope": f"{qn['bucket']}:{key}", "deadline": int(time.time()) + 3600}, separators=(",", ":")).encode("utf-8")
    enc_policy = base64.urlsafe_b64encode(policy).decode("ascii")
    sign = base64.urlsafe_b64encode(hmac.new(qn["secretKey"].encode("utf-8"), enc_policy.encode("ascii"), sha1).digest()).decode("ascii")
    token = f"{qn['accessKey']}:{sign}:{enc_policy}"
    boundary = f"----XunweiQiniu{uuid4().hex}"
    body = (
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"token\"\r\n\r\n{token}\r\n"
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"key\"\r\n\r\n{key}\r\n"
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{storage_name}\"\r\n"
        f"Content-Type: {mime}\r\n\r\n"
    ).encode("utf-8") + data + f"\r\n--{boundary}--\r\n".encode("utf-8")
    req = Request(
        qn["uploadHost"], data=body, method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    try:
        with urlopen(req, timeout=30) as resp:
            if resp.status not in (200, 201):
                raise RequestError(502, "七牛云上传返回异常状态")
    except (HTTPError, URLError, OSError) as cause:
        raise RequestError(502, f"七牛云上传失败：{cause}") from cause
    return f"{qn['domain'].rstrip('/')}/{key}", key


def _upload_ftp(cfg, storage_name, data):
    ftp_cfg = cfg["ftp"]
    if not (ftp_cfg["host"] and ftp_cfg["username"]):
        raise RequestError(503, "远程 FTP 尚未完成配置，请在后台「上传配置 → FTP模式」补全参数")
    if not cfg["publicBaseUrl"]:
        raise RequestError(503, "使用 FTP 模式时，请先在「上传设置」填写访问地址")
    ftp_cls = ftplib.FTP_TLS if ftp_cfg["useTls"] else ftplib.FTP
    client = ftp_cls()
    try:
        client.connect(ftp_cfg["host"], int(ftp_cfg["port"]), timeout=15)
        client.login(ftp_cfg["username"], ftp_cfg["password"])
        if ftp_cfg["useTls"] and hasattr(client, "prot_p"):
            client.prot_p()
        client.set_pasv(bool(ftp_cfg["passive"]))
        root_dir = ftp_cfg["rootDir"].strip()
        if root_dir:
            for part in [p for p in root_dir.split("/") if p]:
                try:
                    client.cwd(part)
                except ftplib.error_perm:
                    client.mkd(part)
                    client.cwd(part)
        client.storbinary(f"STOR {storage_name}", io.BytesIO(data))
        client.quit()
    except (ftplib.all_errors, OSError) as cause:
        try:
            client.close()
        except Exception:
            pass
        raise RequestError(502, f"远程 FTP 上传失败：{cause}") from cause
    return f"{cfg['publicBaseUrl'].rstrip('/')}/{storage_name}", storage_name


def upload_url(row):
    remote = row["remote_url"] if "remote_url" in row.keys() else ""
    if remote:
        return remote
    return f"/api/uploads/{row['id']}.{row['ext']}"


def upload_payload(row, *, include_uploader=False):
    payload = {
        "id": row["id"],
        "filename": row["filename"],
        "category": row["category"],
        "mime": row["mime"],
        "ext": row["ext"],
        "size": row["size"],
        "url": upload_url(row),
        "storageMode": row["storage_mode"] if "storage_mode" in row.keys() else "local",
        "createdAt": row["created_at"],
    }
    if include_uploader and "username" in row.keys():
        payload["uploader"] = row["nickname"] or row["username"]
    return payload


def save_upload(db, data_dir, user, filename, data, *, allowed_categories=None):
    cfg = upload_settings(db, include_secrets=True)
    raw_ext = Path(filename.replace("\\", "/")).suffix.lower().lstrip(".")
    if raw_ext not in ALLOWED_UPLOADS:
        raise RequestError(400, f"不支持的文件格式 .{raw_ext or '未知'}；支持常见图片、视频、音频和办公文档")
    category, mime, _default_max = ALLOWED_UPLOADS[raw_ext]
    if category not in UPLOAD_TYPE_LIMITS.get(cfg["typeLimit"], UPLOAD_TYPE_LIMITS["all"]):
        raise RequestError(400, "当前站点的上传类型限制不允许上传此类型文件")
    if allowed_categories and category not in allowed_categories:
        raise RequestError(400, "当前入口不支持此类文件类型")
    max_mb = cfg["maxImageMb"] if category == "image" else (cfg["maxMediaMb"] if category in ("video", "audio") else cfg["maxOtherMb"])
    max_size = max_mb * 1024 * 1024
    if len(data) > max_size:
        raise RequestError(413, f"文件大小超出限制（当前允许最大 {max_mb} MB）")
    if not _validate_magic(raw_ext, data):
        raise RequestError(400, "文件内容与扩展名不匹配或文件已损坏")
    if user["role"] != "admin":
        count = db.execute("SELECT COUNT(*) FROM uploaded_files WHERE uploader=?", (user["id"],)).fetchone()[0]
        if count >= 200:
            raise RequestError(409, "单个账号最多保留 200 个上传文件，请先清理旧文件")

    file_id = str(uuid4())
    storage_ext = "jpg" if raw_ext == "jpeg" else raw_ext
    storage_name = f"{file_id}.{storage_ext}"
    mode = cfg["mode"]
    remote_url = ""
    storage_dir_text = ""
    saved_target = None

    if mode == "local":
        uploads_dir = Path(cfg["localDir"]).resolve() if cfg["localDir"] else (Path(data_dir) / "uploads").resolve()
        try:
            uploads_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        except OSError as cause:
            raise RequestError(503, f"无法创建本地存储目录：{cause}") from cause
        target = (uploads_dir / storage_name).resolve()
        if not target.is_relative_to(uploads_dir):
            raise RequestError(400, "文件路径无效")
        tmp = uploads_dir / f".{file_id}.tmp"
        try:
            tmp.write_bytes(data)
            tmp.replace(target)
        except OSError as cause:
            tmp.unlink(missing_ok=True)
            raise RequestError(503, "保存上传文件失败，请稍后重试") from cause
        saved_target = target
        storage_dir_text = str(uploads_dir) if cfg["localDir"] else ""
        if cfg["publicBaseUrl"]:
            remote_url = f"{cfg['publicBaseUrl'].rstrip('/')}/{storage_name}"
    elif mode == "cos":
        remote_url, storage_name = _upload_cos(cfg, storage_name, mime, data)
    elif mode == "oss":
        remote_url, storage_name = _upload_oss(cfg, storage_name, mime, data)
    elif mode == "qiniu":
        remote_url, storage_name = _upload_qiniu(cfg, storage_name, mime, data)
    elif mode == "ftp":
        remote_url, storage_name = _upload_ftp(cfg, storage_name, data)
    else:
        raise RequestError(400, "不支持的上传模式")

    clean_name = _clean_display_name(filename, storage_ext)
    digest = sha256(data).hexdigest()
    stamp = now_text()
    try:
        db.execute(
            """INSERT INTO uploaded_files
               (id, uploader, filename, category, mime, ext, size, storage_name, sha256, created_at, storage_mode, remote_url, storage_dir)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (file_id, user["id"], clean_name, category, mime, storage_ext, len(data),
             storage_name, digest, stamp, mode, remote_url, storage_dir_text),
        )
    except Exception:
        if saved_target:
            saved_target.unlink(missing_ok=True)
        raise
    row = db.execute("SELECT * FROM uploaded_files WHERE id=?", (file_id,)).fetchone()
    return upload_payload(row)


def get_upload(db, data_dir, file_id):
    if not UPLOAD_ID.fullmatch(file_id):
        raise RequestError(404, "找不到这个文件")
    row = db.execute("SELECT * FROM uploaded_files WHERE id=?", (file_id,)).fetchone()
    if row is None:
        raise RequestError(404, "找不到这个文件")
    if row["storage_mode"] != "local":
        raise RequestError(404, "该文件保存在远程存储服务中")
    uploads_dir = Path(row["storage_dir"]).resolve() if row["storage_dir"] else (Path(data_dir) / "uploads").resolve()
    file_path = (uploads_dir / row["storage_name"]).resolve()
    if not file_path.is_file() or not file_path.is_relative_to(uploads_dir):
        raise RequestError(404, "文件已不存在")
    return row, file_path


def list_uploads(db, page, *, q="", category="", uploader=None, admin=False):
    constraints, params = [], []
    if uploader is not None:
        constraints.append("f.uploader=?")
        params.append(uploader)
    if category:
        if category not in ("image", "video", "audio", "document"):
            raise RequestError(400, "文件分类无效")
        constraints.append("f.category=?")
        params.append(category)
    term = (q or "").strip().lower()[:100]
    if term:
        if admin:
            constraints.append("(instr(lower(f.filename), ?)>0 OR instr(lower(u.username), ?)>0 OR instr(lower(u.nickname), ?)>0)")
            params.extend([term, term, term])
        else:
            constraints.append("instr(lower(f.filename), ?)>0")
            params.append(term)
    where = " AND ".join(constraints) or "1=1"
    rows = db.execute(
        f"""SELECT f.*, u.username, u.nickname FROM uploaded_files f
            JOIN users u ON f.uploader=u.id
            WHERE {where}
            ORDER BY f.created_at DESC, f.id DESC LIMIT ? OFFSET ?""",
        (*params, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    ).fetchall()
    result = {
        "rows": [upload_payload(r, include_uploader=admin) for r in rows[:PAGE_SIZE]],
        "page": page,
        "more": len(rows) > PAGE_SIZE,
    }
    if admin:
        stats = db.execute(
            "SELECT COUNT(*) AS total, COALESCE(SUM(size), 0) AS totalBytes FROM uploaded_files"
        ).fetchone()
        by_cat = {
            r["category"]: r["cnt"]
            for r in db.execute("SELECT category, COUNT(*) AS cnt FROM uploaded_files GROUP BY category")
        }
        result["stats"] = {
            "total": stats["total"],
            "totalBytes": stats["totalBytes"],
            "image": by_cat.get("image", 0),
            "video": by_cat.get("video", 0),
            "audio": by_cat.get("audio", 0),
            "document": by_cat.get("document", 0),
        }
    return result


def delete_upload(db, data_dir, file_id, user):
    if not UPLOAD_ID.fullmatch(file_id):
        raise RequestError(404, "找不到这个文件")
    row = db.execute("SELECT * FROM uploaded_files WHERE id=?", (file_id,)).fetchone()
    if row is None:
        raise RequestError(404, "找不到这个文件")
    if user["role"] != "admin" and row["uploader"] != user["id"]:
        raise RequestError(403, "无权删除此文件")
    db.execute("DELETE FROM uploaded_files WHERE id=?", (file_id,))
    if row["storage_mode"] == "local":
        uploads_dir = Path(row["storage_dir"]).resolve() if row["storage_dir"] else (Path(data_dir) / "uploads").resolve()
        file_path = (uploads_dir / row["storage_name"]).resolve()
        if file_path.is_relative_to(uploads_dir):
            file_path.unlink(missing_ok=True)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Document Importer (.docx / .md / .txt -> Markdown)
# ---------------------------------------------------------------------------

W_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
R_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def _decode_text_bytes(data):
    for enc in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    raise RequestError(400, "无法识别该文本文档的字符编码，请另存为 UTF-8 后重试")


def _extract_docx_markdown(data):
    if len(data) > 10 * 1024 * 1024:
        raise RequestError(413, "导入文档不能超过 10 MB")
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise RequestError(400, "无法读取该 DOCX 文件，请确认未加密且格式有效") from None
    with zf:
        if "word/document.xml" not in zf.namelist():
            raise RequestError(400, "DOCX 文件缺少正文内容")
        info = zf.getinfo("word/document.xml")
        if info.file_size > 15 * 1024 * 1024:
            raise RequestError(413, "文档正文过大，请拆分后导入")
        xml_bytes = zf.read(info)
        rels = {}
        if "word/_rels/document.xml.rels" in zf.namelist():
            rel_info = zf.getinfo("word/_rels/document.xml.rels")
            if rel_info.file_size <= 2 * 1024 * 1024:
                try:
                    rel_root = ET.fromstring(zf.read(rel_info))
                    for rel in rel_root:
                        rid = rel.attrib.get("Id")
                        target = rel.attrib.get("Target", "")
                        if rid and target.startswith(("http://", "https://")):
                            rels[rid] = target
                except ET.ParseError:
                    pass
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError:
        raise RequestError(400, "DOCX 文档结构解析失败") from None

    body = root.find(f"{W_NS}body")
    if body is None:
        return ""

    def run_text(run):
        chunks = []
        for child in run:
            if child.tag == f"{W_NS}t" and child.text:
                chunks.append(child.text)
            elif child.tag == f"{W_NS}tab":
                chunks.append("    ")
            elif child.tag == f"{W_NS}br":
                chunks.append("\n")
        text = "".join(chunks)
        if not text:
            return ""
        rpr = run.find(f"{W_NS}rPr")
        if rpr is not None:
            bold = rpr.find(f"{W_NS}b")
            italic = rpr.find(f"{W_NS}i")
            is_bold = bold is not None and bold.attrib.get(f"{W_NS}val", "1") not in ("0", "false")
            is_italic = italic is not None and italic.attrib.get(f"{W_NS}val", "1") not in ("0", "false")
            stripped = text.strip()
            if stripped:
                lead = text[:len(text) - len(text.lstrip())]
                trail = text[len(text.rstrip()):]
                inner = stripped
                if is_bold and is_italic:
                    inner = f"***{inner}***"
                elif is_bold:
                    inner = f"**{inner}**"
                elif is_italic:
                    inner = f"*{inner}*"
                text = f"{lead}{inner}{trail}"
        return text

    def para_text(p):
        parts = []
        for child in p:
            if child.tag == f"{W_NS}r":
                parts.append(run_text(child))
            elif child.tag == f"{W_NS}hyperlink":
                link_inner = "".join(run_text(r) for r in child.findall(f"{W_NS}r")).strip()
                rid = child.attrib.get(f"{R_NS}id", "")
                href = rels.get(rid, "")
                if link_inner and href:
                    parts.append(f"[{link_inner}]({href})")
                elif link_inner:
                    parts.append(link_inner)
        return "".join(parts).strip()

    lines = []
    for elem in body:
        if elem.tag == f"{W_NS}p":
            content = para_text(elem)
            if not content:
                continue
            ppr = elem.find(f"{W_NS}pPr")
            style = ""
            is_list = False
            if ppr is not None:
                pstyle = ppr.find(f"{W_NS}pStyle")
                if pstyle is not None:
                    style = (pstyle.attrib.get(f"{W_NS}val") or "").lower()
                if ppr.find(f"{W_NS}numPr") is not None:
                    is_list = True
            if style in ("heading1", "1", "title") or style.startswith("heading 1"):
                lines.append(f"# {content.replace('**', '')}")
            elif style in ("heading2", "2", "subtitle") or style.startswith(("heading 2", "heading3", "heading 3")):
                lines.append(f"## {content.replace('**', '')}")
            elif "quote" in style:
                lines.append(f"> {content}")
            elif is_list:
                lines.append(f"- {content}")
            else:
                lines.append(content)
        elif elem.tag == f"{W_NS}tbl":
            rows = []
            for tr in elem.findall(f"{W_NS}tr"):
                cells = []
                for tc in tr.findall(f"{W_NS}tc"):
                    cell_text = " ".join(para_text(p) for p in tc.findall(f"{W_NS}p")).strip()
                    cells.append(cell_text.replace("|", "\\|").replace("\n", " "))
                if cells:
                    rows.append(cells)
            if rows:
                cols = max(len(r) for r in rows)
                norm = [r + [""] * (cols - len(r)) for r in rows]
                table_lines = [
                    "| " + " | ".join(norm[0]) + " |",
                    "| " + " | ".join(["---"] * cols) + " |",
                    *("| " + " | ".join(r) + " |" for r in norm[1:]),
                ]
                lines.append("\n".join(table_lines))
    return "\n\n".join(lines)[:90_000]


def import_document(filename, data):
    ext = Path(filename.replace("\\", "/")).suffix.lower().lstrip(".")
    if ext not in ("md", "markdown", "txt", "docx"):
        raise RequestError(400, "文档导入支持 .docx、.md 和 .txt 格式")
    if not data:
        raise RequestError(400, "导入文档为空")
    if len(data) > 10 * 1024 * 1024:
        raise RequestError(413, "导入文档不能超过 10 MB")
    if ext == "docx":
        content = _extract_docx_markdown(data)
    else:
        content = _decode_text_bytes(data).replace("\x00", "")[:90_000]
    return {"filename": _clean_display_name(filename, ext), "format": ext, "markdown": content}


# ---------------------------------------------------------------------------
# Danmaku Settings, Pool, Submission, Reporting & Admin Backend
# ---------------------------------------------------------------------------

def _merge_danmaku_settings(saved):
    merged = {**DEFAULT_DANMAKU_SETTINGS, "ads": {**DEFAULT_DANMAKU_SETTINGS["ads"]}}
    if isinstance(saved, dict):
        for key in ("danmuon", "requireLogin", "color", "logo", "waittime", "sendtime", "dmrule", "pbgjz"):
            if key in saved:
                merged[key] = saved[key]
        if isinstance(saved.get("ads"), dict):
            for key in merged["ads"]:
                if key in saved["ads"]:
                    merged["ads"][key] = saved["ads"][key]
    return merged


def danmaku_settings(db):
    row = db.execute("SELECT data FROM danmaku_settings WHERE id=1").fetchone()
    if row is None:
        return _merge_danmaku_settings({})
    try:
        return _merge_danmaku_settings(json.loads(row["data"]))
    except ValueError:
        return _merge_danmaku_settings({})


def save_danmaku_settings(db, body):
    if not isinstance(body, dict):
        raise RequestError(400, "配置参数无效")
    if body.get("reset") is True:
        settings = _merge_danmaku_settings({})
        db.execute(
            """INSERT INTO danmaku_settings (id, data, updated_at) VALUES (1, ?, ?)
               ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at""",
            (json.dumps(settings, ensure_ascii=False), now_text()),
        )
        return settings
    current = danmaku_settings(db)
    danmuon = body.get("danmuon", current["danmuon"])
    require_login = body.get("requireLogin", current["requireLogin"])
    if not isinstance(danmuon, bool) or not isinstance(require_login, bool):
        raise RequestError(400, "开关项必须为布尔值")
    color = str(body.get("color", current["color"])).strip()
    if not HEX_COLOR.fullmatch(color):
        raise RequestError(400, "主题颜色请使用十六进制色值，例如 #00a1d6")
    logo = safe_media_url(body.get("logo", current["logo"]), allow_empty=True, label="播放器 LOGO 地址")
    dmrule = safe_media_url(body.get("dmrule", current["dmrule"]), allow_empty=True, label="弹幕礼仪链接")
    waittime = body.get("waittime", current["waittime"])
    sendtime = body.get("sendtime", current["sendtime"])
    if type(waittime) is not int or not 0 <= waittime <= 30:
        raise RequestError(400, "加载等待时间须为 0–30 的整数（秒）")
    if type(sendtime) is not int or not 0 <= sendtime <= 120:
        raise RequestError(400, "弹幕发送间隔须为 0–120 的整数（秒）")
    pbgjz = body.get("pbgjz", current["pbgjz"])
    if not isinstance(pbgjz, str) or len(pbgjz) > 2000 or "\x00" in pbgjz:
        raise RequestError(400, "禁用关键字最多 2000 个字符")
    pbgjz = ",".join(part.strip() for part in pbgjz.replace("，", ",").split(",") if part.strip())

    raw_ads = body.get("ads", current["ads"])
    if not isinstance(raw_ads, dict):
        raise RequestError(400, "贴片广告设置格式无效")
    ads_cur = current["ads"]
    ads_state = raw_ads.get("state", ads_cur["state"])
    pause_state = raw_ads.get("pauseState", ads_cur["pauseState"])
    if not isinstance(ads_state, bool) or not isinstance(pause_state, bool):
        raise RequestError(400, "贴片开关必须为布尔值")
    ads_type = raw_ads.get("type", ads_cur["type"])
    if ads_type not in ("pic", "vod"):
        raise RequestError(400, "贴片类型须为图片或视频")
    pic_time = raw_ads.get("picTime", ads_cur["picTime"])
    if type(pic_time) is not int or not 1 <= pic_time <= 30:
        raise RequestError(400, "图片贴片时长须为 1–30 秒")
    ads = {
        "state": ads_state,
        "type": ads_type,
        "picTime": pic_time,
        "picImg": safe_media_url(raw_ads.get("picImg", ads_cur["picImg"]), allow_empty=True, label="图片贴片地址"),
        "picLink": safe_media_url(raw_ads.get("picLink", ads_cur["picLink"]), allow_empty=True, label="图片贴片跳转链接"),
        "vodUrl": safe_media_url(raw_ads.get("vodUrl", ads_cur["vodUrl"]), allow_empty=True, label="视频贴片地址"),
        "vodLink": safe_media_url(raw_ads.get("vodLink", ads_cur["vodLink"]), allow_empty=True, label="视频贴片跳转链接"),
        "pauseState": pause_state,
        "pausePic": safe_media_url(raw_ads.get("pausePic", ads_cur["pausePic"]), allow_empty=True, label="暂停图片地址"),
        "pauseLink": safe_media_url(raw_ads.get("pauseLink", ads_cur["pauseLink"]), allow_empty=True, label="暂停图片跳转链接"),
    }
    settings = {
        "danmuon": danmuon,
        "requireLogin": require_login,
        "color": color,
        "logo": logo,
        "waittime": waittime,
        "sendtime": sendtime,
        "dmrule": dmrule,
        "pbgjz": pbgjz,
        "ads": ads,
    }
    db.execute(
        """INSERT INTO danmaku_settings (id, data, updated_at) VALUES (1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at""",
        (json.dumps(settings, ensure_ascii=False), now_text()),
    )
    return settings


def _blocked_words(settings):
    raw = settings.get("pbgjz", "")
    return [w.strip().lower() for w in raw.replace("，", ",").split(",") if w.strip()]


def _danmaku_row(row, *, include_ip=False):
    item = {
        "id": row["id"],
        "poolId": row["pool_id"],
        "time": round(float(row["videotime"]), 2),
        "type": row["type"],
        "color": row["color"],
        "size": row["size"],
        "text": row["text"],
        "author": row["author"],
        "createdAt": row["created_at"],
    }
    if include_ip:
        item["ip"] = row["ip"]
    return item


def _validate_pool_id(pool_id):
    if not isinstance(pool_id, str) or not POOL_ID.fullmatch(pool_id):
        raise RequestError(400, "弹幕池标识无效")
    return pool_id


def _validate_color(value):
    cleaned = str(value or "#ffffff").strip()
    if HEX_COLOR.fullmatch(cleaned) or RGB_COLOR.fullmatch(cleaned):
        return cleaned
    raise RequestError(400, "弹幕颜色格式无效")


def list_pool_danmaku(db, pool_id):
    pool_id = _validate_pool_id(pool_id)
    rows = db.execute(
        """SELECT id, pool_id, videotime, type, color, size, text, author, created_at
           FROM danmaku_items WHERE pool_id=? ORDER BY videotime ASC, id ASC LIMIT 3000""",
        (pool_id,),
    ).fetchall()
    return {
        "poolId": pool_id,
        "total": len(rows),
        "items": [_danmaku_row(r) for r in rows],
    }


def add_danmaku(db, body, user, ip):
    settings = danmaku_settings(db)
    if not settings["danmuon"]:
        raise RequestError(403, "弹幕功能已由管理员暂时关闭")
    if settings["requireLogin"] and user is None:
        raise RequestError(401, "请登录后再发送弹幕")
    pool_id = _validate_pool_id(body.get("poolId"))
    text = body.get("text")
    if not isinstance(text, str) or "\x00" in text:
        raise RequestError(400, "请输入弹幕内容")
    text = " ".join(text.split())
    if not 1 <= len(text) <= 120:
        raise RequestError(400, "弹幕内容须为 1–120 个字符")
    lower_text = text.lower()
    for word in _blocked_words(settings):
        if word and word in lower_text:
            raise RequestError(400, "弹幕包含被禁用的词语，请规范用语后再发送")
    dm_type = body.get("type", "right")
    if dm_type not in ALLOWED_TYPES:
        raise RequestError(400, "弹幕模式无效")
    color = _validate_color(body.get("color", "#ffffff"))
    size = str(body.get("size", "22px")).strip()
    if size not in ALLOWED_SIZES:
        size = "22px"
    videotime = body.get("time", 0)
    if type(videotime) not in (int, float) or not 0 <= float(videotime) <= 86400:
        raise RequestError(400, "视频时间点无效")
    now = time.time()
    interval = settings["sendtime"]
    if interval > 0 and (user is None or user["role"] != "admin"):
        prev = db.execute("SELECT last_sent FROM danmaku_rate_limits WHERE ip=?", (ip,)).fetchone()
        if prev is not None and now - prev["last_sent"] < interval:
            wait = max(1, int(interval - (now - prev["last_sent"]) + 0.99))
            raise RequestError(429, f"发送太快了，请 {wait} 秒后再试")
        db.execute(
            """INSERT INTO danmaku_rate_limits (ip, last_sent) VALUES (?, ?)
               ON CONFLICT(ip) DO UPDATE SET last_sent=excluded.last_sent""",
            (ip, now),
        )
    author = (user["nickname"] or user["username"]) if user else "游客"
    user_id = user["id"] if user else None
    stamp = now_text()
    cur = db.execute(
        """INSERT INTO danmaku_items (pool_id, videotime, type, color, size, text, user_id, author, ip, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (pool_id, round(float(videotime), 2), dm_type, color, size, text, user_id, author, ip, stamp),
    )
    row = db.execute("SELECT * FROM danmaku_items WHERE id=?", (cur.lastrowid,)).fetchone()
    return {"item": _danmaku_row(row)}


def report_danmaku(db, body, user, ip):
    dm_id = body.get("danmakuId")
    if type(dm_id) is not int or dm_id < 1:
        raise RequestError(400, "弹幕编号无效")
    reason = str(body.get("reason", "")).strip()
    if reason not in REPORT_REASONS:
        raise RequestError(400, "请选择有效的举报原因")
    row = db.execute("SELECT id, pool_id, text FROM danmaku_items WHERE id=?", (dm_id,)).fetchone()
    if row is None:
        raise RequestError(404, "该弹幕不存在或已被删除")
    existing = db.execute(
        "SELECT 1 FROM danmaku_reports WHERE danmaku_id=? AND reporter_ip=?", (dm_id, ip)
    ).fetchone()
    if existing:
        return {"ok": True, "duplicate": True, "message": "已收到您的举报，请勿重复提交"}
    db.execute(
        """INSERT INTO danmaku_reports (danmaku_id, pool_id, text, reason, reporter_ip, reporter_user, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (dm_id, row["pool_id"], row["text"], reason, ip, user["id"] if user else None, now_text()),
    )
    return {"ok": True, "message": "举报成功，感谢您共同维护弹幕环境"}


def admin_list_danmaku(db, page, *, q="", pool_id="", dish_names=None):
    constraints, params = [], []
    if pool_id:
        constraints.append("pool_id=?")
        params.append(_validate_pool_id(pool_id))
    term = (q or "").strip().lower()[:100]
    if term:
        constraints.append("(instr(lower(pool_id), ?)>0 OR instr(lower(text), ?)>0 OR instr(lower(author), ?)>0 OR instr(ip, ?)>0)")
        params.extend([term, term, term, term])
    where = " AND ".join(constraints) or "1=1"
    rows = db.execute(
        f"""SELECT * FROM danmaku_items WHERE {where}
            ORDER BY id DESC LIMIT ? OFFSET ?""",
        (*params, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    ).fetchall()
    total = db.execute("SELECT COUNT(*) FROM danmaku_items").fetchone()[0]
    pools = db.execute("SELECT COUNT(DISTINCT pool_id) FROM danmaku_items").fetchone()[0]
    reports = db.execute("SELECT COUNT(*) FROM danmaku_reports").fetchone()[0]
    names = dish_names or {}
    items = []
    for r in rows[:PAGE_SIZE]:
        entry = _danmaku_row(r, include_ip=True)
        entry["dishName"] = names.get(r["pool_id"], "")
        items.append(entry)
    return {
        "rows": items,
        "page": page,
        "more": len(rows) > PAGE_SIZE,
        "stats": {"total": total, "pools": pools, "reports": reports},
    }


def admin_edit_danmaku(db, dm_id, body):
    row = db.execute("SELECT * FROM danmaku_items WHERE id=?", (dm_id,)).fetchone()
    if row is None:
        raise RequestError(404, "未找到该条弹幕")
    text = body.get("text", row["text"])
    if not isinstance(text, str) or "\x00" in text:
        raise RequestError(400, "弹幕内容无效")
    text = " ".join(text.split())
    if not 1 <= len(text) <= 120:
        raise RequestError(400, "弹幕内容须为 1–120 个字符")
    color = _validate_color(body.get("color", row["color"]))
    dm_type = body.get("type", row["type"])
    if dm_type not in ALLOWED_TYPES:
        raise RequestError(400, "弹幕模式无效")
    size = str(body.get("size", row["size"])).strip()
    if size not in ALLOWED_SIZES:
        size = row["size"]
    db.execute(
        "UPDATE danmaku_items SET text=?, color=?, type=?, size=? WHERE id=?",
        (text, color, dm_type, size, dm_id),
    )
    db.execute("UPDATE danmaku_reports SET text=? WHERE danmaku_id=?", (text, dm_id))
    updated = db.execute("SELECT * FROM danmaku_items WHERE id=?", (dm_id,)).fetchone()
    return {"item": _danmaku_row(updated, include_ip=True)}


def admin_delete_danmaku(db, ids):
    if not isinstance(ids, list) or not 1 <= len(ids) <= 200 or any(type(i) is not int or i < 1 for i in ids):
        raise RequestError(400, "请选择要删除的弹幕")
    placeholders = ",".join("?" * len(ids))
    cur = db.execute(f"DELETE FROM danmaku_items WHERE id IN ({placeholders})", ids)
    return {"ok": True, "deleted": cur.rowcount}


def admin_list_reports(db, page, *, q="", dish_names=None):
    constraints, params = [], []
    term = (q or "").strip().lower()[:100]
    if term:
        constraints.append("(instr(lower(r.pool_id), ?)>0 OR instr(lower(r.text), ?)>0 OR instr(lower(r.reason), ?)>0)")
        params.extend([term, term, term])
    where = " AND ".join(constraints) or "1=1"
    rows = db.execute(
        f"""SELECT r.*, d.author AS danmaku_author, d.ip AS danmaku_ip, d.videotime
            FROM danmaku_reports r
            LEFT JOIN danmaku_items d ON r.danmaku_id=d.id
            WHERE {where}
            ORDER BY r.id DESC LIMIT ? OFFSET ?""",
        (*params, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
    ).fetchall()
    names = dish_names or {}
    items = [{
        "id": r["id"],
        "danmakuId": r["danmaku_id"],
        "poolId": r["pool_id"],
        "dishName": names.get(r["pool_id"], ""),
        "text": r["text"],
        "reason": r["reason"],
        "author": r["danmaku_author"] or "游客",
        "ip": r["danmaku_ip"] or "",
        "reporterIp": r["reporter_ip"],
        "time": round(float(r["videotime"]), 2) if r["videotime"] is not None else 0,
        "createdAt": r["created_at"],
    } for r in rows[:PAGE_SIZE]]
    return {"rows": items, "page": page, "more": len(rows) > PAGE_SIZE}


def admin_handle_report(db, report_id, action):
    if action not in ("dismiss", "delete"):
        raise RequestError(400, "操作类型无效")
    row = db.execute("SELECT id, danmaku_id FROM danmaku_reports WHERE id=?", (report_id,)).fetchone()
    if row is None:
        raise RequestError(404, "未找到该举报记录")
    if action == "dismiss":
        db.execute("DELETE FROM danmaku_reports WHERE id=?", (report_id,))
    else:
        db.execute("DELETE FROM danmaku_items WHERE id=?", (row["danmaku_id"],))
        db.execute("DELETE FROM danmaku_reports WHERE danmaku_id=?", (row["danmaku_id"],))
    return {"ok": True}
