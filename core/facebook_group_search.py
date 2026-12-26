"""Read the first Facebook group-search page using the current staff's cookie.

No Graph group-search API, automatic joining, CAPTCHA bypass, or shared cookie
fallback. Facebook can withhold search results; report that instead of inventing
results or treating an unsupported page as a successful exhaustive search.
"""

import copy
import hashlib
import json
import math
import re
import threading
import time
from html.parser import HTMLParser
from urllib.parse import urlencode, urljoin, urlsplit

import requests


MAX_PAGE_BYTES = 3 * 1024 * 1024
FACEBOOK_HOSTS = {"facebook.com", "www.facebook.com", "m.facebook.com", "mbasic.facebook.com", "web.facebook.com"}


class FacebookGroupSearchError(Exception):
    def __init__(self, message, code="facebook_search_failed", status=502, retry_after=None):
        super().__init__(message)
        self.code = code
        self.status = status
        self.retry_after = retry_after


def group_search_url(keyword):
    return "https://www.facebook.com/search/groups/?" + urlencode({"q": keyword})


def _group_link(url):
    try:
        parsed = urlsplit(urljoin("https://www.facebook.com/", str(url or "")))
    except ValueError:
        return None
    if parsed.scheme != "https" or parsed.hostname not in FACEBOOK_HOSTS:
        return None
    match = re.fullmatch(r"/groups/(\d{10,20})/?", parsed.path)
    return (match.group(1), f"https://www.facebook.com/groups/{match.group(1)}/") if match else None


class _SearchDocument(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.scripts = []
        self.anchors = []
        self.login_form = False
        self._script = None
        self._anchor = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "script":
            self._script = [] if attrs.get("type", "").split(";", 1)[0] == "application/json" else None
        if tag == "form" and re.search(r"/(?:login|checkpoint)(?:[/.?]|$)", attrs.get("action", ""), re.I):
            self.login_form = True
        if tag == "a":
            link = _group_link(attrs.get("href"))
            self._anchor = {"link": link, "label": attrs.get("aria-label") or attrs.get("title"), "text": []} if link else None

    def handle_data(self, data):
        if self._script is not None:
            self._script.append(data)
        elif self._anchor is not None:
            self._anchor["text"].append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self._script is not None:
            if len(self.scripts) < 100:
                self.scripts.append("".join(self._script))
            self._script = None
        if tag == "a" and self._anchor is not None:
            self.anchors.append(self._anchor)
            self._anchor = None


def _group_from_node(node):
    name = node.get("name")
    if not isinstance(name, str) or not name.strip():
        return None
    kind = str(node.get("__typename") or "")
    if kind and kind != "Group":
        return None
    raw_url = node.get("url") or node.get("group_url")
    link = _group_link(raw_url) if isinstance(raw_url, str) else None
    raw_id = str(node.get("group_id") or node.get("id") or "")
    if not link and kind == "Group" and re.fullmatch(r"\d{10,20}", raw_id):
        link = _group_link(f"/groups/{raw_id}/")
    if not link:
        return None
    members = node.get("group_member_profiles") or {}
    count = members.get("count") if isinstance(members, dict) else None
    if count is None:
        count = node.get("member_count")
    count = count if isinstance(count, int) and not isinstance(count, bool) and count >= 0 else None
    text = node.get("group_members_count_text") or {}
    text = text.get("text", "") if isinstance(text, dict) else text
    privacy = str(node.get("privacy") or node.get("group_privacy") or "").upper()
    return {
        "id": link[0], "name": name.strip()[:160], "url": link[1],
        "member_count": count, "members_text": str(text or "")[:120],
        "privacy": privacy if privacy in ("PUBLIC", "PRIVATE", "CLOSED", "SECRET") else "",
    }


def parse_group_search_html(html, limit=20):
    document = _SearchDocument()
    document.feed(html)
    if document.login_form:
        raise FacebookGroupSearchError(
            "Cookie Facebook hết hạn hoặc Facebook yêu cầu đăng nhập lại. Cập nhật cookie tại Tài khoản nhân sự.",
            "facebook_login_required", 403,
        )
    groups = {}
    for script in document.scripts:
        try:
            stack = [json.loads(script)]
        except (ValueError, RecursionError):
            continue
        visited = 0
        while stack and visited < 50000:
            node = stack.pop()
            visited += 1
            if isinstance(node, dict):
                group = _group_from_node(node)
                if group:
                    current = groups.get(group["id"])
                    groups[group["id"]] = ({**current, **{k: v for k, v in group.items() if v is not None and v != ""}}
                                           if current else group)
                stack.extend(reversed(list(node.values())))
            elif isinstance(node, list):
                stack.extend(reversed(node))
    for anchor in document.anchors:
        group_id, url = anchor["link"]
        name = re.sub(r"\s+", " ", anchor["label"] or " ".join(anchor["text"])).strip()
        if not name or name.casefold() in {"join", "visit", "view group", "tham gia", "xem nhóm"}:
            continue
        if group_id not in groups:
            groups[group_id] = {"id": group_id, "name": name[:160], "url": url,
                                "member_count": None, "members_text": "", "privacy": ""}
    return list(groups.values())[:limit]


def _blocked_path(url):
    return re.search(r"/(?:login|checkpoint|two_step_verification)(?:[/.?]|$)", urlsplit(url).path, re.I)


def _fetch_search_page(url, cookie):
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
        "Cookie": cookie,
    }
    deadline = time.monotonic() + 25
    with requests.Session() as session:
        # Redirects are followed manually: never forward a staff's Cookie header
        # to an arbitrary external host, even if an upstream response asks us to.
        for _ in range(4):
            if _blocked_path(url):
                raise FacebookGroupSearchError("Facebook yêu cầu đăng nhập hoặc xác minh. Mở Facebook xử lý rồi cập nhật cookie.", "facebook_login_required", 403)
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise requests.Timeout()
            with session.get(url, headers=headers, timeout=(min(5, remaining), min(15, remaining)),
                             allow_redirects=False, stream=True) as response:
                if response.status_code in (301, 302, 303, 307, 308):
                    next_url = urljoin(url, response.headers.get("Location", ""))
                    parsed = urlsplit(next_url)
                    if parsed.scheme != "https" or parsed.hostname not in FACEBOOK_HOSTS:
                        raise FacebookGroupSearchError("Facebook chuyển hướng ngoài trang tìm kiếm; đã dừng để bảo vệ cookie.")
                    url = next_url
                    continue
                if response.status_code in (401, 403):
                    raise FacebookGroupSearchError("Facebook từ chối truy cập. Kiểm tra cookie hoặc mở Facebook để xử lý xác minh.", "facebook_access_denied", 403)
                if response.status_code == 429:
                    raise FacebookGroupSearchError("Facebook đang giới hạn tìm kiếm. Đợi một phút rồi thử lại.", "facebook_rate_limited", 429, 60)
                if response.status_code >= 400:
                    raise FacebookGroupSearchError("Facebook chưa trả được trang tìm kiếm. Vui lòng thử lại sau.")
                chunks, size = [], 0
                for chunk in response.iter_content(65536):
                    if time.monotonic() > deadline:
                        raise requests.Timeout()
                    size += len(chunk)
                    if size > MAX_PAGE_BYTES:
                        raise FacebookGroupSearchError("Trang tìm kiếm quá lớn để xử lý an toàn. Hãy thử từ khóa cụ thể hơn.")
                    chunks.append(chunk)
                html = b"".join(chunks).decode("utf-8", errors="replace")
                if re.search(r'"checkpoint_url"\s*:\s*"[^"\s]*checkpoint|"is_checkpointed"\s*:\s*true|<title>\s*(?:Security Check|Kiểm tra bảo mật)', html, re.I):
                    raise FacebookGroupSearchError("Facebook yêu cầu xác minh. Mở Facebook để xử lý, hệ thống không tự vượt bước xác minh.", "facebook_checkpoint", 403)
                return html
    raise FacebookGroupSearchError("Facebook chuyển hướng quá nhiều lần. Kiểm tra phiên đăng nhập Facebook.")


class FacebookGroupSearcher:
    def __init__(self, fetch_page=None):
        self.fetch_page = fetch_page or _fetch_search_page
        self._lock = threading.Lock()
        self._cache = {}
        self._last_request = {}

    def search(self, keyword, cookie, limit=20):
        if not isinstance(keyword, str):
            raise FacebookGroupSearchError("Từ khóa phải là văn bản.", "invalid_keyword", 400)
        keyword = " ".join(keyword.split())
        if not 2 <= len(keyword) <= 120:
            raise FacebookGroupSearchError("Nhập từ khóa từ 2 đến 120 ký tự.", "invalid_keyword", 400)
        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 30:
            raise FacebookGroupSearchError("Số kết quả phải từ 1 đến 30.", "invalid_limit", 400)
        cookie = str(cookie or "").strip()
        if not all(re.search(r"(?:^|;\s*)" + key + r"=[^;\s]+", cookie) for key in ("c_user", "xs")):
            raise FacebookGroupSearchError("Chưa có cookie Facebook hợp lệ cho tài khoản này. Thêm cookie tại Tài khoản nhân sự trước khi tìm group.", "facebook_cookie_required", 400)
        identity = hashlib.sha256(cookie.encode()).hexdigest()
        key = (identity, keyword.casefold(), limit)
        now = time.monotonic()
        with self._lock:
            self._cache = {k: v for k, v in self._cache.items() if now - v[0] < 60}
            self._last_request = {k: v for k, v in self._last_request.items() if now - v < 60}
            if key in self._cache:
                result = copy.deepcopy(self._cache[key][1])
                result["cached"] = True
                return result
            retry = 5 - (now - self._last_request.get(identity, -math.inf))
            if retry > 0:
                raise FacebookGroupSearchError("Vui lòng đợi vài giây trước khi tìm tiếp.", "search_cooldown", 429, math.ceil(retry))
            if len(self._last_request) >= 128:
                raise FacebookGroupSearchError("Tìm kiếm đang bận. Vui lòng thử lại sau.", "search_busy", 429, 5)
            self._last_request[identity] = now
        url = group_search_url(keyword)
        try:
            html = self.fetch_page(url, cookie)
            groups = parse_group_search_html(html, limit)
        except requests.Timeout:
            raise FacebookGroupSearchError("Facebook phản hồi quá chậm. Thử lại sau hoặc mở tìm kiếm trực tiếp trên Facebook.", "facebook_timeout", 504) from None
        except requests.RequestException:
            raise FacebookGroupSearchError("Không kết nối được Facebook. Kiểm tra mạng rồi thử lại.") from None
        result = {"groups": groups, "search_url": url, "cached": False,
                  "warning": "" if groups else "Facebook không trả về group đọc được trên trang đầu (có thể không có kết quả hoặc trang tìm kiếm đã thay đổi). Hãy thử từ khóa khác hoặc mở Facebook để kiểm tra."}
        with self._lock:
            if len(self._cache) >= 128:
                self._cache.pop(next(iter(self._cache)))
            self._cache[key] = (time.monotonic(), copy.deepcopy(result))
        return result


_searcher = FacebookGroupSearcher()


def search_facebook_groups(keyword, cookie, limit=20):
    return _searcher.search(keyword, cookie, limit)
