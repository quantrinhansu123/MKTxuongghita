import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app as backend
from core import group_membership_store as store


class GroupMembershipStoreTests(unittest.TestCase):
    def test_confirmed_checks_persist_and_unknown_checks_do_not_overwrite(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(backend, 'GROUP_MEMBERSHIP_DB', Path(tmp) / 'groups.sqlite3'),
            patch.object(store.sb, 'SUPABASE_KEY_SOURCE', 'publishable'),
            patch.object(backend, '_setup_required', return_value=False),
            patch.object(backend, '_current_staff', return_value={'id': 'staff'}),
            patch.object(backend, '_current_staff_id', return_value='staff'),
            patch.object(backend, '_active_staff', return_value={'cookie': 'c_user=123456; xs=test'}),
            patch.object(backend, '_filter_group_ids_for_staff', side_effect=lambda ids: list(ids)),
            patch.object(backend, 'get_api'),
            patch.object(backend, '_membership_for_gid') as check,
        ):
            client = backend.app.test_client()
            check.return_value = ('g1', True)
            self.assertTrue(client.get('/api/group-membership?ids=g1').json['saved'])
            self.assertEqual(client.get('/api/group-membership/saved').json['membership'], {'g1': True})
            check.return_value = ('g1', None)
            client.get('/api/group-membership?ids=g1')
            self.assertEqual(client.get('/api/group-membership/saved').json['membership'], {'g1': True})
            with patch.object(backend, '_active_staff', return_value={'cookie': 'c_user=789000; xs=test'}):
                self.assertEqual(client.get('/api/group-membership/saved').json['membership'], {})
            with patch.object(backend, '_filter_group_ids_for_staff', return_value=[]):
                self.assertEqual(client.get('/api/group-membership/saved').json['membership'], {})
            check.return_value = ('g1', False)
            client.get('/api/group-membership?ids=g1')
            self.assertEqual(client.get('/api/group-membership/saved').json['membership'], {'g1': False})
