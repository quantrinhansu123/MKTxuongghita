import json
import unittest
from unittest.mock import Mock, patch

import requests

from core.facebook_group_search import (
    FacebookGroupSearchError,
    FacebookGroupSearcher,
    MAX_PAGE_BYTES,
    _fetch_search_page,
    group_search_url,
    parse_group_search_html,
)


COOKIE = "c_user=1234567890123; xs=test-cookie"
GROUP = {"__typename": "Group", "id": "1234567890123", "name": "Thuê xe Hà Nội",
         "url": "https://www.facebook.com/groups/1234567890123/?ref=search",
         "group_member_profiles": {"count": 12000}, "privacy": "PUBLIC"}


def document(nodes):
    return '<script type="application/json">' + json.dumps({"data": nodes}, ensure_ascii=True) + '</script>'


class GroupSearchParserTests(unittest.TestCase):
    def test_reads_nested_relay_group_nodes(self):
        html = document({"edges": [{"node": {"result": GROUP}}]})
        groups = parse_group_search_html(html)
        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0]["name"], "Thuê xe Hà Nội")
        self.assertEqual(groups[0]["url"], "https://www.facebook.com/groups/1234567890123/")
        self.assertEqual(groups[0]["member_count"], 12000)
        self.assertEqual(groups[0]["privacy"], "PUBLIC")

    def test_rejects_users_pages_post_links_and_external_links(self):
        nodes = [
            {**GROUP, "__typename": "User"},
            {**GROUP, "__typename": "Page"},
            {"name": "External", "url": "https://evil.example/groups/1234567890123/"},
        ]
        html = document(nodes) + '<a href="/groups/2345678901234/posts/123/">Post</a>'
        self.assertEqual(parse_group_search_html(html), [])

    def test_deduplicates_and_respects_limit(self):
        groups = parse_group_search_html(document([GROUP, GROUP, {**GROUP, "id": "2345678901234", "url": None}]), 1)
        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0]["id"], GROUP["id"])

    def test_accepts_html_group_links_but_not_join_buttons(self):
        html = '<a href="/groups/1234567890123/?ref=search"><span>Thuê xe &amp; du lịch</span></a>'
        html += '<a href="/groups/2345678901234/">Join</a><a href="https://evil.test/groups/3456789012345/">Bad</a>'
        groups = parse_group_search_html(html)
        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0]["name"], "Thuê xe & du lịch")

    def test_missing_metadata_is_not_invented(self):
        groups = parse_group_search_html(document({"__typename": "Group", "id": GROUP["id"], "name": "Group"}))
        self.assertIsNone(groups[0]["member_count"])
        self.assertEqual(groups[0]["privacy"], "")

    def test_ignores_broken_json_and_executable_scripts(self):
        self.assertEqual(parse_group_search_html('<script type="application/json">invalid</script><script>alert("x")</script>'), [])

    def test_login_page_has_explicit_error(self):
        with self.assertRaises(FacebookGroupSearchError) as raised:
            parse_group_search_html('<form action="/login/device-based/regular/login/"></form>')
        self.assertEqual(raised.exception.code, "facebook_login_required")


class GroupSearcherTests(unittest.TestCase):
    def setUp(self):
        self.fetch = Mock(return_value=document(GROUP))
        self.searcher = FacebookGroupSearcher(self.fetch)

    def test_uses_encoded_keyword_and_exact_staff_cookie(self):
        result = self.searcher.search("  thuê   xe & Hanoi  ", COOKIE)
        self.fetch.assert_called_once_with(group_search_url("thuê xe & Hanoi"), COOKIE)
        self.assertEqual(len(result["groups"]), 1)
        self.assertNotIn("test-cookie", json.dumps(result))

    def test_requires_cookie_without_using_any_global_fallback(self):
        for cookie in ("", "c_user=123", "xs=abc"):
            with self.subTest(cookie=cookie), self.assertRaises(FacebookGroupSearchError) as raised:
                self.searcher.search("Hanoi", cookie)
            self.assertEqual(raised.exception.code, "facebook_cookie_required")
        self.fetch.assert_not_called()

    def test_validates_keyword_and_limit(self):
        for keyword, limit in (("a", 20), ("a" * 121, 20), ([], 20), ("Hanoi", 0), ("Hanoi", 31), ("Hanoi", "20"), ("Hanoi", True)):
            with self.subTest(keyword=keyword, limit=limit), self.assertRaises(FacebookGroupSearchError) as raised:
                self.searcher.search(keyword, COOKIE, limit)
            self.assertEqual(raised.exception.status, 400)
        self.fetch.assert_not_called()

    def test_cached_results_are_isolated_and_cannot_be_mutated_by_callers(self):
        result = self.searcher.search("Hanoi", COOKIE)
        result["groups"][0]["name"] = "Changed"
        cached = self.searcher.search("hanoi", COOKIE)
        self.assertTrue(cached["cached"])
        self.assertEqual(cached["groups"][0]["name"], GROUP["name"])
        self.searcher.search("Hanoi", "c_user=other; xs=other-cookie")
        self.assertEqual(self.fetch.call_count, 2)

    def test_different_queries_share_a_per_cookie_cooldown(self):
        self.searcher.search("Hanoi", COOKIE)
        with self.assertRaises(FacebookGroupSearchError) as raised:
            self.searcher.search("Saigon", COOKIE)
        self.assertEqual(raised.exception.status, 429)
        self.assertGreater(raised.exception.retry_after, 0)
        self.fetch.assert_called_once()

    def test_empty_or_changed_page_has_warning_not_fabricated_results(self):
        self.fetch.return_value = '<html><body>No group data</body></html>'
        result = self.searcher.search("Hanoi", COOKIE)
        self.assertEqual(result["groups"], [])
        self.assertTrue(result["warning"])

    def test_timeout_and_network_error_do_not_expose_cookie(self):
        for error in (requests.Timeout("cookie=" + COOKIE), requests.ConnectionError("cookie=" + COOKIE)):
            with self.subTest(error=type(error).__name__):
                service = FacebookGroupSearcher(Mock(side_effect=error))
                with self.assertRaises(FacebookGroupSearchError) as raised:
                    service.search("Hanoi", COOKIE)
                self.assertNotIn("test-cookie", str(raised.exception))


class SearchFetchTests(unittest.TestCase):
    def response(self, status=200, headers=None, chunks=None):
        response = Mock(status_code=status, headers=headers or {})
        response.__enter__ = Mock(return_value=response)
        response.__exit__ = Mock(return_value=False)
        response.iter_content.return_value = chunks or [document(GROUP).encode()]
        return response

    def fake_session(self, responses):
        session = Mock()
        session.__enter__ = Mock(return_value=session)
        session.__exit__ = Mock(return_value=False)
        session.get.side_effect = responses
        return session

    def test_never_forwards_cookie_to_an_external_redirect(self):
        session = self.fake_session([self.response(302, {"Location": "https://evil.test/collect"})])
        with patch('core.facebook_group_search.requests.Session', return_value=session):
            with self.assertRaises(FacebookGroupSearchError):
                _fetch_search_page(group_search_url("Hanoi"), COOKIE)
        self.assertEqual(session.get.call_count, 1)
        self.assertFalse(session.get.call_args.kwargs["allow_redirects"])

    def test_checkpoint_redirect_stops_without_bypass(self):
        session = self.fake_session([self.response(302, {"Location": "/checkpoint/"})])
        with patch('core.facebook_group_search.requests.Session', return_value=session):
            with self.assertRaises(FacebookGroupSearchError) as raised:
                _fetch_search_page(group_search_url("Hanoi"), COOKIE)
        self.assertEqual(raised.exception.status, 403)
        self.assertEqual(session.get.call_count, 1)

    def test_null_checkpoint_metadata_does_not_block_normal_results(self):
        session = self.fake_session([self.response(chunks=[b'<script type="application/json">{"checkpoint_url":null}</script>'])])
        with patch('core.facebook_group_search.requests.Session', return_value=session):
            html = _fetch_search_page(group_search_url("Hanoi"), COOKIE)
        self.assertIn("checkpoint_url", html)

    def test_facebook_429_is_reported(self):
        session = self.fake_session([self.response(429)])
        with patch('core.facebook_group_search.requests.Session', return_value=session):
            with self.assertRaises(FacebookGroupSearchError) as raised:
                _fetch_search_page(group_search_url("Hanoi"), COOKIE)
        self.assertEqual(raised.exception.status, 429)
        self.assertEqual(raised.exception.retry_after, 60)

    def test_limits_response_size(self):
        session = self.fake_session([self.response(chunks=[b'x' * (MAX_PAGE_BYTES + 1)])])
        with patch('core.facebook_group_search.requests.Session', return_value=session):
            with self.assertRaises(FacebookGroupSearchError):
                _fetch_search_page(group_search_url("Hanoi"), COOKIE)


if __name__ == '__main__':
    unittest.main()
