-- Search usernames by prefix. Rules: docs/contracts.md.

-- Prefix matches (`like 'abc%'`) can use this index whatever the database collation.
create index usernames_prefix on private.usernames (username text_pattern_ops);

create type api.search_result as (
  username text,
  -- The current key; null if the user has none, or it is revoked.
  fingerprint text,
  published_at timestamptz
);

-------------------------------------------------------------------------------
-- Users whose username starts with `query` (case-insensitive), by username, at most 20.
-- A query that can't start a username returns nothing rather than an error.
-------------------------------------------------------------------------------
create function api.search(query text)
returns setof api.search_result
language sql
stable
security definer
set search_path = ''
as $$
  select owner.username, key.fingerprint, key.created_at
  from private.usernames as owner
  left join lateral private.current_key(owner.user_id) as key on true
  where lower(query) ~ '^[a-z0-9][a-z0-9_-]{0,31}$'
    -- `_` is valid in usernames and a LIKE wildcard: escape it (`-` and digits are literal).
    and owner.username like replace(lower(query), '_', '\_') || '%'
  order by owner.username
  limit 20;
$$;

grant execute on function api.search(text) to anon, authenticated;
