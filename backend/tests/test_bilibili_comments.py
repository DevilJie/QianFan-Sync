import json
import sqlite3
import sys
from pathlib import Path

from flask import Flask
import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from blueprints import bilibili_bp


class _FakeResponse:
    def __init__(self, payload: dict, status_code: int = 200):
        self._payload = payload
        self.status_code = status_code

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")

    def json(self) -> dict:
        return self._payload


def _seed_env(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    accounts: list[tuple[int, int, str, str]] | None = None,
    cookies: dict[str, list[dict]] | None = None,
):
    db_path = tmp_path / "db" / "database.db"
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        """
        CREATE TABLE user_info (
            id INTEGER PRIMARY KEY,
            type INTEGER NOT NULL,
            filePath TEXT NOT NULL,
            userName TEXT NOT NULL,
            status INTEGER DEFAULT 1
        )
        """
    )
    if accounts is None:
        accounts = [
            (1, 3, "douyin.json", "抖音号"),
            (5, 5, "bili.json", "B站号"),
        ]
    conn.executemany(
        "INSERT INTO user_info (id, type, filePath, userName, status) VALUES (?, ?, ?, ?, 1)",
        accounts,
    )
    conn.commit()
    conn.close()

    cookies_dir = tmp_path / "cookiesFile"
    cookies_dir.mkdir(parents=True, exist_ok=True)
    if cookies is None:
        cookies = {
            "bili.json": [
                {"name": "SESSDATA", "value": "secret-sess", "domain": ".bilibili.com"},
                {"name": "bili_jct", "value": "secret-csrf", "domain": ".bilibili.com"},
                {"name": "DedeUserID", "value": "123456", "domain": ".bilibili.com"},
                {"name": "other", "value": "ignore-me", "domain": ".example.com"},
            ]
        }
    for filename, items in cookies.items():
        (cookies_dir / filename).write_text(
            json.dumps({"cookies": items, "origins": []}),
            encoding="utf-8",
        )

    monkeypatch.setattr(bilibili_bp, "BASE_DIR", tmp_path)
    monkeypatch.setattr(bilibili_bp, "_PIN_RETRY_DELAYS", (0.0, 0.0, 0.0))
    test_app = Flask(__name__)
    test_app.config["TESTING"] = True
    test_app.register_blueprint(bilibili_bp.bilibili_bp)
    return test_app.test_client()


@pytest.mark.parametrize(
    "payload",
    [
        {"message": "hello"},
        {"bvid": "", "message": "hello"},
        {"bvid": "av123456", "message": "hello"},
        {"bvid": "BV", "message": "hello"},
        {"bvid": "BV123!@#", "message": "hello"},
        {"bvid": "BV11113zgEgZ", "message": ""},
        {"bvid": "BV11113zgEgZ", "message": "   "},
        {"bvid": "BV11113zgEgZ", "message": "x" * 1001},
        {"bvid": "BV11113zgEgZ", "message": "hello", "pin": "true"},
        {"bvid": "BV11113zgEgZ", "message": "hello", "pin": 1},
    ],
)
def test_validation_failures_return_400(tmp_path, monkeypatch, payload):
    client = _seed_env(tmp_path, monkeypatch)
    resp = client.post("/api/bilibili/comments", json=payload)
    assert resp.status_code == 400
    assert resp.get_json()["code"] == 400


def test_missing_bilibili_account_returns_404(tmp_path, monkeypatch):
    client = _seed_env(tmp_path, monkeypatch, accounts=[(1, 3, "douyin.json", "抖音号")], cookies={})
    resp = client.post(
        "/api/bilibili/comments",
        json={"bvid": "BV11113zgEgZ", "message": "00:10 开场"},
    )
    assert resp.status_code == 404
    assert resp.get_json()["code"] == 404


def test_non_bilibili_account_id_returns_404(tmp_path, monkeypatch):
    client = _seed_env(tmp_path, monkeypatch)
    resp = client.post(
        "/api/bilibili/comments",
        json={"bvid": "BV11113zgEgZ", "message": "00:10 开场", "account_id": 1},
    )
    assert resp.status_code == 404
    assert resp.get_json()["code"] == 404


@pytest.mark.parametrize(
    "cookies_map",
    [
        {},
        {
            "bili.json": [
                {"name": "bili_jct", "value": "secret-csrf", "domain": ".bilibili.com"},
            ]
        },
        {
            "bili.json": [
                {"name": "SESSDATA", "value": "secret-sess", "domain": ".bilibili.com"},
            ]
        },
    ],
)
def test_missing_cookie_or_required_fields_returns_400_without_leaking_secrets(
    tmp_path, monkeypatch, cookies_map
):
    client = _seed_env(tmp_path, monkeypatch, cookies=cookies_map)
    resp = client.post(
        "/api/bilibili/comments",
        json={"bvid": "BV11113zgEgZ", "message": "00:10 开场"},
    )
    assert resp.status_code == 400
    body_text = resp.get_data(as_text=True)
    assert "secret-sess" not in body_text
    assert "secret-csrf" not in body_text


def test_post_only_sends_exact_form_and_skips_top(tmp_path, monkeypatch):
    client = _seed_env(tmp_path, monkeypatch)
    calls: list[tuple[str, str, dict]] = []

    def fake_get(url, params=None, headers=None, timeout=None):
        calls.append(("GET", url, {"params": params, "headers": headers}))
        if url.endswith("/x/web-interface/view"):
            return _FakeResponse({"code": 0, "data": {"aid": 987654, "owner": {"mid": 123456}}})
        raise AssertionError(f"Unexpected GET {url}")

    def fake_post(url, data=None, headers=None, timeout=None):
        calls.append(("POST", url, {"data": data, "headers": headers}))
        if url.endswith("/x/v2/reply/add"):
            return _FakeResponse({"code": 0, "data": {"rpid": 555666777}})
        raise AssertionError(f"Unexpected POST {url}")

    monkeypatch.setattr(bilibili_bp.requests, "get", fake_get)
    monkeypatch.setattr(bilibili_bp.requests, "post", fake_post)

    resp = client.post(
        "/api/bilibili/comments",
        json={"bvid": " BV11113zgEgZ ", "message": "  00:26 章节一  ", "pin": False},
    )

    assert resp.status_code == 200
    assert resp.get_json() == {
        "code": 200,
        "data": {
            "bvid": "BV11113zgEgZ",
            "aid": 987654,
            "rpid": 555666777,
            "pinned": False,
            "already_pinned": False,
            "message": "00:26 章节一",
        },
    }

    urls = [(m, u) for m, u, _ in calls]
    assert urls == [
        ("GET", "https://api.bilibili.com/x/web-interface/view"),
        ("POST", "https://api.bilibili.com/x/v2/reply/add"),
    ]
    post_call = calls[1][2]
    assert post_call["data"] == {
        "type": 1,
        "oid": 987654,
        "message": "00:26 章节一",
        "plat": 1,
        "csrf": "secret-csrf",
    }
    assert post_call["headers"]["Referer"] == "https://www.bilibili.com/video/BV11113zgEgZ/"
    assert post_call["headers"]["Origin"] == "https://www.bilibili.com"
    assert "SESSDATA=secret-sess" in post_call["headers"]["Cookie"]
    assert "ignore-me" not in post_call["headers"]["Cookie"]


def test_post_and_pin_retries_on_minus_404(tmp_path, monkeypatch):
    client = _seed_env(tmp_path, monkeypatch)
    top_attempts: list[dict] = []

    def fake_get(url, params=None, headers=None, timeout=None):
        if url.endswith("/x/web-interface/view"):
            return _FakeResponse({"code": 0, "data": {"aid": 4242, "owner": {"mid": 123456}}})
        if url.endswith("/x/v2/reply"):
            return _FakeResponse({"code": 0, "data": {"upper": {"top": None}}})
        raise AssertionError(f"Unexpected GET {url}")

    def fake_post(url, data=None, headers=None, timeout=None):
        if url.endswith("/x/v2/reply/add"):
            return _FakeResponse({"code": 0, "data": {"rpid": 888999}})
        if url.endswith("/x/v2/reply/top"):
            top_attempts.append(data)
            if len(top_attempts) == 1:
                return _FakeResponse({"code": -404, "message": "啥都木有"})
            return _FakeResponse({"code": 0, "message": "0"})
        raise AssertionError(f"Unexpected POST {url}")

    monkeypatch.setattr(bilibili_bp.requests, "get", fake_get)
    monkeypatch.setattr(bilibili_bp.requests, "post", fake_post)

    resp = client.post(
        "/api/bilibili/comments",
        json={"bvid": "BV11113zgEgZ", "message": "00:26 目录", "account_id": "5", "pin": True},
    )

    assert resp.status_code == 200
    assert resp.get_json() == {
        "code": 200,
        "data": {
            "bvid": "BV11113zgEgZ",
            "aid": 4242,
            "rpid": 888999,
            "pinned": True,
            "already_pinned": False,
            "message": "00:26 目录",
        },
    }
    assert len(top_attempts) == 2
    assert top_attempts[0] == {
        "type": 1,
        "oid": 4242,
        "rpid": 888999,
        "action": 1,
        "csrf": "secret-csrf",
    }


def test_pin_idempotent_when_same_message_already_pinned(tmp_path, monkeypatch):
    client = _seed_env(tmp_path, monkeypatch)
    post_called = False

    def fake_get(url, params=None, headers=None, timeout=None):
        if url.endswith("/x/web-interface/view"):
            return _FakeResponse({"code": 0, "data": {"aid": 7777, "owner": {"mid": 123456}}})
        if url.endswith("/x/v2/reply"):
            return _FakeResponse(
                {
                    "code": 0,
                    "data": {
                        "upper": {
                            "top": {
                                "rpid": 314159,
                                "content": {"message": "00:26 目录\n"},
                            }
                        }
                    },
                }
            )
        raise AssertionError(f"Unexpected GET {url}")

    def fake_post(url, data=None, headers=None, timeout=None):
        nonlocal post_called
        post_called = True
        raise AssertionError(f"Should not POST {url}")

    monkeypatch.setattr(bilibili_bp.requests, "get", fake_get)
    monkeypatch.setattr(bilibili_bp.requests, "post", fake_post)

    resp = client.post(
        "/api/bilibili/comments",
        json={"bvid": "BV11113zgEgZ", "message": "00:26 目录", "pin": True},
    )

    assert resp.status_code == 200
    assert not post_called
    assert resp.get_json() == {
        "code": 200,
        "data": {
            "bvid": "BV11113zgEgZ",
            "aid": 7777,
            "rpid": 314159,
            "pinned": True,
            "already_pinned": True,
            "message": "00:26 目录",
        },
    }


def test_pin_refuses_foreign_video_before_posting(tmp_path, monkeypatch):
    client = _seed_env(tmp_path, monkeypatch)
    post_called = False

    def fake_get(url, params=None, headers=None, timeout=None):
        if url.endswith("/x/web-interface/view"):
            return _FakeResponse({"code": 0, "data": {"aid": 9999, "owner": {"mid": 999999}}})
        raise AssertionError(f"Unexpected GET {url}")

    def fake_post(url, data=None, headers=None, timeout=None):
        nonlocal post_called
        post_called = True
        raise AssertionError(f"Should not POST {url}")

    monkeypatch.setattr(bilibili_bp.requests, "get", fake_get)
    monkeypatch.setattr(bilibili_bp.requests, "post", fake_post)

    resp = client.post(
        "/api/bilibili/comments",
        json={"bvid": "BV11113zgEgZ", "message": "00:26 目录", "pin": True},
    )

    assert resp.status_code == 403
    assert not post_called
    assert resp.get_json() == {
        "code": 403,
        "msg": "仅支持置顶当前 B 站账号本人稿件下的评论",
    }


def test_pin_failure_preserves_rpid_and_stops_on_non_404_error(tmp_path, monkeypatch):
    client = _seed_env(tmp_path, monkeypatch)
    top_calls = 0

    def fake_get(url, params=None, headers=None, timeout=None):
        if url.endswith("/x/web-interface/view"):
            return _FakeResponse({"code": 0, "data": {"aid": 6161, "owner": {"mid": 123456}}})
        if url.endswith("/x/v2/reply"):
            return _FakeResponse({"code": 0, "data": {"upper": {"top": None}}})
        raise AssertionError(f"Unexpected GET {url}")

    def fake_post(url, data=None, headers=None, timeout=None):
        nonlocal top_calls
        if url.endswith("/x/v2/reply/add"):
            return _FakeResponse({"code": 0, "data": {"rpid": 246810}})
        if url.endswith("/x/v2/reply/top"):
            top_calls += 1
            return _FakeResponse({"code": 12002, "message": "评论区已关闭"})
        raise AssertionError(f"Unexpected POST {url}")

    monkeypatch.setattr(bilibili_bp.requests, "get", fake_get)
    monkeypatch.setattr(bilibili_bp.requests, "post", fake_post)

    resp = client.post(
        "/api/bilibili/comments",
        json={"bvid": "BV11113zgEgZ", "message": "00:26 目录", "pin": True},
    )

    assert resp.status_code == 500
    assert top_calls == 1
    body = resp.get_json()
    assert body["code"] == 500
    assert body["data"] == {
        "bvid": "BV11113zgEgZ",
        "aid": 6161,
        "rpid": 246810,
        "pinned": False,
    }
