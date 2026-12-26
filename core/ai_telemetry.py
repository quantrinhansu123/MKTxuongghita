"""Recent AI usage per process. No prompts, responses, keys or customer data."""
import threading
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List

_TELEMETRY_LOCK = threading.Lock()
_RECENT_LOGS: List[Dict[str, Any]] = []
_MAX_RECENT = 500

# USD per 1M tokens (indicative rates from the sales app, not billing data)
_MODEL_PRICING_PER_1M = {
    'gemini-3.1-flash-lite': (0.25, 1.50),
    'gemini-3.5-flash-lite': (0.30, 2.50),
    'gemini-2.5-flash-lite': (0.10, 0.40),
    'gemini-3.5-flash': (0.75, 3.75),
    'gemini-3-flash-preview': (0.75, 3.75),
    'gemini-2.5-flash': (0.30, 2.50),
    'gemini-3.1-pro-preview': (2.00, 12.00),
    'gemini-2.5-pro': (1.25, 10.00),
    'gemini-embedding-001': (0.15, 0.0),
    'gemini-embedding-2': (0.20, 0.0),
}
_IMAGE_MODEL_FLAT_USD = 0.034
_USD_TO_VND = 25500.0


def estimate_cost_usd(model: str, input_tokens: int, output_tokens: int, is_image: bool = False) -> float:
    if is_image:
        return _IMAGE_MODEL_FLAT_USD
    key = str(model or '').replace('models/', '').strip().lower()
    in_rate, out_rate = (0.0, 0.0)
    for prefix, rates in _MODEL_PRICING_PER_1M.items():
        if key.startswith(prefix):
            in_rate, out_rate = rates
            break
    return round((max(0, input_tokens) * in_rate + max(0, output_tokens) * out_rate) / 1_000_000.0, 6)


def record_ai_usage(
    *,
    provider: str,
    model: str,
    task: str,
    latency_ms: int,
    input_tokens: int = 0,
    output_tokens: int = 0,
    ok: bool = True,
    error: str = '',
    staff_id: str = '',
    is_image: bool = False,
) -> Dict[str, Any]:
    cost_usd = estimate_cost_usd(model, input_tokens, output_tokens, is_image=is_image) if provider == 'gemini' else 0.0
    entry = {
        'id': uuid.uuid4().hex[:16],
        'provider': str(provider or 'gemini')[:40],
        'model': str(model or '')[:80],
        'task': str(task or 'generate')[:60],
        'staff_id': str(staff_id or '')[:80],
        'latency_ms': max(0, int(latency_ms or 0)),
        'input_tokens': max(0, int(input_tokens or 0)),
        'output_tokens': max(0, int(output_tokens or 0)),
        'estimated_cost_usd': cost_usd,
        'estimated_cost_vnd': round(cost_usd * _USD_TO_VND, 2),
        'ok': bool(ok),
        'error': 'failed' if not ok else '',
        'created_at': datetime.now(timezone.utc).replace(tzinfo=None).isoformat(timespec='seconds') + 'Z',
    }
    with _TELEMETRY_LOCK:
        _RECENT_LOGS.append(entry)
        if len(_RECENT_LOGS) > _MAX_RECENT:
            del _RECENT_LOGS[: len(_RECENT_LOGS) - _MAX_RECENT]

    return entry


def get_usage_summary(limit: int = 50) -> Dict[str, Any]:
    with _TELEMETRY_LOCK:
        rows = list(_RECENT_LOGS)
    total_calls = len(rows)
    failed_calls = sum(1 for r in rows if not r['ok'])
    total_in = sum(r['input_tokens'] for r in rows)
    total_out = sum(r['output_tokens'] for r in rows)
    total_usd = round(sum(r['estimated_cost_usd'] for r in rows), 6)
    avg_latency = round(sum(r['latency_ms'] for r in rows) / total_calls) if total_calls else 0
    by_model: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        m = r['model'] or 'unknown'
        bucket = by_model.setdefault(m, {'calls': 0, 'input_tokens': 0, 'output_tokens': 0, 'cost_usd': 0.0})
        bucket['calls'] += 1
        bucket['input_tokens'] += r['input_tokens']
        bucket['output_tokens'] += r['output_tokens']
        bucket['cost_usd'] = round(bucket['cost_usd'] + r['estimated_cost_usd'], 6)
    return {
        'ok': True,
        'total_calls': total_calls,
        'failed_calls': failed_calls,
        'total_input_tokens': total_in,
        'total_output_tokens': total_out,
        'estimated_cost_usd': total_usd,
        'estimated_cost_vnd': round(total_usd * _USD_TO_VND, 0),
        'avg_latency_ms': avg_latency,
        'by_model': by_model,
        'window_size': _MAX_RECENT,
        'recent': list(reversed(rows[-max(1, min(limit, 200)):])),
    }
