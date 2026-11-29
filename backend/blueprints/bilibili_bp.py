"""B 站创作者平台相关 API 代理(纯 HTTP 轻量方案)。

合集列表 / 参与话题列表 / 话题搜索均直连 B站创作中心接口:
从 cookie 文件解析登录态 → requests 带 Cookie/UA/Referer 请求 → 毫秒级返回。
三个接口均经投稿页抓包确认无需 wbi 签名(合集/推荐 2026-10, 搜索 2026-11-07)。

历史:合集列表旧实现走浏览器 UI 解析(开上传页→传测试视频→点「请选择合集」
→解析浮层 DOM),单次请求 30-60s、每次都向 B 站上传一个测试视频,且 B 站
改版后「请选择合集」入口文案变化导致接口必挂;前端下拉每次展开都调一次,
体验极差。2026-10 重构为纯 HTTP 直连(实测 108ms)。
"""

from __future__ import annotations

import json
import re
import sqlite3
import time
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import quote

import requests
from flask import Blueprint, request, jsonify

import sys
sys.path.insert(0, str(Path(__file__).parent.parent))
from conf import BASE_DIR
from util._logger import get_channel_logger

logger = get_channel_logger("bilibili")

bilibili_bp = Blueprint('bilibili', __name__, url_prefix='/api/bilibili')

# B 站创作中心投稿页(接口 Referer 来源)
_BILI_UPLOAD_URL = "https://member.bilibili.com/platform/upload/video/frame"
# 合集接口(2026-10 投稿页侦察:GET 无 wbi 签名,登录 cookie 即可)
_BILI_SEASONS_API = "https://member.bilibili.com/x2/creative/web/seasons"
# 参与话题接口(同上,按标题相关性推荐)
_BILI_TOPIC_API = "https://member.bilibili.com/x/vupre/web/topic/type/v2"
# 话题搜索接口(2026-11-07 投稿页「搜索更多话题」弹层抓包确认:
# GET keywords/page_size/offset 三参数,无 wbi 签名,登录 cookie 即可)
_BILI_TOPIC_SEARCH_API = "https://member.bilibili.com/x/vupre/web/topic/search"
_BILI_VIEW_API = "https://api.bilibili.com/x/web-interface/view"
_BILI_REPLY_LIST_API = "https://api.bilibili.com/x/v2/reply"
_BILI_REPLY_ADD_API = "https://api.bilibili.com/x/v2/reply/add"
_BILI_REPLY_TOP_API = "https://api.bilibili.com/x/v2/reply/top"
_BILI_PLATFORM_TYPE = 5
_BILI_REPLY_NOT_FOUND_CODE = -404
_BVID_RE = re.compile(r"^BV[0-9A-Za-z]+$")
_PIN_RETRY_DELAYS = (2.0, 3.0, 4.0)

_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36"
)


@dataclass(frozen=True)
class _BiliAuth:
    cookie_header: str
    csrf: str
    uid: str


def _load_bili_auth(cookie_path: str) -> _BiliAuth:
    try:
        state = json.loads(Path(cookie_path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, TypeError) as exc:
        raise ValueError("B站 Cookie 文件不存在或无法解析") from exc

    if not isinstance(state, dict) or not isinstance(state.get("cookies"), list):
        raise ValueError("B站 Cookie 文件格式无效")

    bili_cookies = [
        c for c in state["cookies"]
        if isinstance(c, dict) and "bilibili" in str(c.get("domain") or "") and c.get("name")
    ]
    cookie_map = {str(c["name"]): str(c.get("value") or "") for c in bili_cookies}
    sessdata = cookie_map.get("SESSDATA", "").strip()
    csrf = cookie_map.get("bili_jct", "").strip()
    if not sessdata or not csrf:
        raise ValueError("B站 Cookie 缺少 SESSDATA 或 bili_jct，请重新登录")

    cookie_header = "; ".join(f"{c['name']}={c.get('value', '')}" for c in bili_cookies)
    uid = cookie_map.get("DedeUserID", "").strip()
    return _BiliAuth(cookie_header=cookie_header, csrf=csrf, uid=uid)


def _bili_video_headers(bvid: str, auth: _BiliAuth) -> dict[str, str]:
    return {
        "Cookie": auth.cookie_header,
        "User-Agent": _UA,
        "Referer": f"https://www.bilibili.com/video/{bvid}/",
        "Origin": "https://www.bilibili.com",
    }


def _get_cookie_path(cookie_file: str) -> str:
    """获取 cookie 文件的完整路径。"""
    return str(Path(BASE_DIR / "cookiesFile" / cookie_file))


def _get_account_cookie_file(account_id: str | int | None) -> str | None:
    """从数据库按账号 id 取 B 站 cookie 文件名;account_id 为空则取任一 B 站账号。"""
    conn = sqlite3.connect(str(Path(BASE_DIR / "db" / "database.db")))
    try:
        cursor = conn.cursor()
        if account_id is not None and str(account_id).strip() != "":
            cursor.execute(
                "SELECT filePath FROM user_info WHERE id = ? AND type = ?",
                (account_id, _BILI_PLATFORM_TYPE),
            )
        else:
            cursor.execute(
                "SELECT filePath FROM user_info WHERE type = ? LIMIT 1",
                (_BILI_PLATFORM_TYPE,),
            )
        row = cursor.fetchone()
        return row[0] if row else None
    finally:
        conn.close()


def _bili_api_get(url: str, cookie_path: str) -> dict:
    """带登录态请求 B站创作中心接口,返回响应 JSON。

    cookie_path 指向 Playwright storage_state JSON,解析出 bilibili 域的
    cookie 拼 Cookie 头;实测(cookie+UA+Referer)可通过风控。
    网络/HTTP 层失败抛异常,由调用方转 500。
    """
    state = json.loads(Path(cookie_path).read_text(encoding="utf-8"))
    cookie_str = "; ".join(
        f"{c['name']}={c['value']}"
        for c in state.get("cookies", [])
        if "bilibili" in c.get("domain", "")
    )
    headers = {
        "Cookie": cookie_str,
        "User-Agent": _UA,
        "Referer": _BILI_UPLOAD_URL,
        "Origin": "https://member.bilibili.com",
    }
    resp = requests.get(url, headers=headers, timeout=10)
    resp.raise_for_status()
    return resp.json()


@bilibili_bp.route('/collections', methods=['GET'])
def list_collections():
    """获取账号的合集列表(投稿表单「选择合集」数据源)。

    Query params:
        account_id: 账号 id(用于取 cookie)

    Returns:
        {"code": 200, "data": {"list": [{"name": 合集名, "id": 合集id,
         "total": 稿件数}...], "total": N, "tip": B站提示(可为空)}}
    """
    account_id = request.args.get('account_id')
    logger.info(f"[合集列表] 收到请求: account_id={account_id}")

    try:
        cookie_file = _get_account_cookie_file(account_id)
        if not cookie_file:
            logger.warning(f"[合集列表] 账号不存在: {account_id}")
            return jsonify({"code": 404, "msg": "没有可用的 B 站账号"}), 404

        cookie_path = _get_cookie_path(cookie_file)
        url = (
            f"{_BILI_SEASONS_API}?pn=1&ps=50&order=desc&sort=mtime"
            f"&filter=1&t={int(time.time() * 1000)}"
        )
        body = _bili_api_get(url, cookie_path)
        if body.get("code") != 0:
            msg = f"B站接口返回异常: code={body.get('code')} {body.get('message', '')}"
            logger.error(f"[合集列表] {msg}")
            return jsonify({"code": 500, "msg": msg}), 500

        data = body.get("data") or {}
        seasons = data.get("seasons") or []
        items = []
        for s in seasons:
            if not isinstance(s, dict):
                continue
            # seasons 元素字段名未固化(无合集账号无法实测有合集结构),
            # 合集名按 title/name/season_name 宽兼容取值
            name = (s.get("title") or s.get("name") or s.get("season_name") or "").strip()
            if not name:
                continue
            items.append({
                "name": name,
                "id": s.get("season_id") or s.get("id") or "",
                "total": s.get("total", ""),
            })
        tip = (data.get("tip") or {}).get("title") or ""
        logger.info(f"[合集列表] 成功,共 {len(items)} 个合集")
        return jsonify({
            "code": 200,
            "data": {"list": items, "total": len(items), "tip": tip},
        })
    except Exception as e:
        logger.error(f"[合集列表] 异常: {e}", exc_info=True)
        return jsonify({"code": 500, "msg": str(e)}), 500


@bilibili_bp.route('/topics', methods=['GET'])
def list_topics():
    """获取 B 站参与话题列表(投稿表单「参与话题」数据源)。

    Query params:
        account_id: 账号 id(用于取 cookie)
        title: 视频标题(可选,B 站按标题相关性推荐话题)

    Returns:
        {"code": 200, "data": {"list": [{"topicId","name","activityText",
         "activityDescription","playVv"}...], "total": N}}
    """
    account_id = request.args.get('account_id')
    title = request.args.get('title', '')
    logger.info(f"[话题列表] 收到请求: account_id={account_id} title={title!r}")

    try:
        cookie_file = _get_account_cookie_file(account_id)
        if not cookie_file:
            logger.warning(f"[话题列表] 账号不存在: {account_id}")
            return jsonify({"code": 404, "msg": "没有可用的 B 站账号"}), 404

        cookie_path = _get_cookie_path(cookie_file)
        params = {
            "pn": "0",
            "ps": "20",
            "title": title or "视频投稿",
            "platform": "pc",
            "t": str(int(time.time() * 1000)),
        }
        query = "&".join(f"{k}={quote(str(v), safe='')}" for k, v in params.items())
        body = _bili_api_get(f"{_BILI_TOPIC_API}?{query}", cookie_path)
        if body.get("code") != 0:
            msg = f"B站接口返回异常: code={body.get('code')} {body.get('message', '')}"
            logger.error(f"[话题列表] {msg}")
            return jsonify({"code": 500, "msg": msg}), 500

        topics = (body.get("data") or {}).get("topics") or []
        items = [
            {
                "topicId": t.get("topic_id"),
                "name": t.get("topic_name", ""),
                "activityText": t.get("activity_text") or "",
                "activityDescription": t.get("topic_description") or "",
                "playVv": t.get("arc_play_vv", 0),
            }
            for t in topics
            if t.get("topic_name")
        ]
        logger.info(f"[话题列表] 成功,共 {len(items)} 个话题")
        return jsonify({"code": 200, "data": {"list": items, "total": len(items)}})
    except Exception as e:
        logger.error(f"[话题列表] 异常: {e}", exc_info=True)
        return jsonify({"code": 500, "msg": str(e)}), 500


@bilibili_bp.route('/topic-search', methods=['GET'])
def search_topics():
    """按关键词搜索 B 站话题(投稿表单「参与话题」搜索数据源)。

    数据源(2026-11-07 弹层抓包):GET /x/vupre/web/topic/search,
    参数 keywords/page_size/offset;返回结构与推荐接口不同
    (data.result.topics[]: id/name/description/activity_sign/act_protocol),
    这里归一化成与 /topics 一致的 item 结构,前端组件无需区分。

    Query params:
        account_id: 账号 id(用于取 cookie)
        keyword:    搜索关键词(必填)

    Returns:
        {"code": 200, "data": {"list": [{"topicId","name","activityText",
         "activityDescription","playVv"}...], "total": N}}
    """
    account_id = request.args.get('account_id')
    keyword = (request.args.get('keyword') or '').strip()
    logger.info(f"[话题搜索] 收到请求: account_id={account_id} keyword={keyword!r}")

    if not keyword:
        return jsonify({"code": 400, "msg": "缺少keyword参数"}), 400

    try:
        cookie_file = _get_account_cookie_file(account_id)
        if not cookie_file:
            logger.warning(f"[话题搜索] 账号不存在: {account_id}")
            return jsonify({"code": 404, "msg": "没有可用的 B 站账号"}), 404

        cookie_path = _get_cookie_path(cookie_file)
        params = {
            "keywords": keyword,
            "page_size": "50",
            "offset": "0",
            "t": str(int(time.time() * 1000)),
        }
        query = "&".join(f"{k}={quote(str(v), safe='')}" for k, v in params.items())
        body = _bili_api_get(f"{_BILI_TOPIC_SEARCH_API}?{query}", cookie_path)
        if body.get("code") != 0:
            msg = f"B站接口返回异常: code={body.get('code')} {body.get('message', '')}"
            logger.error(f"[话题搜索] {msg}")
            return jsonify({"code": 500, "msg": msg}), 500

        topics = ((body.get("data") or {}).get("result") or {}).get("topics") or []
        items = [
            {
                "topicId": t.get("id"),
                "name": t.get("name", ""),
                "activityText": t.get("activity_sign") or "",
                "activityDescription": t.get("act_protocol") or "",
                "playVv": t.get("arc_play_vv", 0),
            }
            for t in topics
            if t.get("name")
        ]
        logger.info(f"[话题搜索] 成功,共 {len(items)} 个话题")
        return jsonify({"code": 200, "data": {"list": items, "total": len(items)}})
    except Exception as e:
        logger.error(f"[话题搜索] 异常: {e}", exc_info=True)
        return jsonify({"code": 500, "msg": str(e)}), 500


@bilibili_bp.route('/comments', methods=['POST'])
def post_comment():
    payload = request.get_json(silent=True) or {}
    if not isinstance(payload, dict):
        return jsonify({"code": 400, "msg": "请求体必须为 JSON 对象"}), 400

    raw_bvid = payload.get("bvid")
    bvid = raw_bvid.strip() if isinstance(raw_bvid, str) else ""
    if not _BVID_RE.match(bvid):
        return jsonify({"code": 400, "msg": "bvid 格式无效，需为 BV 开头的视频号"}), 400

    raw_message = payload.get("message")
    message = raw_message.strip() if isinstance(raw_message, str) else ""
    if not message or len(message) > 1000:
        return jsonify({"code": 400, "msg": "message 必须为 1–1000 字的非空字符串"}), 400

    raw_account_id = payload.get("account_id")
    if raw_account_id is None:
        account_id: str | int | None = None
    elif isinstance(raw_account_id, bool) or not isinstance(raw_account_id, (str, int)):
        return jsonify({"code": 400, "msg": "account_id 必须为字符串或整数"}), 400
    elif isinstance(raw_account_id, str):
        account_id = raw_account_id.strip() or None
    else:
        account_id = raw_account_id

    pin = payload.get("pin", False)
    if not isinstance(pin, bool):
        return jsonify({"code": 400, "msg": "pin 必须为布尔值"}), 400

    try:
        cookie_file = _get_account_cookie_file(account_id)
        if not cookie_file:
            return jsonify({"code": 404, "msg": "没有可用的 B 站账号"}), 404

        try:
            auth = _load_bili_auth(_get_cookie_path(cookie_file))
        except ValueError as exc:
            return jsonify({"code": 400, "msg": str(exc)}), 400

        headers = _bili_video_headers(bvid, auth)
        view_resp = requests.get(
            _BILI_VIEW_API,
            params={"bvid": bvid},
            headers=headers,
            timeout=15,
        )
        view_resp.raise_for_status()
        view_body = view_resp.json()
        view_data = view_body.get("data") or {}
        if view_body.get("code") != 0 or not view_data.get("aid"):
            msg = f"获取 B 站视频信息失败: code={view_body.get('code')} {view_body.get('message', '')}".strip()
            logger.error(f"[B站评论] {msg} bvid={bvid}")
            return jsonify({"code": 502, "msg": msg}), 502

        aid = int(view_data["aid"])
        owner_mid = str((view_data.get("owner") or {}).get("mid") or "")

        if pin and auth.uid and owner_mid and owner_mid != auth.uid:
            return jsonify({"code": 403, "msg": "仅支持置顶当前 B 站账号本人稿件下的评论"}), 403

        if pin:
            reply_resp = requests.get(
                _BILI_REPLY_LIST_API,
                params={"type": 1, "oid": aid, "pn": 1, "ps": 5, "sort": 2},
                headers=headers,
                timeout=15,
            )
            reply_resp.raise_for_status()
            reply_body = reply_resp.json()
            if reply_body.get("code") == 0:
                top = ((reply_body.get("data") or {}).get("upper") or {}).get("top")
                if isinstance(top, dict) and top.get("rpid") is not None:
                    top_message = ((top.get("content") or {}).get("message") or "").strip()
                    if top_message == message:
                        return jsonify({
                            "code": 200,
                            "data": {
                                "bvid": bvid,
                                "aid": aid,
                                "rpid": int(top["rpid"]),
                                "pinned": True,
                                "already_pinned": True,
                                "message": message,
                            },
                        })

        add_resp = requests.post(
            _BILI_REPLY_ADD_API,
            data={
                "type": 1,
                "oid": aid,
                "message": message,
                "plat": 1,
                "csrf": auth.csrf,
            },
            headers=headers,
            timeout=15,
        )
        add_resp.raise_for_status()
        add_body = add_resp.json()
        rpid_raw = (add_body.get("data") or {}).get("rpid")
        if add_body.get("code") != 0 or rpid_raw is None:
            msg = f"B 站发表评论失败: code={add_body.get('code')} {add_body.get('message', '')}".strip()
            logger.error(f"[B站评论] {msg} bvid={bvid}")
            return jsonify({"code": 500, "msg": msg}), 500

        rpid = int(rpid_raw)

        if pin:
            top_body: dict = {}
            try:
                for delay in _PIN_RETRY_DELAYS:
                    if delay > 0:
                        time.sleep(delay)
                    top_resp = requests.post(
                        _BILI_REPLY_TOP_API,
                        data={
                            "type": 1,
                            "oid": aid,
                            "rpid": rpid,
                            "action": 1,
                            "csrf": auth.csrf,
                        },
                        headers=headers,
                        timeout=15,
                    )
                    top_resp.raise_for_status()
                    top_body = top_resp.json()
                    if top_body.get("code") != _BILI_REPLY_NOT_FOUND_CODE:
                        break
            except Exception as exc:
                logger.error(f"[B站评论] 置顶异常: {exc} bvid={bvid} rpid={rpid}", exc_info=True)
                return jsonify({
                    "code": 500,
                    "msg": f"评论已发表但置顶失败: {exc}",
                    "data": {"bvid": bvid, "aid": aid, "rpid": rpid, "pinned": False},
                }), 500

            if top_body.get("code") != 0:
                msg = f"评论已发表但置顶失败: code={top_body.get('code')} {top_body.get('message', '')}".strip()
                logger.error(f"[B站评论] {msg} bvid={bvid} rpid={rpid}")
                return jsonify({
                    "code": 500,
                    "msg": msg,
                    "data": {"bvid": bvid, "aid": aid, "rpid": rpid, "pinned": False},
                }), 500

        logger.info(f"[B站评论] 成功 bvid={bvid} aid={aid} rpid={rpid} pinned={pin}")
        return jsonify({
            "code": 200,
            "data": {
                "bvid": bvid,
                "aid": aid,
                "rpid": rpid,
                "pinned": pin,
                "already_pinned": False,
                "message": message,
            },
        })
    except Exception as exc:
        logger.error(f"[B站评论] 异常: {exc} bvid={bvid}", exc_info=True)
        return jsonify({"code": 500, "msg": str(exc)}), 500
