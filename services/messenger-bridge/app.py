"""Send an operator-confirmed response using a configured Meta Page identity."""
import hmac
import os
import re

import requests
from flask import Flask, request, jsonify

app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = 16384


@app.post('/send')
def send():
    secret = os.environ.get('MESSENGER_BRIDGE_API_KEY', '')
    supplied = request.headers.get('X-Bridge-Key', '')
    if len(secret) < 24 or not hmac.compare_digest(secret.encode(), supplied.encode()):
        return jsonify(ok=False), 401
    page = os.environ.get('MESSENGER_PAGE_ID', '')
    token = os.environ.get('MESSENGER_PAGE_TOKEN', '')
    version = os.environ.get('META_GRAPH_VERSION', '')
    if not token or not page.isdigit() or not re.fullmatch(r'v\d+\.\d+', version):
        return jsonify(ok=False), 503
    data = request.get_json(silent=True) or {}
    recipient = str(data.get('thread_id') or '')
    text = str(data.get('message') or '').strip()
    if not recipient.isdigit() or not text or len(text) > 2000:
        return jsonify(ok=False), 400
    try:
        response = requests.post(f'https://graph.facebook.com/{version}/{page}/messages',
            headers={'Authorization': f'Bearer {token}'}, timeout=16, allow_redirects=False,
            json={'recipient': {'id': recipient}, 'messaging_type': 'RESPONSE', 'message': {'text': text}})
        if response.status_code == 200 and response.json().get('message_id'):
            return jsonify(ok=True)
    except (requests.RequestException, ValueError):
        pass
    return jsonify(ok=False), 502


if __name__ == '__main__':
    from waitress import serve
    serve(app, host=os.environ.get('MKT_WORKER_HOST', '0.0.0.0'), port=int(os.environ.get('PORT', 8091)), threads=4)
