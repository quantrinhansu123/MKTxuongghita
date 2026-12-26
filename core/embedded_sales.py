"""Manage private sales workers on the single-instance MKT web service."""
import atexit
import importlib.util
import logging
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time

ROOT = Path(__file__).resolve().parents[1] / 'services'
WORKERS = {
    'zalo': ('zalo-bridge', 'ZALO_BRIDGE_API_KEY', 'X-Bridge-Key'),
    'messenger': ('messenger-bridge', 'MESSENGER_BRIDGE_API_KEY', 'X-Bridge-Key'),
    'live': ('tiktok-live-hunter', 'TIKTOK_LIVE_HUNTER_KEY', 'X-Worker-Key'),
}
_locks = {name: threading.Lock() for name in WORKERS}
_running = {}
_warm_lock = threading.Lock()
_warming = False


def enabled():
    explicit = os.environ.get('MKT_EMBEDDED_TOOLS', '').lower().strip()
    if explicit:
        return explicit in ('1', 'true', 'yes')
    return (os.environ.get('RENDER_EXTERNAL_HOSTNAME') == 'mktxuongghita-api.onrender.com'
            and os.environ.get('MKT_OFFLINE') != '1')


def available(name):
    if not enabled() or name not in WORKERS:
        return False
    folder, variable, _ = WORKERS[name]
    # A configured external worker takes precedence, even if misconfigured.
    if os.environ.get(variable.removesuffix('_API_KEY').removesuffix('_KEY') + '_URL'):
        return False
    root = ROOT / folder
    if name == 'zalo':
        return bool(shutil.which('node') and (root / 'index.js').is_file()
                    and all((root / 'node_modules' / mod / 'package.json').is_file()
                            for mod in ('fastify', 'zca-js')))
    if not (root / 'app.py').is_file():
        return False
    if name == 'live':
        return importlib.util.find_spec('TikTokLive') is not None
    return bool(os.environ.get('MESSENGER_PAGE_ID', '').isdigit()
                and os.environ.get('MESSENGER_PAGE_TOKEN', '').strip()
                and re.fullmatch(r'v\d+\.\d+', os.environ.get('META_GRAPH_VERSION', '')))


def _child_environment(name, port, key):
    # Do not inherit database, session, or other services' credentials.
    env = {k: os.environ[k] for k in ('PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP',
                                      'LANG', 'LD_LIBRARY_PATH', 'SSL_CERT_FILE') if k in os.environ}
    env.update(PORT=str(port), MKT_WORKER_HOST='127.0.0.1', PYTHONDONTWRITEBYTECODE='1')
    env[WORKERS[name][1]] = key
    if name == 'messenger':
        for k in ('MESSENGER_PAGE_ID', 'MESSENGER_PAGE_TOKEN', 'META_GRAPH_VERSION'):
            env[k] = os.environ[k]
    if name == 'live':
        env['GEMINI_API_KEY'] = os.environ.get('LIVE_GEMINI_API_KEY', '')
        env['GEMINI_MODEL_FAST'] = os.environ.get('GEMINI_MODEL_FAST', '')
    return env


def _stop(child):
    if child.poll() is None:
        child.terminate()
        try:
            child.wait(timeout=2)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait(timeout=2)


@atexit.register
def close():
    for name, lock in _locks.items():
        with lock:
            current = _running.pop(name, None)
            if current:
                _stop(current[0])


def prepare_live():
    # Importing the Live SDK on small instances can take longer than an HTTP request.
    # Only start the private HTTP listener. No channel is contacted here.
    global _warming
    if not available('live'):
        return
    with _warm_lock:
        current = _running.get('live')
        if _warming or (current and current[0].poll() is None):
            return
        _warming = True

    def warm():
        global _warming
        try:
            start('live')
        except Exception as exc:
            logging.warning('Live preparation failed (%s)', type(exc).__name__)
        finally:
            with _warm_lock:
                _warming = False

    threading.Thread(target=warm, name='prepare-live', daemon=True).start()


def start(name):
    if not available(name):
        return None
    with _locks[name]:
        current = _running.get(name)
        if current and current[0].poll() is None:
            return current[1]
        folder, _, header = WORKERS[name]
        command = [shutil.which('node'), 'index.js'] if name == 'zalo' else [sys.executable, 'app.py']
        key = secrets.token_urlsafe(32)
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            port = probe.getsockname()[1]
        child = subprocess.Popen(
            command, cwd=ROOT / folder, env=_child_environment(name, port, key),
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
        )
        config = (f'http://127.0.0.1:{port}', {header: key})
        deadline = time.monotonic() + (60 if name == 'live' else 20)
        while child.poll() is None and time.monotonic() < deadline:
            try:
                with socket.create_connection(('127.0.0.1', port), timeout=0.3):
                    _running[name] = (child, config)
                    return config
            except OSError:
                time.sleep(0.12)
        if child.poll() is None:
            _stop(child)
            raise TimeoutError('Worker startup timed out')
        logging.warning('Sales worker %s exited at startup (code %s)', name, child.returncode)
        raise RuntimeError('Worker did not start')
