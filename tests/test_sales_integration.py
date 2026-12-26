"""Synthetic, offline tests. Never call a social account, a live LLM, or the production database."""
import importlib.util
import json
import os
import secrets
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from cryptography.fernet import InvalidToken

import app
from core import sales_api, consultation as sales, ai_telemetry, embedded_sales
from core.ai_classifier import AIClassifier


def worker(name):
    path = Path(__file__).resolve().parents[1] / 'services' / name / 'app.py'
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class Integration(unittest.TestCase):
    def setUp(self):
        self.client = app.app.test_client()
        self.user = {'id': 'one', 'name': 'Sales', 'role': 'staff'}
        self.thread = {'conversation_key': 'a', 'conversation_id': 'dom-alias', 'captured_by_staff_id': 'one'}
        self.messages = [{'conversation_key': 'a', 'direction': 'incoming', 'text': 'Acoustic'}]
        self.use(patch.object(app, '_current_staff', side_effect=lambda: self.user))
        self.use(patch.object(app, '_load_zalo_sync_targets', return_value=([], '')))
        self.use(patch.object(app, '_load_zalo_threads', return_value=([self.thread], self.messages, '')))
        self.use(patch.object(app, '_load_messenger_threads', return_value=([self.thread], self.messages, '')))
        self.use(patch.object(app, 'USE_SUPABASE', False))
        self.use(patch.object(sales.sb, 'is_enabled', return_value=False))
        self.use(patch.object(sales, 'store', sales.SalesStore()))
        self.use(patch.object(app, '_save_leads'))
        self.use(patch.object(app, '_leads', {}))
        self.use(patch.object(app, '_deleted_lead_keys', set()))
        self.use(patch.dict(os.environ, {'SALES_RECIPIENTS': '{}', 'ZALO_BRIDGE_URL': '', 'MESSENGER_BRIDGE_URL': ''}))
        self.transport = self.use(patch('requests.sessions.Session.request', side_effect=AssertionError('unexpected network')))

    def use(self, p):
        self.addCleanup(p.stop)
        return p.start()

    def tearDown(self):
        self.transport.assert_not_called()

    def test_guards(self):
        self.assertEqual(self.client.get('/api/ai/usage').status_code, 403)
        self.assertEqual(self.client.post('/api/zalo/qr').status_code, 403)
        self.assertEqual(self.client.post('/api/knowledge/sync', json={}).status_code, 403)
        self.assertEqual(self.client.get('/api/tiktok/live/leads').status_code, 403)
        self.user = {}
        for url in ('/api/ai/usage','/api/knowledge','/api/keywords','/api/customer-memory/a','/api/sales/status'):
            self.assertEqual(self.client.get(url).status_code, 401)

    def test_exact_thread_and_channel(self):
        post = {'customer_key':'a', 'fact':'Cần đàn nhỏ', 'channel':'zalo'}
        for _ in range(2):
            self.assertEqual(len(self.client.post('/api/customer-memory', json=post).json['memories']), 1)
        self.assertEqual(self.client.get('/api/customer-memory/a?channel=messenger').json['memories'], [])
        self.assertEqual(self.client.get('/api/customer-memory/b').status_code, 404)
        self.user['id'] = 'two'
        self.assertEqual(self.client.get('/api/customer-memory/a').status_code, 403)
        self.assertFalse(app._messenger_staff_matches(dict(self.thread, captured_by_staff_name='Sales'), self.user))
        self.user['id'] = 'one'
        row = self.client.get('/api/customer-memory/a').json['memories'][0]
        self.assertEqual(self.client.delete('/api/customer-memory/a?id='+row['id']).json['memories'], [])

    def test_unapproved_group(self):
        app._load_zalo_sync_targets.return_value = ([{'target_key': 'a', 'approval_status':'pending', 'is_group':True}], '')
        self.assertEqual(self.client.get('/api/customer-memory/a').status_code, 403)

    def test_zalo_permissions_unavailable(self):
        app._load_zalo_sync_targets.return_value = ([{'target_key': 'a', 'approval_status':'approved', 'is_group':True}], 'offline')
        self.assertEqual(self.client.get('/api/customer-memory/a').status_code, 503)

    def test_admin_manual_notes_on_saved_inbox_only(self):
        denied = json.dumps({'code':'42501'})
        app._load_zalo_sync_targets.return_value = ([], denied)
        app._load_zalo_threads.return_value = ([self.thread], self.messages, denied)
        with patch.object(app, '_zalo_threads', {'conversations':[self.thread]}):
            self.assertEqual(self.client.get('/api/customer-memory/a').status_code, 503)
            self.user['role'] = 'admin'
            result = self.client.get('/api/customer-memory/a')
            self.assertEqual(result.status_code, 200)
            self.assertTrue(result.json['manual_only'])
            self.assertFalse(result.json['linked'])
            data = {'customer_key':'a', 'fact':'Test note'}
            self.assertEqual(self.client.post('/api/customer-memory', json=data).status_code, 200)
            self.assertEqual(self.client.get('/api/customer-memory/a').json['memories'][0]['fact'], data['fact'])
            self.assertEqual(self.client.post('/api/customer-memory/extract', json=data).status_code, 503)
            with patch.object(sales_api, 'dispatch') as send, patch.object(app, '_get_classifier') as ai:
                message = {'conversation_key':'a', 'message':'Test', 'confirmed':True}
                self.assertEqual(self.client.post('/api/zalo/send', json=message).status_code, 503)
                self.assertEqual(self.client.post('/api/zalo/ai-suggestions', json=message).status_code, 422)
                ai.assert_not_called()
                send.assert_not_called()
            app._load_zalo_sync_targets.return_value = ([{'target_key':'a','approval_status':'blocked','is_group':True}], denied)
            self.assertEqual(self.client.get('/api/customer-memory/a').status_code, 403)
            app._load_zalo_sync_targets.return_value = ([], 'timeout')
            self.assertEqual(self.client.get('/api/customer-memory/a').status_code, 503)
        with patch.object(app, '_zalo_threads', {'conversations':[]}):
            app._load_zalo_sync_targets.return_value = ([], denied)
            self.assertEqual(self.client.get('/api/customer-memory/a').status_code, 503)

    def test_messenger_backup_is_manual_only(self):
        self.user['role'] = 'admin'
        app._load_messenger_threads.return_value = ([self.thread], self.messages, '42501')
        with patch.object(app, '_messenger_threads', {'conversations':[self.thread]}):
            self.assertTrue(self.client.get('/api/customer-memory/a?channel=messenger').json['manual_only'])
            data = {'customer_key':'a', 'channel':'messenger'}
            self.assertEqual(self.client.post('/api/customer-memory/extract',json=data).status_code,503)

    def test_malformed_recipient_map_does_not_hide_notes(self):
        for config in ('{', '[]', 'null'):
            with patch.dict(os.environ, SALES_RECIPIENTS=config):
                response = self.client.get('/api/customer-memory/a')
                self.assertEqual(response.status_code, 200)
                self.assertFalse(response.json['linked'])

    def test_knowledge_utf8_replace_and_delete(self):
        self.user['role'] = 'admin'
        for text in ('Giao đàn guitar trong ngày', 'Bảo hành đàn guitar'):
            response = self.client.post('/api/knowledge/sync', json={'title':'Xưởng', 'content':text})
            self.assertEqual(response.json['indexed'], 1)
        matches = self.client.get('/api/knowledge/search?q=bao+hanh').json['results']
        self.assertEqual(matches[0]['content'], 'Bảo hành đàn guitar')
        self.assertEqual(self.client.get('/api/knowledge/search?q=giao').json['results'], [])
        doc = self.client.get('/api/knowledge').json['documents'][0]
        self.assertEqual(doc['chunks'],1)
        self.assertEqual(self.client.delete('/api/knowledge/'+doc['document_id']).status_code,200)
        self.assertEqual(self.client.get('/api/knowledge').json['documents'], [])

    def test_vector_and_context(self):
        with patch.object(sales, 'embed', return_value=[0.1, 0.3]):
            sales.index_document('Guitar', 'Bảo hành một năm', 'fake')
            self.assertTrue(sales.search('guitar warranty', 'fake'))
        sales.remember('memory:zalo:a', ['Đàn nhỏ'])
        context = sales_api.with_context({}, 'zalo', 'a', 'guitar')['consultation_context']
        self.assertIn('Đàn nhỏ', context)
        self.assertIn('Bảo hành', context)
        self.assertNotIn('Đàn nhỏ',sales_api.with_context({}, 'zalo', 'b', 'guitar')['consultation_context'])

    def test_encrypted_storage_bound_to_scope(self):
        rows = {}
        with patch.object(sales.sb,'is_enabled',return_value=True), patch.object(sales.sb,'kv_set',side_effect=rows.__setitem__), \
             patch.object(sales.sb,'kv_get',side_effect=rows.get), patch.dict(os.environ, SALES_STORAGE_SECRET=secrets.token_urlsafe()):
            sales.remember('first', ['private fact'])
            self.assertNotIn('private fact', json.dumps(rows))
            self.assertEqual(sales.store.read('first')[0]['fact'], 'private fact')
            with patch.object(sales.sb,'kv_get',return_value=next(iter(rows.values()))):
                with self.assertRaises(InvalidToken):
                    sales.store.read('other')

    def test_ai_only_drafts_from_trusted_incoming_history(self):
        ai = Mock(api_key=True)
        ai._call_api.return_value = '{"facts":["Acoustic"]}'
        with patch.object(app, '_get_classifier', return_value=ai):
            response = self.client.post('/api/customer-memory/extract',json={'customer_key':'a','messages':['forged']})
            self.assertEqual(response.json['facts'], ['Acoustic'])
            self.assertNotIn('forged', ai._call_api.call_args.args[0])
            self.assertEqual(self.client.get('/api/customer-memory/a').json['memories'], [])

    def test_confirmed_recipient_and_duplicate_guard(self):
        data = {'message':secrets.token_hex(5), 'conversation_key':'a','thread_id':'spoofed'}
        self.assertEqual(self.client.post('/api/zalo/send',json=data).status_code,400)
        data['confirmed'] = True
        self.assertEqual(self.client.post('/api/zalo/send',json=data).status_code,503)
        with patch.dict(os.environ, ZALO_BRIDGE_URL='https://bridge.invalid', ZALO_BRIDGE_API_KEY=secrets.token_hex()), \
             patch.object(sales_api,'dispatch',return_value={'ok':True}) as call:
            self.assertEqual(self.client.post('/api/zalo/send',json=data).status_code,409)
            os.environ['SALES_RECIPIENTS'] = json.dumps({'zalo:one:a':'55555'})
            self.assertEqual(self.client.post('/api/zalo/send',json=data).status_code,200)
            self.assertEqual(call.call_args.args[2]['thread_id'],'55555')
            self.assertEqual(self.client.post('/api/zalo/send',json=data).status_code,409)
            call.assert_called_once()

    def test_embedded_workers_are_project_scoped(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertFalse(embedded_sales.enabled())
            os.environ['RENDER_EXTERNAL_HOSTNAME'] = 'mktxuongghita-api.onrender.com'
            self.assertTrue(embedded_sales.enabled())
            self.assertFalse(embedded_sales.available('messenger'))
            os.environ.update(MESSENGER_PAGE_ID='9999', META_GRAPH_VERSION='v0.0',
                              MESSENGER_PAGE_TOKEN=secrets.token_urlsafe())
            self.assertTrue(embedded_sales.available('messenger'))
            os.environ['MESSENGER_BRIDGE_URL'] = 'https://bridge.invalid'
            self.assertFalse(embedded_sales.available('messenger'))
            os.environ['MKT_EMBEDDED_TOOLS'] = 'false'
            self.assertFalse(embedded_sales.enabled())

    def test_embedded_workers_isolate_secrets(self):
        with patch.dict(os.environ, APP_SECRET_KEY=secrets.token_hex(), GEMINI_API_KEY=secrets.token_hex(),
                        SUPABASE_SERVICE_ROLE_KEY=secrets.token_hex(), MESSENGER_PAGE_TOKEN=secrets.token_hex(),
                        LIVE_GEMINI_API_KEY=''):
            for name in ('zalo', 'live'):
                config = embedded_sales._child_environment(name, 9980, secrets.token_urlsafe())
                self.assertEqual(config['MKT_WORKER_HOST'], '127.0.0.1')
                self.assertFalse(config.get('GEMINI_API_KEY'))
                self.assertFalse(set(config) & {'APP_SECRET_KEY','MESSENGER_PAGE_TOKEN','SUPABASE_SERVICE_ROLE_KEY'})

    def test_gemini_server_does_not_override_staff_credentials(self):
        with patch.object(app,'_load_customer_ai_row',return_value=(None,'')), \
             patch.object(app,'_ai_config',app._default_ai_config()), \
             patch.dict(os.environ,GEMINI_API_KEY=secrets.token_urlsafe(),GEMINI_SERVER_MODEL=''):
            self.assertEqual(app._get_classifier().model,'gemini-3.1-flash-lite')
            app._ai_config['keys']['gemini'] = secrets.token_urlsafe()
            self.assertEqual(app._get_classifier().model,app.DEFAULT_MODEL)
            self.assertEqual(app._get_classifier().api_key,app._ai_config['keys']['gemini'])

    def test_only_admin_prepares_live_listener(self):
        with patch.object(embedded_sales, 'prepare_live') as prepare, patch.object(app, '_get_classifier'):
            self.assertEqual(self.client.get('/api/sales/status').status_code,200)
            prepare.assert_not_called()
            self.user['role'] = 'admin'
            self.assertEqual(self.client.get('/api/sales/status').status_code,200)
            prepare.assert_called_once()

    def test_worker_safety(self):
        live = worker('tiktok-live-hunter')
        with patch.object(live, 'WORKER_KEY', ''):
            self.assertEqual(live.app.test_client().get('/live/leads').status_code, 401)
        self.assertEqual(worker('messenger-bridge').app.test_client().post('/send',json={}).status_code,401)
        with patch.dict(os.environ, ZALO_BRIDGE_URL='http://untrusted.invalid', ZALO_BRIDGE_API_KEY=secrets.token_hex()):
            self.assertIsNone(sales_api.connection('zalo'))

    def test_live_import_deduplicates_replays(self):
        self.user['role'] = 'admin'
        with patch.object(sales_api, 'dispatch', return_value={'leads':[{'id':'id1','channel':'test', 'author':'A', 'comment':'Giá?'}]}):
            for count in [1,0]:
                response = self.client.post('/api/tiktok/live/import',json={'ids':['id1']})
                self.assertEqual(response.json['imported'],count)
        self.assertEqual(len(app._leads['tiktok_live_test']),1)

    def test_cannot_delete_foreign_lead(self):
        with patch.object(app,'_lead_for_workflow', return_value={'assigned_sale_staff_id':'two'}):
            self.assertFalse(app._can_delete_lead('a','b'))

    def test_usage_no_prompt(self):
        ai = AIClassifier('gemini','gemini-2.5-flash','fake')
        with patch.object(ai_telemetry, '_RECENT_LOGS', []), patch('requests.post') as send:
            send.return_value.json.return_value = {'candidates':[{'content':{'parts':[{'text':'secret reply'}]}}],
                                                    'usageMetadata':{'promptTokenCount':32,'candidatesTokenCount':16}}
            ai._call_api('private prompt')
            usage = ai_telemetry.get_usage_summary()
            self.assertEqual((usage['total_input_tokens'],usage['total_output_tokens']), (32,16))
            self.assertNotIn('private prompt',json.dumps(usage))
            self.assertNotIn('secret reply',json.dumps(usage))
