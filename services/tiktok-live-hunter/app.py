"""Opt-in room listener. Only an authenticated operator can read the bounded buffer."""
import hashlib
import asyncio
import hmac
import os
import re
import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, List

import requests
from dotenv import load_dotenv
from flask import Flask, jsonify, request

if not os.environ.get('MKT_WORKER_HOST'):
    load_dotenv(override=False)

PORT = int(os.environ.get('PORT', '8093') or 8093)
WORKER_KEY = (os.environ.get('TIKTOK_LIVE_HUNTER_KEY') or os.environ.get('WORKER_API_KEY') or '').strip()
GEMINI_API_KEY = (os.environ.get('GEMINI_API_KEY') or '').strip()
GEMINI_FAST_MODEL = (os.environ.get('GEMINI_MODEL_FAST') or 'gemini-3.1-flash-lite').strip()

_BUYING_INTENT_RE = re.compile(
    r'(?:giá|bao nhiêu|bn\b|ib\b|inbox|tư vấn|mua|đặt|chốt|ship|giao hàng|còn không|địa chỉ|sđt|zalo|0[35789]\d{8})',
    re.I,
)
_PHONE_RE = re.compile(r'(?:\+?84|0)[235789][\d.\-\s]{7,11}\d')

app = Flask(__name__)
_LOCK = threading.Lock()
_ACTIVE_ROOMS: Dict[str, Dict[str, Any]] = {}
_CAPTURED_LEADS: List[Dict[str, Any]] = []
_MAX_LEADS = 500


def _authorized() -> bool:
    if len(WORKER_KEY) < 24:
        return False
    candidate = (request.headers.get('X-Worker-Key') or '').strip()
    if not candidate:
        auth = request.headers.get('Authorization', '')
        candidate = auth[7:].strip() if auth.startswith('Bearer ') else ''
    return bool(candidate) and hmac.compare_digest(candidate, WORKER_KEY)

def _score_comment_with_gemini(handle: str, author: str, comment: str) -> Dict[str, Any]:
    if not GEMINI_API_KEY:
        return {'is_lead': True, 'need': comment[:180], 'urgency': 'medium'}
    url = f'https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_FAST_MODEL}:generateContent'
    prompt = (
        'Phân loại bình luận livestream TikTok tiếng Việt sau có phải khách hàng tiềm năng (lead mua hàng) không.\n'
        f'Kênh live: @{handle}\nNgười bình luận: {author}\nNội dung: {comment[:400]}\n'
        'Trả JSON: {"is_lead": true/false, "need": "nhu cầu ngắn gọn", "urgency": "low|medium|high"}'
    )
    try:
        r = requests.post(
            url,
            headers={'Content-Type': 'application/json', 'X-goog-api-key': GEMINI_API_KEY},
            json={'contents': [{'parts': [{'text': prompt}]}], 'generationConfig': {'responseMimeType': 'application/json'}},
            timeout=15,
        )
        data = r.json()
        text = ((data.get('candidates') or [{}])[0].get('content') or {}).get('parts', [{}])[0].get('text', '{}')
        import json
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except Exception:
        pass
    return {'is_lead': True, 'need': comment[:180], 'urgency': 'medium'}



def _room_worker(handle: str, stop_event: threading.Event) -> None:
    try:
        from TikTokLive import TikTokLiveClient
        from TikTokLive.events import CommentEvent, ConnectEvent, DisconnectEvent
    except ImportError:
        with _LOCK:
            if _ACTIVE_ROOMS.get(handle, {}).get('stop_event') is stop_event:
                _ACTIVE_ROOMS[handle]['status'] = 'error'
                _ACTIVE_ROOMS[handle]['error'] = 'Chưa cài TikTokLive (pip install TikTokLive)'
        return

    async def runner():
        client = TikTokLiveClient(unique_id=f'@{handle}')

        @client.on(ConnectEvent)
        async def on_connect(_event):
            with _LOCK:
                if _ACTIVE_ROOMS.get(handle, {}).get('stop_event') is stop_event:
                    _ACTIVE_ROOMS[handle]['status'] = 'connected'

        @client.on(CommentEvent)
        async def on_comment(event):
            if stop_event.is_set():
                await client.disconnect()
                return
            text = str(getattr(event, 'comment', '') or '').strip()
            user = getattr(event, 'user', None)
            author = str(getattr(user, 'nickname', None) or getattr(user, 'unique_id', None) or 'TikTok User')
            if not text or not _BUYING_INTENT_RE.search(text):
                return
            phones = [re.sub(r'[\s.-]+', '', p) for p in _PHONE_RE.findall(text)]
            event_key = str(getattr(event, 'id', '') or f'{author}:{text}')
            lead_id = hashlib.sha256(f'{handle}:{event_key}'.encode()).hexdigest()[:32]
            with _LOCK:
                if any(r['id'] == lead_id for r in _CAPTURED_LEADS):
                    return
            scored = await asyncio.to_thread(_score_comment_with_gemini, handle, author, text)
            if stop_event.is_set():
                return
            if not scored.get('is_lead', True) and not phones:
                return
            lead = {
                'id': lead_id,
                'channel': handle,
                'author': author,
                'author_id': str(getattr(user, 'unique_id', '') or ''),
                'comment': text[:500],
                'phone': phones[0] if phones else '',
                'need': str(scored.get('need') or text[:180]),
                'urgency': str(scored.get('urgency') or ('high' if phones else 'medium')),
                'captured_at': datetime.now(timezone.utc).replace(tzinfo=None).isoformat(timespec='seconds') + 'Z',
            }
            with _LOCK:
                _CAPTURED_LEADS.append(lead)
                if len(_CAPTURED_LEADS) > _MAX_LEADS:
                    del _CAPTURED_LEADS[: len(_CAPTURED_LEADS) - _MAX_LEADS]
                if _ACTIVE_ROOMS.get(handle, {}).get('stop_event') is stop_event:
                    _ACTIVE_ROOMS[handle]['leads_count'] = int(_ACTIVE_ROOMS[handle].get('leads_count') or 0) + 1


        @client.on(DisconnectEvent)
        async def on_disconnect(_event):
            with _LOCK:
                if _ACTIVE_ROOMS.get(handle, {}).get('stop_event') is stop_event:
                    _ACTIVE_ROOMS[handle]['status'] = 'disconnected'

        handle_task = await client.start()
        while not stop_event.is_set() and not handle_task.done():
            await asyncio.sleep(0.5)
        if stop_event.is_set() and not handle_task.done():
            await client.disconnect()
        await handle_task

    try:
        asyncio.run(runner())
    except Exception as exc:
        with _LOCK:
            if _ACTIVE_ROOMS.get(handle, {}).get('stop_event') is stop_event:
                _ACTIVE_ROOMS[handle]['status'] = 'error'
                _ACTIVE_ROOMS[handle]['error'] = type(exc).__name__


@app.get('/health')
def health():
    if not _authorized():
        return jsonify(ok=False), 401
    with _LOCK:
        rooms = {k: {fk: fv for fk, fv in v.items() if fk != 'stop_event'} for k, v in _ACTIVE_ROOMS.items()}
    return jsonify({'ok': True, 'service': 'tiktok-live-hunter', 'active_rooms': rooms, 'leads_buffered': len(_CAPTURED_LEADS)})


@app.post('/live/start')
def live_start():
    if not _authorized():
        return jsonify({'ok': False, 'error': 'Unauthorized'}), 401
    body = request.get_json(silent=True) or {}
    handle = re.sub(r'[^A-Za-z0-9._-]', '', str(body.get('username') or body.get('channel') or '').lstrip('@').strip())
    if not handle:
        return jsonify({'ok': False, 'error': 'Thiếu TikTok @username đang livestream.'}), 400
    with _LOCK:
        if handle in _ACTIVE_ROOMS and _ACTIVE_ROOMS[handle].get('status') in ('starting', 'connected'):
            return jsonify({'ok': True, 'channel': handle, 'status': _ACTIVE_ROOMS[handle]['status']})
        if len(_ACTIVE_ROOMS) >= 4 and handle not in _ACTIVE_ROOMS:
            return jsonify(ok=False, error='Room limit'), 429
        stop_event = threading.Event()
        _ACTIVE_ROOMS[handle] = {'status': 'starting', 'started_at': time.time(), 'leads_count': 0, 'stop_event': stop_event}
    threading.Thread(target=_room_worker, args=(handle, stop_event), daemon=True).start()
    return jsonify({'ok': True, 'channel': handle, 'status': 'starting'})


@app.post('/live/stop')
def live_stop():
    if not _authorized():
        return jsonify({'ok': False, 'error': 'Unauthorized'}), 401
    body = request.get_json(silent=True) or {}
    handle = re.sub(r'[^A-Za-z0-9._-]', '', str(body.get('username') or body.get('channel') or '').lstrip('@').strip())
    with _LOCK:
        room = _ACTIVE_ROOMS.pop(handle, None)
    if room and room.get('stop_event'):
        room['stop_event'].set()
    return jsonify({'ok': True, 'stopped': handle})


@app.get('/live/leads')
def live_leads():
    if not _authorized():
        return jsonify({'ok': False, 'error': 'Unauthorized'}), 401
    with _LOCK:
        rows = list(reversed(_CAPTURED_LEADS[-100:]))
        rooms = {k: v['status'] for k, v in _ACTIVE_ROOMS.items()}
    return jsonify({'ok': True, 'count': len(rows), 'leads': rows, 'rooms': rooms})


if __name__ == '__main__':
    from waitress import serve
    from TikTokLive import TikTokLiveClient
    from TikTokLive.events import CommentEvent, ConnectEvent, DisconnectEvent
    serve(app, host=os.environ.get('MKT_WORKER_HOST', '0.0.0.0'), port=PORT, threads=4)
