import unittest
from datetime import datetime
from unittest.mock import Mock, patch

from flask import request

import app as backend
from core.group_api import FacebookGroupAPI


class FacebookFeedQueueTests(unittest.TestCase):
    def test_unavailable_membership_is_not_reported_as_nonmember(self):
        api = Mock()
        api._fetch_membership_via_cookie.return_value = None
        api._can_read_group_feed.return_value = False
        with patch.object(backend, 'get_api', return_value=api):
            api.check_membership.side_effect = lambda gid: FacebookGroupAPI.check_membership(api, gid)
            self.assertEqual(backend._membership_for_gid('g1'), ('g1', None))
            api._fetch_membership_via_cookie.return_value = False
            self.assertEqual(backend._membership_for_gid('g1'), ('g1', False))
            api._fetch_membership_via_cookie.return_value = True
            self.assertEqual(backend._membership_for_gid('g1'), ('g1', True))

    def test_fifo_progress_deduplication_and_private_results(self):
        worker_calls = []
        worker = Mock()
        worker.submit.side_effect = worker_calls.append
        owner = 'owner-1'
        client = backend.app.test_client()

        date_query = '&date_from=2026-11-19&date_to=2026-11-19'

        def collect(limit, groups, pages, progress, bounds):
            self.assertEqual(request.path, '/api/posts/queue')
            self.assertEqual((limit, groups, pages), (10, ['g1'], ['p1']))
            self.assertEqual(bounds, (
                int(datetime.fromisoformat('2026-11-18T17:00:00+00:00').timestamp()),
                int(datetime.fromisoformat('2026-11-19T17:00:00+00:00').timestamp()),
            ))
            progress(2)
            return {'ok': True, 'posts': [{'id': 'post-1'}]}

        with (
            patch.object(backend, '_setup_required', return_value=False),
            patch.object(backend, '_current_staff', return_value={'id': 'staff'}),
            patch.object(backend, '_current_staff_id', side_effect=lambda: owner),
            patch.object(backend, '_active_staff', return_value={}),
            patch.object(backend, '_filter_group_ids_for_staff', side_effect=lambda ids: ids),
            patch.object(backend, '_feed_jobs', {}),
            patch.object(backend, '_feed_job_pool', worker),
            patch.object(backend, '_collect_facebook_feed', side_effect=collect),
        ):
            first = client.post('/api/posts/queue?groups=g1&pages=p1' + date_query)
            self.assertEqual(first.status_code, 202)
            first_id = first.json['job_id']
            duplicate = client.post('/api/posts/queue?groups=g1,g1&pages=p1' + date_query)
            self.assertEqual(duplicate.json['job_id'], first_id)
            second = client.post('/api/posts/queue?groups=g1&pages=p1')
            second_id = second.json['job_id']
            self.assertNotEqual(first_id, second_id)
            self.assertEqual(len(worker_calls), 2)
            self.assertEqual(client.get(f'/api/posts/queue/{second_id}').json['position'], 2)

            worker_calls[0]()
            status = client.get(f'/api/posts/queue/{first_id}')
            self.assertEqual(status.headers['Cache-Control'], 'no-store')
            self.assertEqual(status.json['state'], 'done')
            self.assertEqual(status.json['completed'], 2)
            self.assertEqual(status.json['result']['posts'][0]['id'], 'post-1')
            self.assertEqual(client.get(f'/api/posts/queue/{second_id}').json['position'], 1)

            owner = 'owner-2'
            self.assertEqual(client.get(f'/api/posts/queue/{first_id}').status_code, 404)

    def test_date_filter_includes_full_local_day(self):
        with backend.app.test_request_context('/api/posts?date_from=2026-11-19&date_to=2026-11-19'):
            bounds = backend._facebook_feed_date_bounds()
        posts = [{'created_time': stamp} for stamp in (
            '2026-11-18T16:59:59Z', '2026-11-18T17:00:00Z',
            '2026-11-19T16:59:59Z', '2026-11-19T17:00:00Z', '',
        )]
        self.assertEqual(backend._filter_facebook_feed_dates(posts, bounds), posts[1:3])

    def test_invalid_range_is_rejected(self):
        for query in (
            'date_from=2026-11-20&date_to=2026-11-19',
            'date_from=2026-02-30&date_to=2026-11-19',
            'date_from=2026-11-19',
        ):
            with self.subTest(query=query), backend.app.test_request_context('/api/posts?' + query):
                with self.assertRaises(ValueError):
                    backend._facebook_feed_date_bounds()


if __name__ == '__main__':
    unittest.main()
