create table if not exists public.facebook_group_membership (
    scope text not null,
    group_id text not null,
    is_member boolean not null,
    primary key (scope, group_id)
);

alter table public.facebook_group_membership enable row level security;
revoke all on table public.facebook_group_membership from public, anon, authenticated;
grant select, insert, update on table public.facebook_group_membership to service_role;
