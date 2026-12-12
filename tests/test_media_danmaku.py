import io
import json
from pathlib import Path
import tempfile
import time
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from uuid import uuid4
import zipfile

import app
import catalog_admin
from test_platform import Api


def build_multipart(filename, content, content_type="application/octet-stream", fields=None):
    boundary = "----XunweiTestBoundary987654"
    parts = []
    for k, v in (fields or {}).items():
        parts.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode("utf-8")
        )
    parts.append(
        (
            f"--{boundary}\r\n"
            f"Content-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\n"
            f"Content-Type: {content_type}\r\n\r\n"
        ).encode("utf-8") + content + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    return f"multipart/form-data; boundary={boundary}", b"".join(parts)


def sample_docx_bytes():
    buf = io.BytesIO()
    doc_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body>"
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>非遗技艺总览</w:t></w:r></w:p>'
        '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>核心工序</w:t></w:r><w:r><w:t>讲究火候与时间。</w:t></w:r></w:p>'
        "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>工序</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>要点</w:t></w:r></w:p></w:tc></w:tr>"
        "<w:tr><w:tc><w:p><w:r><w:t>炒青</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>锅温均匀</w:t></w:r></w:p></w:tc></w:tr></w:tbl>"
        "</w:body></w:document>"
    )
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("word/document.xml", doc_xml)
    return buf.getvalue()


class MediaDanmakuTests(Api):
    def upload(self, path, filename, content, client, *, content_type="application/octet-stream", fields=None):
        ctype, payload = build_multipart(filename, content, content_type, fields)
        req = Request(self.base + path, data=payload, headers={"Content-Type": ctype}, method="POST")
        with client.open(req, timeout=5) as resp:
            return resp.status, json.load(resp)

    def test_file_uploads_validation_streaming_and_admin_management(self):
        user_client, other_client, admin = self.client(), self.client(), self.admin()
        self.member("media_user", user_client)
        self.member("other_user", other_client)

        # Unauthenticated upload blocked
        ctype, payload = build_multipart("note.txt", b"hello", "text/plain")
        with self.assertRaises(HTTPError) as err:
            urlopen(Request(self.base + "/api/uploads", data=payload, headers={"Content-Type": ctype}))
        self.assertEqual(err.exception.code, 401)
        err.exception.close()

        # Dangerous extension & mismatched magic bytes rejected
        for bad_name, bad_data in [
            ("evil.html", b"<script>alert(1)</script>"),
            ("evil.svg", b"<svg onload=alert(1)></svg>"),
            ("fake.png", b"not-a-png-file"),
            ("fake.mp4", b"not-an-mp4-file"),
        ]:
            with self.assertRaises(HTTPError) as err:
                self.upload("/api/uploads", bad_name, bad_data, user_client)
            self.assertEqual(err.exception.code, 400, bad_name)
            err.exception.close()

        # Upload real PNG, MP4 (with ftyp box), and PDF attachment
        png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
        status, img = self.upload("/api/uploads", "plate.png", png_bytes, user_client, fields={"scope": "image"})
        self.assertEqual(status, 201)
        self.assertEqual(img["category"], "image")
        self.assertTrue(img["url"].endswith(".png"))

        mp4_bytes = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom" + b"0123456789ABCDEF" * 4
        status, vid = self.upload("/api/uploads", "craft.mp4", mp4_bytes, user_client, fields={"scope": "video"})
        self.assertEqual(status, 201)
        self.assertEqual(vid["category"], "video")
        self.assertTrue(vid["url"].endswith(".mp4"))

        pdf_bytes = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF"
        status, doc = self.upload("/api/uploads", "工艺说明.pdf", pdf_bytes, user_client)
        self.assertEqual(status, 201)
        self.assertEqual(doc["category"], "document")

        # Video supports HTTP Byte-Range 206 streaming
        with urlopen(Request(self.base + vid["url"], headers={"Range": "bytes=0-15"})) as resp:
            self.assertEqual(resp.status, 206)
            self.assertEqual(resp.headers["Accept-Ranges"], "bytes")
            self.assertEqual(resp.headers["Content-Type"], "video/mp4")
            self.assertEqual(resp.read(), mp4_bytes[:16])

        # Document forces attachment download
        with urlopen(self.base + doc["url"]) as resp:
            self.assertIn("attachment;", resp.headers["Content-Disposition"])
            self.assertEqual(resp.headers["X-Content-Type-Options"], "nosniff")
            self.assertEqual(resp.read(), pdf_bytes)

        # Other user cannot delete user's file; admin can list, inspect stats, and delete
        self.status(403, f"/api/uploads/{img['id']}/delete", {}, client=other_client)
        listing = self.request("/api/admin/uploads?category=video", client=admin)
        self.assertEqual(len(listing["rows"]), 1)
        self.assertEqual(listing["stats"]["total"], 3)
        self.assertEqual(listing["stats"]["video"], 1)

        self.request(f"/api/admin/uploads/{img['id']}", {"action": "delete"}, client=admin)
        self.status(404, img["url"])

        # User can delete own document
        self.request(f"/api/uploads/{doc['id']}/delete", {}, client=user_client)
        self.status(404, doc["url"])

    def test_docx_and_markdown_import_and_html_sanitizer(self):
        client = self.client()
        self.member("editor_user", client)

        status, res = self.upload("/api/import-document", "非遗资料.docx", sample_docx_bytes(), client)
        self.assertEqual(status, 200)
        self.assertIn("# 非遗技艺总览", res["markdown"])
        self.assertIn("**核心工序**", res["markdown"])
        self.assertIn("| 工序 | 要点 |", res["markdown"])

        status, md_res = self.upload("/api/import-document", "notes.md", "## 二级标题\n\n内容".encode("utf-8"), client)
        self.assertEqual(status, 200)
        self.assertIn("## 二级标题", md_res["markdown"])

        dirty = (
            '<h1>工艺</h1><script>alert(1)</script><p onclick="evil()">正文'
            '<a href="javascript:alert(1)">坏链</a>'
            '<a href="https://example.org">好链</a>'
            '<span class="re-formula" data-latex="E=mc^2" data-display="inline">x</span></p>'
        )
        cleaned = catalog_admin.sanitize_rich_html(dirty)
        self.assertNotIn("<script>", cleaned)
        self.assertNotIn("onclick", cleaned)
        self.assertNotIn("javascript:", cleaned)
        self.assertIn("https://example.org", cleaned)
        self.assertIn('data-latex="E=mc^2"', cleaned)

    def test_archive_editor_saves_video_url_and_rich_content(self):
        admin, author = self.admin(), self.client()
        self.member("archive_contributor", author)

        # 1) Admin catalog dish edit with videoUrl + richContent
        dish = self.request("/api/admin/catalog/dish/luosifen", client=admin)
        dish["archive"] = {
            **(dish.get("archive") or {}),
            "videoUrl": "/assets/home-cinema-wide-v2.mp4",
            "videoTitle": "柳州螺蛳粉技艺纪录片",
            "richContent": '<h1>螺蛳汤熬制</h1><p>慢火熬制。</p><script>bad()</script>',
            "richToc": True,
        }
        self.request("/api/admin/catalog/dish/luosifen", dish, client=admin)
        pub = next(d for d in self.request("/api/catalog")["dishes"] if d["id"] == "luosifen")
        self.assertEqual(pub["archive"]["videoUrl"], "/assets/home-cinema-wide-v2.mp4")
        self.assertEqual(pub["archive"]["videoTitle"], "柳州螺蛳粉技艺纪录片")
        self.assertNotIn("<script>", pub["archive"]["richContent"])
        self.assertTrue(pub["archive"]["richToc"])

        # Invalid videoUrl rejected
        dish["archive"]["videoUrl"] = "javascript:alert(1)"
        self.status(400, "/api/admin/catalog/dish/luosifen", dish, client=admin)

        # 2) User contribution submission + admin approval preserves videoUrl & richContent
        key = str(uuid4())
        record = {
            "name": "视频档案测试",
            "projectTitle": "传统技艺测试项目",
            "province": "浙江",
            "city": "杭州市",
            "category": "茶饮",
            "level": "省级",
            "summary": "带视频与富文本的投稿档案。",
            "sourceTitle": "测试名录",
            "source": "https://example.org/test-catalog",
            "archive": {
                "category": "传统技艺",
                "videoUrl": "https://example.org/demo.m3u8",
                "videoTitle": "炒茶现场",
                "richContent": "<h2>选料</h2><p>清明前采摘。</p>",
                "richToc": True,
            },
        }
        sub = self.request(f"/api/archive-submissions/{key}", {
            "action": "submit", "target": None, "baseRevision": "", "version": 0,
            "data": record, "changeNote": "新增带视频档案",
        }, client=author)
        self.assertEqual(sub["status"], "pending")
        approved = self.request(f"/api/admin/archive-submissions/{key}", {
            "action": "approve", "version": sub["version"],
        }, client=admin)
        self.assertEqual(approved["status"], "approved")
        published = next(d for d in self.request("/api/catalog")["dishes"] if d["id"] == approved["publishedId"])
        self.assertEqual(published["archive"]["videoUrl"], "https://example.org/demo.m3u8")
        self.assertIn("<h2>选料</h2>", published["archive"]["richContent"])

    def test_danmaku_lifecycle_filtering_reporting_and_admin_backend(self):
        admin, viewer = self.admin(), self.client()
        self.member("dm_viewer", viewer)

        # Default config available publicly
        cfg = self.request("/api/danmaku/config")
        self.assertTrue(cfg["danmuon"])
        self.assertEqual(cfg["color"], "#00a1d6")

        # Update settings: set cooldown=0 for rapid test and custom keyword filter
        saved_cfg = self.request("/api/admin/danmaku/settings", {
            "color": "#fb7299", "sendtime": 0, "pbgjz": "禁词,广告", "requireLogin": False,
        }, client=admin)
        self.assertEqual(saved_cfg["color"], "#fb7299")

        # Blocked keyword rejected
        self.status(400, "/api/danmaku", {
            "poolId": "luosifen", "time": 5.2, "type": "right", "color": "#ffffff", "size": "22px", "text": "这是广告内容",
        }, client=viewer)

        # Send two valid danmaku
        dm1 = self.request("/api/danmaku", {
            "poolId": "luosifen", "time": 12.5, "type": "top", "color": "#fe0302", "size": "28px", "text": "酸笋太香了！",
        }, client=viewer)["item"]
        dm2 = self.request("/api/danmaku", {
            "poolId": "luosifen", "time": 3.0, "type": "right", "color": "#ffffff", "size": "22px", "text": "传统手艺点赞",
        }, client=viewer)["item"]

        # Pool returns items sorted by video time
        pool = self.request("/api/danmaku?pool=luosifen")
        self.assertEqual([i["id"] for i in pool["items"]], [dm2["id"], dm1["id"]])

        # Report dm1
        rep = self.request("/api/danmaku/report", {"danmakuId": dm1["id"], "reason": "恶意刷屏"}, client=viewer)
        self.assertTrue(rep["ok"])

        # Admin views list, edits dm1, sees updated text in reports
        admin_list = self.request(f"/api/admin/danmaku/list?{urlencode({'q': '酸笋'})}", client=admin)
        self.assertEqual(len(admin_list["rows"]), 1)
        self.assertEqual(admin_list["stats"]["reports"], 1)

        edited = self.request(f"/api/admin/danmaku/{dm1['id']}", {
            "text": "柳州酸笋真香！", "color": "#00cd00", "type": "right", "size": "22px",
        }, client=admin)["item"]
        self.assertEqual(edited["text"], "柳州酸笋真香！")

        reports = self.request("/api/admin/danmaku/reports", client=admin)["rows"]
        self.assertEqual(len(reports), 1)
        self.assertEqual(reports[0]["text"], "柳州酸笋真香！")

        # Dismiss report keeps danmaku
        self.request(f"/api/admin/danmaku/reports/{reports[0]['id']}", {"action": "dismiss"}, client=admin)
        self.assertEqual(self.request("/api/admin/danmaku/reports", client=admin)["rows"], [])
        self.assertEqual(len(self.request("/api/danmaku?pool=luosifen")["items"]), 2)

        # Report dm2 and delete via report removes danmaku
        self.request("/api/danmaku/report", {"danmakuId": dm2["id"], "reason": "垃圾广告"}, client=viewer)
        rep2 = self.request("/api/admin/danmaku/reports", client=admin)["rows"][0]
        self.request(f"/api/admin/danmaku/reports/{rep2['id']}", {"action": "delete"}, client=admin)
        self.assertEqual([i["id"] for i in self.request("/api/danmaku?pool=luosifen")["items"]], [dm1["id"]])

        # Require login enforcement
        self.request("/api/admin/danmaku/settings", {"requireLogin": True}, client=admin)
        self.status(401, "/api/danmaku", {"poolId": "luosifen", "time": 1, "text": "游客弹幕"})

        # Global danmuon=False disables sending
        self.request("/api/admin/danmaku/settings", {"danmuon": False}, client=admin)
        self.status(403, "/api/danmaku", {"poolId": "luosifen", "time": 1, "text": "关闭后发送"}, client=viewer)

        # Reset restores defaults
        reset = self.request("/api/admin/danmaku/settings", {"reset": True}, client=admin)
        self.assertTrue(reset["danmuon"])
        self.assertEqual(reset["color"], "#00a1d6")

    def test_upload_settings_secret_redaction_limits_and_storage_modes(self):
        admin, member = self.admin(), self.client()
        self.member("upload_cfg_user", member)

        # Non-admin denied
        self.status(403, "/api/admin/upload-settings", client=member)
        self.status(403, "/api/admin/upload-settings", {"section": "general", "mode": "local"}, client=member)

        # Defaults
        initial = self.request("/api/admin/upload-settings", client=admin)
        self.assertEqual(initial["mode"], "local")
        self.assertEqual(initial["typeLimit"], "all")
        self.assertFalse(initial["cos"]["hasSecretKey"])
        self.assertFalse(initial["oss"]["hasAccessKeySecret"])
        self.assertFalse(initial["qiniu"]["hasSecretKey"])
        self.assertFalse(initial["ftp"]["hasPassword"])

        # Save COS / OSS / Qiniu / FTP secrets and verify zero plaintext echo
        cos_saved = self.request("/api/admin/upload-settings", {
            "section": "cos",
            "cos": {
                "accessKey": "AKID_DEMO_1", "secretKey": "COS_SECRET_DEMO",
                "region": "ap-guangzhou", "bucket": "demo-1250000000",
                "domain": "https://cos.example.com/", "folder": "/feiyi/",
            },
        }, client=admin)
        self.assertTrue(cos_saved["cos"]["hasSecretKey"])
        self.assertNotIn("secretKey", cos_saved["cos"])
        self.assertNotIn("COS_SECRET_DEMO", json.dumps(cos_saved))
        self.assertEqual(cos_saved["cos"]["domain"], "https://cos.example.com")
        self.assertEqual(cos_saved["cos"]["folder"], "feiyi")

        # Updating COS with empty secretKey preserves stored secret; clearSecretKey clears it
        cos_kept = self.request("/api/admin/upload-settings", {
            "section": "cos", "cos": {"folder": "heritage", "secretKey": ""},
        }, client=admin)
        self.assertTrue(cos_kept["cos"]["hasSecretKey"])
        self.assertEqual(cos_kept["cos"]["folder"], "heritage")

        oss_saved = self.request("/api/admin/upload-settings", {
            "section": "oss",
            "oss": {
                "endpoint": "oss-cn-beijing.aliyuncs.com", "accessKeyId": "OSS_AK_DEMO",
                "accessKeySecret": "OSS_SECRET_DEMO", "bucket": "demo-oss",
                "domain": "https://oss.example.com", "folder": "uploads",
            },
        }, client=admin)
        self.assertTrue(oss_saved["oss"]["hasAccessKeySecret"])
        self.assertNotIn("OSS_SECRET_DEMO", json.dumps(oss_saved))
        self.assertEqual(oss_saved["oss"]["domain"], "https://oss.example.com/")

        qiniu_saved = self.request("/api/admin/upload-settings", {
            "section": "qiniu",
            "qiniu": {
                "domain": "https://cdn.example.com/", "accessKey": "QN_AK_DEMO",
                "secretKey": "QN_SECRET_DEMO", "bucket": "demo-qn",
                "uploadHost": "https://up-z2.qiniup.com",
            },
        }, client=admin)
        self.assertTrue(qiniu_saved["qiniu"]["hasSecretKey"])
        self.assertNotIn("QN_SECRET_DEMO", json.dumps(qiniu_saved))
        self.assertEqual(qiniu_saved["qiniu"]["domain"], "https://cdn.example.com")

        ftp_saved = self.request("/api/admin/upload-settings", {
            "section": "ftp",
            "ftp": {
                "host": "ftp.example.com", "port": 2121, "username": "demo_ftp",
                "password": "FTP_PASS_DEMO", "rootDir": "/uploads", "passive": True, "useTls": False,
            },
        }, client=admin)
        self.assertTrue(ftp_saved["ftp"]["hasPassword"])
        self.assertNotIn("FTP_PASS_DEMO", json.dumps(ftp_saved))

        # Dynamic typeLimit & custom localDir + publicBaseUrl enforcement
        custom_dir = tempfile.TemporaryDirectory()
        self.addCleanup(custom_dir.cleanup)
        self.request("/api/admin/upload-settings", {
            "section": "general", "mode": "local", "typeLimit": "image",
            "localDir": custom_dir.name, "publicBaseUrl": "https://img.example.com",
            "maxImageMb": 5, "maxMediaMb": 50, "maxOtherMb": 10,
        }, client=admin)
        # PDF blocked when typeLimit=image
        with self.assertRaises(HTTPError) as err:
            self.upload("/api/uploads", "blocked.pdf", b"%PDF-1.4\n%%EOF", member)
        self.assertEqual(err.exception.code, 400)
        err.exception.close()
        # PNG saved to custom_dir and returns configured publicBaseUrl
        png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
        status, uploaded = self.upload("/api/uploads", "tea.png", png_bytes, member)
        self.assertEqual(status, 201)
        self.assertTrue(uploaded["url"].startswith("https://img.example.com/"))
        self.assertTrue(any(Path(custom_dir.name).glob("*.png")))

        # Mocked remote modes (COS, OSS, Qiniu, FTP) build signed requests & store remote URLs
        fake_resp = MagicMock()
        fake_resp.status = 200
        fake_resp.__enter__.return_value = fake_resp
        for mode, expected_prefix in [
            ("cos", "https://cos.example.com/heritage/"),
            ("oss", "https://oss.example.com/uploads/"),
            ("qiniu", "https://cdn.example.com/"),
        ]:
            self.request("/api/admin/upload-settings", {"section": "general", "mode": mode}, client=admin)
            with patch.object(catalog_admin, "urlopen", return_value=fake_resp) as mocked:
                st, item = self.upload("/api/uploads", f"{mode}.png", png_bytes, member)
            self.assertEqual(st, 201)
            self.assertEqual(item["storageMode"], mode)
            self.assertTrue(item["url"].startswith(expected_prefix))
            mocked.assert_called_once()

        # FTP mode mocked via ftplib.FTP
        self.request("/api/admin/upload-settings", {
            "section": "general", "mode": "ftp", "publicBaseUrl": "https://ftp-img.example.com/",
        }, client=admin)
        fake_ftp = MagicMock()
        with patch.object(catalog_admin.ftplib, "FTP", return_value=fake_ftp):
            st, ftp_item = self.upload("/api/uploads", "ftp.png", png_bytes, member)
        self.assertEqual(st, 201)
        self.assertEqual(ftp_item["storageMode"], "ftp")
        self.assertTrue(ftp_item["url"].startswith("https://ftp-img.example.com/"))
        fake_ftp.connect.assert_called_once_with("ftp.example.com", 2121, timeout=15)
        fake_ftp.storbinary.assert_called_once()

        # Clear secret & reset
        cleared = self.request("/api/admin/upload-settings", {
            "section": "cos", "cos": {"clearSecretKey": True},
        }, client=admin)
        self.assertFalse(cleared["cos"]["hasSecretKey"])
        reset_up = self.request("/api/admin/upload-settings", {"reset": True}, client=admin)
        self.assertEqual(reset_up["mode"], "local")
        self.assertFalse(reset_up["ftp"]["hasPassword"])

    def test_ftp_recovery_append_root_dir_and_connection_diagnostics(self):
        admin, member = self.admin(), self.client()
        self.member("ftp_diag_user", member)
        png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32

        # Non-admin denied on test endpoint
        self.status(403, "/api/admin/upload-settings/test", {"section": "ftp"}, client=member)

        # Host accidentally containing :port is rejected clearly
        self.status(400, "/api/admin/upload-settings", {
            "section": "ftp", "ftp": {"host": "ftp.example.com:21"},
        }, client=admin)

        # Save FTP with activateMode + publicBaseUrl + appendRootDir + password with spaces
        saved = self.request("/api/admin/upload-settings", {
            "section": "ftp",
            "activateMode": True,
            "publicBaseUrl": "https://img.example.com/usr/uploads/",
            "ftp": {
                "host": "198.51.100.10",
                "port": 21,
                "username": "user@example.com",
                "password": " KeepSpace! ",
                "rootDir": "/app",
                "passive": True,
                "useTls": False,
                "appendRootDir": True,
            },
        }, client=admin)
        self.assertEqual(saved["mode"], "ftp")
        self.assertEqual(saved["publicBaseUrl"], "https://img.example.com/usr/uploads/")
        self.assertTrue(saved["ftp"]["appendRootDir"])
        self.assertTrue(saved["ftp"]["hasPassword"])
        self.assertNotIn("KeepSpace", json.dumps(saved))

        # Auto-upgrade to Explicit FTPS on 530 TLS-required + non-chrooted pwd fallback + quit() timeout tolerance
        plain_ftp = MagicMock()
        plain_ftp.login.side_effect = catalog_admin.ftplib.error_perm("530 Non-anonymous sessions must use encryption.")

        tls_ftp = MagicMock()
        tls_ftp.pwd.side_effect = ["/home/user", "/home/user/app"]
        def _cwd_side_effect(path):
            if path == "/app":
                raise catalog_admin.ftplib.error_perm("550 /app: No such file or directory")
            return "250 OK"
        tls_ftp.cwd.side_effect = _cwd_side_effect
        tls_ftp.quit.side_effect = TimeoutError("quit timed out")

        with patch.object(catalog_admin.ftplib, "FTP", return_value=plain_ftp), \
             patch.object(catalog_admin, "_FtpTlsClient", return_value=tls_ftp) as tls_cls:
            st, item = self.upload("/api/uploads", "photo.png", png_bytes, member)
        self.assertEqual(st, 201)
        self.assertEqual(item["storageMode"], "ftp")
        self.assertTrue(item["url"].startswith("https://img.example.com/usr/uploads/app/"))
        tls_cls.assert_called_once()
        tls_ftp.login.assert_called_once_with("user@example.com", " KeepSpace! ")
        tls_ftp.prot_p.assert_called_once()
        tls_ftp.storbinary.assert_called_once()

        # No double-appending rootDir when publicBaseUrl already ends with /app/
        self.assertEqual(
            catalog_admin._ftp_public_url("https://img.example.com/usr/uploads/app/", "/app", "a.png", True),
            "https://img.example.com/usr/uploads/app/a.png",
        )

        # Live diagnostic endpoint reports auto-TLS suggestion, deletes probe file, and never echoes password
        diag_plain = MagicMock()
        diag_plain.login.side_effect = catalog_admin.ftplib.error_perm("530 Sorry, cleartext sessions are not accepted.")
        diag_tls = MagicMock()
        diag_tls.pwd.return_value = "/app"
        with patch.object(catalog_admin.ftplib, "FTP", return_value=diag_plain), \
             patch.object(catalog_admin, "_FtpTlsClient", return_value=diag_tls), \
             patch.object(catalog_admin, "_probe_http_file", return_value=(True, "HTTP 200（内容校验一致）")):
            diag = self.request("/api/admin/upload-settings/test", {"section": "ftp"}, client=admin)
        self.assertTrue(diag["ok"])
        self.assertTrue(diag["suggestTls"])
        self.assertTrue(diag["modeActive"])
        self.assertEqual(diag["workingDir"], "/app")
        self.assertNotIn("KeepSpace", json.dumps(diag))
        diag_tls.storbinary.assert_called_once()
        diag_tls.delete.assert_called_once()

        # Diagnostic endpoint detects appendRootDir mismatch when primary URL 404s and alternate 200s
        diag_ftp2 = MagicMock()
        diag_ftp2.pwd.return_value = "/app"
        with patch.object(catalog_admin.ftplib, "FTP", return_value=diag_ftp2), \
             patch.object(catalog_admin, "_probe_http_file", side_effect=[(False, "HTTP 404"), (True, "HTTP 200（内容校验一致）")]):
            diag2 = self.request("/api/admin/upload-settings/test", {
                "section": "ftp",
                "ftp": {"appendRootDir": False},
            }, client=admin)
        self.assertFalse(diag2["ok"])
        self.assertIs(diag2["suggestAppendRootDir"], True)

        # Local diagnostic endpoint
        local_diag = self.request("/api/admin/upload-settings/test", {"section": "local"}, client=admin)
        self.assertTrue(local_diag["ok"])

    def _send_chunk(self, upload_id, offset, data, client):
        req = Request(
            f"{self.base}/api/uploads/chunk?id={upload_id}&offset={offset}",
            data=data,
            method="POST",
            headers={
                "Origin": self.base,
                "Content-Type": "application/octet-stream",
            },
        )
        with client.open(req, timeout=5) as resp:
            return resp.status, json.loads(resp.read())

    def test_chunked_upload_local_and_async_ftp_progress(self):
        admin = self.admin()
        user_a, user_b = self.client(), self.client()
        self.member("chunk_user_a", user_a)
        self.member("chunk_user_b", user_b)

        # 1. Local multi-chunk MP4 upload + ownership isolation
        mp4_data = b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isommp41" + (b"V" * 150000)
        init = self.request("/api/uploads/init", {
            "filename": "craft_demo.mp4", "size": len(mp4_data), "scope": "video",
        }, client=user_a)
        uid = init["uploadId"]

        # Another user cannot write to user_a's upload
        with self.assertRaises(HTTPError) as err:
            self._send_chunk(uid, 0, mp4_data[:1024], user_b)
        self.assertEqual(err.exception.code, 403)
        err.exception.close()

        # Upload in 3 chunks + verify idempotent retry of chunk 1
        st1, r1 = self._send_chunk(uid, 0, mp4_data[:50000], user_a)
        self.assertEqual(st1, 200)
        self.assertEqual(r1["received"], 50000)
        st1_retry, r1_retry = self._send_chunk(uid, 0, mp4_data[:50000], user_a)
        self.assertEqual(st1_retry, 200)
        self.assertEqual(r1_retry["received"], 50000)
        self._send_chunk(uid, 50000, mp4_data[50000:100000], user_a)
        self._send_chunk(uid, 100000, mp4_data[100000:], user_a)

        done_local = self.request("/api/uploads/complete", {"uploadId": uid}, client=user_a)
        self.assertEqual(done_local["status"], "done")
        self.assertEqual(done_local["file"]["size"], len(mp4_data))
        self.assertEqual(done_local["file"]["storageMode"], "local")

        # Verify streamed file bytes match exactly
        with urlopen(f"{self.base}{done_local['file']['url']}", timeout=5) as resp:
            self.assertEqual(resp.read(), mp4_data)

        # 2. Async FTP streaming transfer with progress callback & status polling
        self.request("/api/admin/upload-settings", {
            "section": "ftp",
            "activateMode": True,
            "publicBaseUrl": "https://img.example.com/uploads/",
            "ftp": {
                "host": "198.51.100.20", "port": 21, "username": "ftpuser",
                "password": "secret", "rootDir": "/app", "passive": True,
                "useTls": False, "appendRootDir": True,
            },
        }, client=admin)

        init_ftp = self.request("/api/uploads/init", {
            "filename": "remote_demo.mp4", "size": len(mp4_data), "scope": "video",
        }, client=user_a)
        ftp_uid = init_ftp["uploadId"]
        self._send_chunk(ftp_uid, 0, mp4_data[:80000], user_a)
        self._send_chunk(ftp_uid, 80000, mp4_data[80000:], user_a)

        uploaded_blobs = []
        fake_ftp = MagicMock()
        fake_ftp.pwd.return_value = "/app"
        def _fake_stor(cmd, fp, blocksize=8192, callback=None):
            buf = bytearray()
            while True:
                blk = fp.read(blocksize)
                if not blk:
                    break
                buf.extend(blk)
                if callback:
                    callback(blk)
            uploaded_blobs.append((cmd, bytes(buf)))
            return "226 Transfer complete"
        fake_ftp.storbinary.side_effect = _fake_stor

        with patch.object(catalog_admin.ftplib, "FTP", return_value=fake_ftp):
            complete_res = self.request("/api/uploads/complete", {"uploadId": ftp_uid}, client=user_a)
            self.assertEqual(complete_res["status"], "transferring")
            # Other user cannot view transfer status
            self.status(403, f"/api/uploads/status?id={ftp_uid}", client=user_b)
            # Poll until worker completes
            final = None
            for _ in range(50):
                st = self.request(f"/api/uploads/status?id={ftp_uid}", client=user_a)
                if st["status"] in ("done", "error"):
                    final = st
                    break
                time.sleep(0.05)
        self.assertIsNotNone(final)
        self.assertEqual(final["status"], "done", final.get("error"))
        self.assertEqual(final["percent"], 100)
        self.assertEqual(final["file"]["storageMode"], "ftp")
        self.assertTrue(final["file"]["url"].startswith("https://img.example.com/uploads/app/"))
        self.assertEqual(len(uploaded_blobs), 1)
        self.assertEqual(uploaded_blobs[0][1], mp4_data)

        # 3. Abort cleans up temp chunk session
        init_abort = self.request("/api/uploads/init", {
            "filename": "cancel_me.mp4", "size": len(mp4_data), "scope": "video",
        }, client=user_a)
        self.request("/api/uploads/abort", {"uploadId": init_abort["uploadId"]}, client=user_a)
        self.status(404, "/api/uploads/complete", {"uploadId": init_abort["uploadId"]}, client=user_a)

    def test_ai_content_moderation_and_mascot_random_prompts(self):
        admin, member = self.admin(), self.client()
        self.member("mod_member", member)

        # Non-admin denied on moderation endpoints
        self.status(403, "/api/admin/moderation/summary", client=member)
        self.status(403, "/api/admin/moderation", client=member)
        self.status(403, "/api/admin/moderation/scan", {}, client=member)

        # 1. Mascot prompts fallback (AI disabled) returns 2 live-catalog randomized prompts
        fallback_prompts = self.request("/api/heritage-assistant/prompts")
        self.assertEqual(fallback_prompts["source"], "catalog")
        self.assertEqual(len(fallback_prompts["prompts"]), 2)
        for p in fallback_prompts["prompts"]:
            self.assertTrue(p["kind"] and p["label"] and p["question"])

        # Configure synthetic AI provider (never makes real network calls; mocked below)
        dummy_key = "dummy-ai-moderation-key"
        self.request("/api/admin/assistant-settings", {
            "enabled": True,
            "webEnabled": False,
            "endpoint": "https://provider.example.com/v1/chat/completions",
            "model": "demo-chat",
            "apiKey": dummy_key,
            "dailyLimit": 500,
        }, client=admin)

        # Reset prompt pool and test AI-generated randomized prompts
        with catalog_admin._PROMPT_POOL_LOCK:
            catalog_admin._PROMPT_POOL.update({"items": [], "generatedAt": 0.0, "fingerprint": "", "refreshing": False})
        fake_ai_prompts = {
            "choices": [{"message": {"content": json.dumps([
                {"kind": "规划路线", "label": "去成都寻味两天怎么逛？", "question": "结合站内四川档案，帮我规划两天成都非遗美食寻味路线。"},
                {"kind": "了解技艺", "label": "宣威火腿为何久藏不坏？", "question": "结合站内档案介绍宣威火腿的腌制与发酵工艺。"},
                {"kind": "寻味故事", "label": "聊聊兰州牛肉面的传承", "question": "请结合站内非遗档案讲讲兰州牛肉面拉面技艺的由来。"},
            ], ensure_ascii=False)}}]
        }
        with patch.object(catalog_admin.community, "_guide_post_json", return_value=fake_ai_prompts):
            ai_prompts = self.request("/api/heritage-assistant/prompts?refresh=1")
        self.assertEqual(ai_prompts["source"], "ai")
        self.assertEqual(len(ai_prompts["prompts"]), 2)
        self.assertNotIn(dummy_key, json.dumps(ai_prompts))

        # 2. Save custom extra keyword & test auto-moderation on comment, danmaku, and submission
        mod_cfg = self.request("/api/admin/moderation/settings", {
            "enabled": True, "auditReviews": True, "auditDanmaku": True, "auditSubmissions": True,
            "extraKeywords": "违禁暗号词",
        }, client=admin)
        self.assertEqual(mod_cfg["extraKeywords"], "违禁暗号词")

        # Post a flagged review comment -> instant local pre-scan creates pending alert + attaches to /api/admin/reviews
        fake_ai_mod = {
            "choices": [{"message": {"content": json.dumps({
                "risk": "high",
                "categories": ["垃圾广告引流"],
                "reason": "评论包含疑似推广引流与违禁暗号词",
                "highlights": ["加微信abc9988", "违禁暗号词", "不存在的词"],
            }, ensure_ascii=False)}}]
        }
        with patch.object(catalog_admin.community, "_guide_post_json", return_value=fake_ai_mod):
            self.request("/api/reviews/dish/luosifen", {
                "rating": 4, "comment": "味道不错，想买特产请加微信abc9988，包含违禁暗号词！",
            }, client=member)
            # Also post a danmaku containing a suspicious phrase (without triggering pbgjz hard-block)
            self.request("/api/admin/danmaku/settings", {"sendtime": 0, "pbgjz": "禁词"}, client=admin)
            dm_res = self.request("/api/danmaku", {
                "poolId": "luosifen", "time": 8.0, "type": "right", "color": "#ffffff", "size": "22px",
                "text": "私聊加vx123456免费领资料",
            }, client=member)
            # Also submit an archive contribution with flagged content inside richContent
            sub_id = str(uuid4())
            self.request(f"/api/archive-submissions/{sub_id}", {
                "action": "submit",
                "baseRevision": "",
                "version": 0,
                "changeNote": "新增测试稿件",
                "data": {
                    "name": "测试非遗茶点",
                    "projectTitle": "测试非遗茶点制作技艺",
                    "province": "广东",
                    "city": "广州市",
                    "category": "糕点",
                    "level": "省级",
                    "summary": "传统茶点制作简介。",
                    "sourceTitle": "示例名录",
                    "source": "https://example.org/test-ich",
                    "ingredients": ["面粉"],
                    "techniques": ["烘烤"],
                    "registry": {},
                    "archive": {
                        "category": "传统技艺",
                        "richContent": "<p>正文里藏了一个违禁暗号词需要审核。</p>",
                    },
                },
            }, client=member)
            # Wait briefly for daemon AI moderation threads to settle
            time.sleep(0.35)

        summary = self.request("/api/admin/moderation/summary", client=admin)
        self.assertGreaterEqual(summary["pendingTotal"], 3)
        self.assertTrue(summary["aiReady"])
        self.assertGreaterEqual(summary["byType"]["review"], 1)
        self.assertGreaterEqual(summary["byType"]["danmaku"], 1)
        self.assertGreaterEqual(summary["byType"]["submission"], 1)

        # Inline moderation metadata attached to reviews, danmaku, and submission detail
        reviews_page = self.request("/api/admin/reviews", client=admin)
        flagged_rev = next(r for r in reviews_page["rows"] if "abc9988" in r["comment"])
        self.assertIn("moderation", flagged_rev)
        self.assertEqual(flagged_rev["moderation"]["riskLevel"], "high")
        # Non-existent term from AI must be filtered out; real terms kept
        self.assertIn("违禁暗号词", flagged_rev["moderation"]["highlights"])
        self.assertNotIn("不存在的词", flagged_rev["moderation"]["highlights"])

        dm_page = self.request("/api/admin/danmaku/list", client=admin)
        flagged_dm = next(d for d in dm_page["rows"] if d["id"] == dm_res["item"]["id"])
        self.assertIn("moderation", flagged_dm)

        sub_detail = self.request(f"/api/admin/archive-submissions/{sub_id}", client=admin)
        self.assertIn("moderation", sub_detail)
        self.assertIn("违禁暗号词", sub_detail["moderation"]["highlights"])

        # Admin manual review: approve danmaku (误报放行), remove review (删除评论), remove submission (退回稿件)
        mod_list = self.request("/api/admin/moderation?status=pending", client=admin)["rows"]
        by_key = {(m["targetType"], m["targetId"]): m for m in mod_list}
        dm_mod = by_key[("danmaku", str(dm_res["item"]["id"]))]
        rev_mod = by_key[("review", str(flagged_rev["id"]))]
        sub_mod = by_key[("submission", sub_id)]

        approved = self.request(f"/api/admin/moderation/{dm_mod['id']}", {"action": "approve"}, client=admin)
        self.assertEqual(approved["item"]["reviewStatus"], "approved")
        # Danmaku remains published after approve
        self.assertTrue(any(i["id"] == dm_res["item"]["id"] for i in self.request("/api/danmaku?pool=luosifen")["items"]))

        removed_rev = self.request(f"/api/admin/moderation/{rev_mod['id']}", {"action": "remove"}, client=admin)
        self.assertEqual(removed_rev["item"]["reviewStatus"], "removed")
        # Review comment cleared after remove
        rev_after = self.request("/api/admin/reviews", client=admin)["rows"]
        self.assertFalse(any("abc9988" in r["comment"] for r in rev_after))

        removed_sub = self.request(f"/api/admin/moderation/{sub_mod['id']}", {"action": "remove"}, client=admin)
        self.assertEqual(removed_sub["item"]["reviewStatus"], "removed")
        sub_after = self.request(f"/api/admin/archive-submissions/{sub_id}", client=admin)
        self.assertEqual(sub_after["status"], "returned")
        self.assertTrue(sub_after["reviewNote"])


for key in vars(Api):
    if key.startswith("test_"):
        setattr(MediaDanmakuTests, key, None)
del Api
