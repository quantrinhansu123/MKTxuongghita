import sqlite3
from contextlib import closing

from core import supabase_store as sb


def _local_connection(path):
    conn = sqlite3.connect(path, timeout=5)
    conn.execute('''create table if not exists facebook_group_membership (
        scope text not null,
        group_id text not null,
        is_member integer not null,
        primary key (scope, group_id)
    )''')
    return conn


def load_membership(path, scope):
    if sb.SUPABASE_KEY_SOURCE == 'service_role':
        membership = {}
        offset = 0
        while True:
            rows = sb._request('GET', 'facebook_group_membership', params={
                'scope': f'eq.{scope}', 'select': 'group_id,is_member',
                'order': 'group_id.asc', 'limit': 200, 'offset': offset,
            }).json()
            if not rows:
                return membership
            membership.update((row['group_id'], row['is_member']) for row in rows)
            offset += len(rows)
    with closing(_local_connection(path)) as conn:
        rows = conn.execute('select group_id,is_member from facebook_group_membership where scope = ?', (scope,))
        return {gid: bool(member) for gid, member in rows}


def save_membership(path, scope, membership):
    rows = [(scope, gid, member) for gid, member in membership.items() if isinstance(member, bool)]
    if not rows:
        return
    if sb.SUPABASE_KEY_SOURCE == 'service_role':
        sb._request('POST', 'facebook_group_membership?on_conflict=scope,group_id',
                    json=[{'scope': key, 'group_id': gid, 'is_member': member} for key, gid, member in rows],
                    prefer='resolution=merge-duplicates,return=minimal')
        return
    with closing(_local_connection(path)) as conn, conn:
        conn.executemany('''insert into facebook_group_membership (scope, group_id, is_member) values (?, ?, ?)
            on conflict(scope, group_id) do update set is_member = excluded.is_member''', rows)
