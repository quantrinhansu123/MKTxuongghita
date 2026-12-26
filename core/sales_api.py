"""Additional MKT features. All routes run behind the main staff-session check."""
import hashlib
import json
import os
import re
import threading
import time
from urllib.parse import urlsplit

from flask import Blueprint, jsonify, request
import requests

from core import ai_telemetry, consultation as sales, embedded_sales


class Problem(Exception):
    def __init__(self, message, status=400):
        self.message = message
        self.status = status


def connection(service):
    env = {'zalo': 'ZALO_BRIDGE', 'messenger': 'MESSENGER_BRIDGE', 'live': 'TIKTOK_LIVE_HUNTER'}[service]
    url = os.environ.get(env + '_URL', '').strip().rstrip('/')
    key = os.environ.get(env + ('_KEY' if service == 'live' else '_API_KEY'), '').strip()
    parsed = urlsplit(url)
    internal = parsed.scheme == 'http' and parsed.hostname in {
        '127.0.0.1', 'localhost', 'zalo-bridge', 'messenger-bridge', 'tiktok-live-hunter'}
    if len(key) < 24 or not parsed.hostname or (parsed.scheme != 'https' and not internal):
        return None
    return url, {'X-Worker-Key' if service == 'live' else 'X-Bridge-Key': key}


def configured(service):
    return bool(connection(service)) or embedded_sales.available(service)


def destination(backend, channel, key):
    # DOM conversation keys are not platform IDs. Never infer a recipient from a title.
    try:
        routes = json.loads(os.environ.get('SALES_RECIPIENTS') or '{}')
    except ValueError:
        return None
    if not isinstance(routes, dict):
        return None
    mapping = routes.get(f'{channel}:{backend._current_staff_id()}:{key}')
    return mapping if isinstance(mapping, str) and re.fullmatch(r'[0-9]{4,32}', mapping) else None


def dispatch(service, path, payload=None):
    config = connection(service) or embedded_sales.start(service)
    if not config:
        raise Problem('Dịch vụ chưa được kết nối. Liên hệ quản trị viên.', 503)
    url, headers = config
    try:
        with requests.Session() as session:
            if urlsplit(url).scheme == 'http':
                session.trust_env = False
            response = session.request('GET' if payload is None else 'POST', url + path,
                                       headers=headers, json=payload, timeout=(4, 22), allow_redirects=False)
        data = response.json()
        if response.status_code not in (200, 201, 202) or not isinstance(data, dict) or data.get('ok') is not True:
            raise Problem('Dịch vụ đã từ chối yêu cầu. Kiểm tra kết nối và quyền tài khoản.', 502)
        return data
    except requests.Timeout:
        raise Problem('Dịch vụ chưa xác nhận kết quả. Kiểm tra trước khi thử lại.', 504)
    except (requests.RequestException, ValueError):
        raise Problem('Không nhận được phản hồi hợp lệ từ dịch vụ.', 502)


def body():
    value = request.get_json(silent=True)
    if not isinstance(value, dict):
        raise Problem('Nội dung yêu cầu không hợp lệ.')
    return value


def conversation(backend, channel, key, *, notes_only=False):
    if channel not in ('messenger', 'zalo') or not key or len(key) > 180:
        raise Problem('Thiếu mã hội thoại hoặc sai kênh.')
    is_group = False
    target_warning = ''
    if channel == 'zalo':
        targets, target_warning = backend._load_zalo_sync_targets()
        target = next((r for r in targets if r.get('target_key') == key), None)
        if target:
            if target.get('approval_status') != 'approved' or not target.get('is_group'):
                raise Problem('Nhóm chưa được duyệt.', 403)
            is_group = True
        load = backend._load_zalo_threads
    else:
        load = backend._load_messenger_threads
    rows, messages, thread_warning = load(conversation_key=key, limit=50)
    warnings = [w for w in (target_warning, thread_warning) if w]
    limited = bool(warnings)
    if limited:
        # Only admins may annotate an existing inbox backup. Never use it to
        # authorize an external send, AI extraction or a new group.
        if not (notes_only and backend._is_admin() and all('42501' in w for w in warnings)
                and backend._has_saved_inbox_thread(channel, key)):
            raise Problem('Chưa xác minh được quyền hội thoại. Kiểm tra cấu hình Supabase trên máy chủ.', 503)
    row = next((r for r in rows if backend._messenger_row_conversation_key(r) == key), None)
    if not row or not backend._current_staff_id():
        raise Problem('Không tìm thấy hội thoại.', 404)
    owner = str(row.get('captured_by_staff_id') or row.get('owner_key') or '')
    if not backend._is_admin() and owner != str(backend._current_staff_id()):
        raise Problem('Không có quyền xem hội thoại này.', 403)
    history = [] if notes_only else [r for r in messages if backend._messenger_row_conversation_key(r) == key]
    return history, is_group, limited


def memory_scope(channel, key):
    return f'memory:{channel}:{key}'


def with_context(profile, channel, key, question):
    try:
        facts = sales.store.read(memory_scope(channel, key))
        matches = sales.search(question, limit=3)
        text = '\n'.join([r['fact'] for r in facts[:6]] + [r['content'] for r in matches])
        return {**(profile or {}), 'consultation_context': text[:3000]}
    except Exception:
        # A storage outage must not disable existing reply suggestions.
        return profile


def register(app, backend):
    bp = Blueprint('sales', __name__, url_prefix='/api')
    guard = threading.Lock()
    pending = {}

    @bp.errorhandler(Problem)
    def problem(exc):
        return jsonify(ok=False, error=exc.message), exc.status

    @bp.errorhandler(Exception)
    def unavailable(exc):
        app.logger.warning('Sales feature %s failed (%s)', request.endpoint, type(exc).__name__)
        return jsonify(ok=False, error='Không thể hoàn tất thao tác. Kiểm tra kết nối và cấu hình lưu trữ.'), 503

    @bp.before_request
    def cap_body():
        if request.content_length and request.content_length > 65536:
            raise Problem('Nội dung quá dài.', 413)

    def admin():
        if not backend._is_admin():
            raise Problem('Chỉ quản trị viên được thực hiện thao tác này.', 403)

    @bp.get('/sales/status')
    def status():
        if backend._is_admin():
            embedded_sales.prepare_live()
        return jsonify(ok=True, admin=backend._is_admin(), storage='supabase' if backend.USE_SUPABASE else 'memory',
                       zalo=configured('zalo'), messenger=configured('messenger'),
                       live=configured('live'), ai=bool(backend._get_classifier().api_key))

    @bp.get('/ai/usage')
    def usage():
        admin()
        return jsonify(ai_telemetry.get_usage_summary(request.args.get('limit', 50, type=int)))

    @bp.get('/knowledge')
    def documents():
        docs = {}
        for r in sales.store.read(sales.KNOWLEDGE):
            info = docs.setdefault(r['document_id'], {k: r[k] for k in ('document_id', 'title', 'updated_at')})
            info['chunks'] = info.get('chunks', 0) + 1
            info['embedded'] = info.get('embedded', 0) + int(bool(r.get('vector')))
        return jsonify(ok=True, documents=list(docs.values()))

    @bp.post('/knowledge/sync')
    def sync():
        admin()
        data = body()
        profile = data.get('include_business_profile') is True
        title = 'Hồ sơ doanh nghiệp' if profile else str(data.get('title') or '').strip()
        content = sales.profile_text(backend._business_profile or {}) if profile else str(data.get('content') or '')
        if not title or not content.strip() or len(title) > 120 or len(content) > 4000:
            raise Problem('Cần tiêu đề và nội dung, tối đa 4.000 ký tự. Kiểm tra hồ sơ doanh nghiệp nếu đang đồng bộ.')
        key = backend._get_ai_key('gemini') if data.get('embed') is True else ''
        if data.get('embed') and not key:
            raise Problem('Chưa cấu hình Gemini. Có thể bỏ chọn tìm kiếm ngữ nghĩa.')
        try:
            return jsonify(ok=True, **sales.index_document(title, content, key, profile=profile))
        except OverflowError:
            raise Problem('Kho đã đủ 64 đoạn. Xóa tài liệu cũ trước khi thêm.')

    @bp.delete('/knowledge/<doc>')
    def remove_document(doc):
        admin()
        sales.store.change(sales.KNOWLEDGE, lambda rows: [r for r in rows if r['document_id'] != doc])
        return jsonify(ok=True)

    @bp.route('/knowledge/search', methods=['GET', 'POST'])
    def search():
        data = request.args if request.method == 'GET' else body()
        query = str(data.get('query') or data.get('q') or '').strip()
        if not query or len(query) > 500:
            raise Problem('Nhập câu hỏi tối đa 500 ký tự.')
        key = backend._get_ai_key('gemini') if data.get('embed') is True else ''
        matches = sales.search(query, key)
        return jsonify(ok=True, results=matches)

    @bp.route('/customer-memory/<key>', methods=['GET', 'DELETE'])
    def memories(key):
        channel = request.args.get('channel', 'zalo')
        _, _, limited = conversation(backend, channel, key, notes_only=True)
        scope = memory_scope(channel, key)
        if request.method == 'DELETE':
            remove = request.args.get('id')
            facts = sales.store.change(scope, lambda rows: [r for r in rows if r['id'] != remove])
        else:
            facts = sales.store.read(scope)
        return jsonify(ok=True, memories=facts, manual_only=limited,
                       linked=not limited and bool(destination(backend, channel, key)))

    @bp.post('/customer-memory/extract')
    def extract():
        data = body()
        messages, _, _ = conversation(backend, data.get('channel', 'zalo'), str(data.get('customer_key') or ''))
        classifier = backend._get_classifier()
        if not classifier.api_key:
            raise Problem('Chưa cấu hình AI. Có thể nhập ghi chú thủ công.', 422)
        try:
            return jsonify(ok=True, facts=sales.draft_memories(classifier, messages))
        except Exception:
            raise Problem('Chưa trích xuất được thông tin khách hàng.', 502)

    @bp.post('/customer-memory')
    def save():
        data = body()
        channel = data.get('channel', 'zalo')
        key = str(data.get('customer_key') or '')
        conversation(backend, channel, key, notes_only=True)
        fact = data.get('fact')
        if not isinstance(fact, str) or not fact.strip() or len(fact) > 240:
            raise Problem('Ghi chú cần có nội dung, tối đa 240 ký tự.')
        try:
            return jsonify(ok=True, memories=sales.remember(memory_scope(channel, key), [fact]))
        except OverflowError:
            raise Problem('Đã đủ 40 ghi chú. Vui lòng xóa thông tin không còn phù hợp.')

    @bp.get('/zalo/bridge/status')
    def bridge():
        if not configured('zalo'):
            return jsonify(ok=True, configured=False, status='not_configured')
        result = dispatch('zalo', '/health')
        return jsonify(ok=True, configured=True, status=result.get('status', 'unknown'))

    @bp.post('/zalo/qr')
    def qr():
        admin()
        data = dispatch('zalo', '/qr')
        code = str(data.get('qr_base64') or '').removeprefix('data:image/png;base64,')
        if len(code) > 500000 or not re.fullmatch('[A-Za-z0-9+/=]*', code):
            raise Problem('Mã QR không hợp lệ.', 502)
        return jsonify(ok=True, qr_base64=code, logged_in=data.get('status') == 'connected'), 200, {'Cache-Control':'no-store'}

    @bp.post('/messenger/send')
    @bp.post('/zalo/send')
    def send():
        data = body()
        channel = request.path.split('/')[2]
        key = str(data.get('conversation_key') or '')
        message = str(data.get('message') or '').strip()
        if not message or len(message) > 2000 or data.get('confirmed') is not True:
            raise Problem('Vui lòng xác nhận tin nhắn từ 1 đến 2.000 ký tự.')
        _, group, _ = conversation(backend, channel, key)
        if not configured(channel):
            raise Problem('Dịch vụ gửi tin chưa được cấu hình.', 503)
        thread = destination(backend, channel, key)
        if not thread:
            raise Problem('Chưa xác minh người nhận cho hội thoại này.', 409)
        identity = (channel, key, hashlib.sha256(message.encode()).digest())
        with guard:
            ts = time.monotonic()
            for item in list(pending):
                if pending[item] < ts - 35:
                    del pending[item]
            if identity in pending:
                raise Problem('Tin vừa được yêu cầu gửi. Kiểm tra hội thoại trước khi gửi lại.', 409)
            pending[identity] = ts
        dispatch(channel, '/send', {'thread_id': thread, 'thread_type': 'group' if group else 'user',
                 'message': message, 'staff_id': str(backend._current_staff_id())})
        return jsonify(ok=True, provider=channel)

    @bp.get('/tiktok/live/leads')
    def live_leads():
        admin()
        response = dispatch('live', '/live/leads')
        return jsonify(ok=True, leads=response.get('leads', [])[:100], rooms=response.get('rooms', {}))

    @bp.post('/tiktok/live/<action>')
    def live(action):
        admin()
        data = body()
        if action == 'import':
            wanted = data.get('ids')
            if not isinstance(wanted, list) or not 1 <= len(wanted) <= 100:
                raise Problem('Chọn từ 1 đến 100 bình luận.')
            batch = [r for r in dispatch('live', '/live/leads').get('leads', []) if r.get('id') in wanted]
            if not batch:
                raise Problem('Bình luận đã hết hạn. Tải lại danh sách.', 404)
            return jsonify(ok=True, imported=backend._import_live_comments(batch))
        channel = str(data.get('channel') or '').strip().lstrip('@')
        if action not in ('start', 'stop') or not re.fullmatch(r'[a-zA-Z0-9_.]{2,32}', channel):
            raise Problem('Kiểm tra tên kênh TikTok.')
        result = dispatch('live', '/live/' + action, {'channel': channel})
        return jsonify(ok=True, status=result.get('status', 'stopped'), channel=channel)

    app.register_blueprint(bp)
