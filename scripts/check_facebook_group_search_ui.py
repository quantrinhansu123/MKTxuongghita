"""Local UI regression check. Requires a running app and LOCAL_TEST_PASSWORD.

Search/add responses are mocked; no groups are written to the real database.
Example: python scripts/check_facebook_group_search_ui.py --username admin
"""

import argparse
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', default='http://localhost:3000')
    parser.add_argument('--username', required=True)
    parser.add_argument('--screenshots', type=Path)
    args = parser.parse_args()
    password = os.environ.get('LOCAL_TEST_PASSWORD')
    if not password:
        raise SystemExit('Set LOCAL_TEST_PASSWORD before running this check.')
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='chrome', headless=True)
        context = browser.new_context(viewport={'width': 1440, 'height': 950}, reduced_motion='reduce')
        response = context.request.post(args.base + '/api/auth/login', data={'username': args.username, 'password': password})
        assert response.ok and response.json().get('ok'), 'Test login failed'
        snapshot = context.request.get(args.base + '/api/channels').json()['channels']
        known = next(c for c in snapshot if c.get('platform', '').lower() == 'facebook'
                     and c.get('channel_type', '').lower() in ('group', 'nhom', 'nhóm')
                     and str(c.get('target_id', '')).isdigit())
        new_id = '9999999999999'
        assert not any(str(c.get('target_id')) == new_id for c in snapshot)
        groups = [
            {'id': known['target_id'], 'name': known['channel_name'],
             'url': 'https://www.facebook.com/groups/' + known['target_id'] + '/', 'member_count': 15000, 'posts_per_day': 10},
            {'id': new_id, 'name': 'Himoto test search result',
             'url': 'https://www.facebook.com/groups/' + new_id + '/', 'member_count': 12000, 'posts_per_day': 8, 'privacy': 'PUBLIC'},
            {'id': '9999999999998', 'name': 'Unknown stats test group',
             'url': 'https://www.facebook.com/groups/9999999999998/', 'member_count': None, 'posts_per_day': None},
        ]
        page = context.new_page()
        page.route('**/api/channels/search-facebook-groups',
                   lambda route: route.fulfill(json={'ok': True, 'groups': groups, 'warning': ''}))
        writes = []

        def channels_route(route):
            if route.request.method != 'POST':
                route.continue_()
                return
            body = route.request.post_data_json
            writes.append(body)
            route.fulfill(json={'ok': True, 'channels': snapshot + [{'id': 'ui-test-only', **body}], 'warning': ''})

        page.route('**/api/channels', channels_route)
        page.goto(args.base + '/kenh')
        opener = page.get_by_role('button', name='Tìm group theo từ khóa')
        opener.click(timeout=60000)
        dialog = page.get_by_role('dialog')
        expect(dialog).to_be_visible()
        expect(page.locator('#facebook-group-keyword')).to_be_focused()
        expect(page.locator('#facebook-group-mode')).to_have_value('browser')
        expect(page.get_by_role('checkbox', name='Bỏ qua nhóm đã có')).to_be_checked()
        expect(page.get_by_role('checkbox', name='Giữ nhóm chưa rõ số liệu')).not_to_be_checked()
        page.locator('#facebook-group-keyword').fill('Hanoi')
        page.locator('#group-min-members').fill('10000')
        page.locator('#group-max-members').fill('20000')
        page.locator('#group-min-posts').fill('5')
        page.get_by_role('button', name='Tìm group', exact=True).click()
        expect(dialog.get_by_role('alert')).to_contain_text('Extension', timeout=6000)
        # Simulate the extension message contract without opening Facebook or
        # depending on any installed browser extension/session.
        page.evaluate('''(groups) => {
          window.addEventListener('message', (event) => {
            const d = event.data;
            if (event.source !== window || d?.source !== 'streal-web-page') return;
            if (d.type === 'STREAL_TIKTOK_BRIDGE_PING') {
              window.postMessage({ source: 'streal-tiktok-extension', type: 'STREAL_TIKTOK_BRIDGE_READY',
                requestId: d.requestId, capabilities: ['facebook_group_search', 'facebook_group_search_scroll', 'facebook_group_search_filters', 'facebook_group_search_foreground'] }, location.origin);
            }
            if (d.type === 'STREAL_FACEBOOK_GROUP_SEARCH_REQUEST') {
              window.__testGroupSearchPayload = d.payload;
              window.postMessage({ source: 'streal-tiktok-extension', type: 'STREAL_FACEBOOK_GROUP_SEARCH_RESPONSE',
                requestId: d.requestId, ok: true, groups }, location.origin);
            }
          });
        }''', groups)
        page.get_by_role('button', name='Tìm group', exact=True).click()
        expect(page.get_by_role('checkbox', name='Chọn nhóm Himoto test search result')).to_be_visible()
        expect(page.get_by_role('checkbox', name='Chọn nhóm ' + known['channel_name'], exact=True)).to_have_count(0)
        expect(page.get_by_role('checkbox', name='Chọn nhóm Unknown stats test group')).to_have_count(0)
        sent_filters = page.evaluate('window.__testGroupSearchPayload.filters')
        assert known['target_id'] in sent_filters['exclude_ids']
        assert sent_filters['min_members'] == 10000 and sent_filters['min_posts_per_day'] == 5
        page.get_by_role('checkbox', name='Giữ nhóm chưa rõ số liệu').check()
        expect(page.get_by_role('checkbox', name='Chọn nhóm Unknown stats test group')).to_be_visible()
        page.get_by_role('checkbox', name='Giữ nhóm chưa rõ số liệu').uncheck()
        page.locator('#group-min-members').fill('13000')
        expect(page.get_by_role('checkbox', name='Chọn nhóm Himoto test search result')).to_have_count(0)
        page.locator('#group-min-members').fill('10000')
        page.locator('#group-max-members').fill('11000')
        expect(page.get_by_role('checkbox', name='Chọn nhóm Himoto test search result')).to_have_count(0)
        page.locator('#group-max-members').fill('20000')
        page.locator('#group-min-posts').fill('9')
        expect(page.get_by_role('checkbox', name='Chọn nhóm Himoto test search result')).to_have_count(0)
        page.locator('#group-min-posts').fill('5')
        page.locator('#facebook-group-mode').select_option('cookie')
        page.get_by_role('button', name='Tìm group', exact=True).click()
        expect(page.get_by_role('checkbox', name='Chọn nhóm Himoto test search result')).to_be_visible()
        page.get_by_role('checkbox', name='Bỏ qua nhóm đã có').uncheck()
        expect(page.get_by_role('checkbox', name='Chọn nhóm ' + known['channel_name'], exact=True)).to_be_disabled()
        page.get_by_role('checkbox', name='Bỏ qua nhóm đã có').check()
        page.get_by_role('checkbox', name='Chọn tất cả nhóm mới').check()
        if args.screenshots:
            page.screenshot(path=str(args.screenshots / 'desktop.png'))
        page.set_viewport_size({'width': 375, 'height': 812})
        assert page.locator('dialog').evaluate('(e) => e.scrollWidth <= e.clientWidth + 1')
        if args.screenshots:
            page.screenshot(path=str(args.screenshots / 'mobile.png'))
        page.get_by_role('button', name='Thêm 1 nhóm đã chọn', exact=True).click()
        expect(dialog.get_by_role('status').filter(has_text='Đã thêm 1 group vào Quản lý kênh.')).to_be_visible(timeout=10000)
        assert len(writes) == 1 and writes[0]['target_id'] == new_id
        page.keyboard.press('Escape')
        expect(dialog).not_to_be_visible()
        expect(opener).to_be_focused()
        actual = context.request.get(args.base + '/api/channels').json()['channels']
        assert not any(str(c.get('target_id')) == new_id for c in actual)
        print('PASS: focus, Chrome/cookie search, hidden existing groups, member min/max, daily posts, unknown-stat policy, filter payload, selection/save, mobile layout, Escape/focus restoration.')
        print('Test writes were mocked; real channel data unchanged.')
        browser.close()


if __name__ == '__main__':
    main()
