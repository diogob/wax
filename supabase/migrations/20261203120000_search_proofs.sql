-- Search results show the GitHub accounts a user proved with their current key.

-- The proofs a profile shows: the latest per GitHub account (case-insensitive), unless removed.
create function private.shown_proofs(user_id uuid)
returns setof private.github_proofs
language sql
stable
set search_path = ''
as $$
  select proof.*
  from (
    select distinct on (lower(latest.github)) latest.*
    from private.github_proofs as latest
    where latest.user_id = shown_proofs.user_id
    order by lower(latest.github), latest.created_at desc, latest.id desc
  ) as proof
  where not exists (
    select from private.github_proof_removals as removal where removal.proof_id = proof.id
  );
$$;

create or replace function api.profile(username text)
returns api.profile
language sql
stable
security definer
set search_path = ''
as $$
  select row(
    owner.username,
    coalesce(
      (
        select array_agg(
          row(key.fingerprint, key.created_at, successor.fingerprint, revoked.created_at)::api.profile_key
          order by key.created_at desc
        )
        from private.keys as key
        left join private.keys as successor on successor.replaces = key.fingerprint
        left join private.key_revocations as revoked on revoked.fingerprint = key.fingerprint
        where key.user_id = owner.user_id
      ),
      '{}'
    ),
    coalesce(
      (
        select array_agg(
          row(
            proof.id,
            proof.github,
            proof.gist_id,
            proof.fingerprint,
            proof.created_at,
            proof.fingerprint is distinct from (private.current_key(owner.user_id)).fingerprint
          )::api.profile_proof
          order by proof.created_at desc, proof.id desc
        )
        from private.shown_proofs(owner.user_id) as proof
      ),
      '{}'
    )
  )::api.profile
  from private.usernames as owner
  where owner.username = profile.username;
$$;

-- GitHub accounts proved with the current key (stale proofs are left out), newest first.
alter type api.search_result add attribute github text[];

create or replace function api.search(query text)
returns setof api.search_result
language sql
stable
security definer
set search_path = ''
as $$
  select
    owner.username,
    key.fingerprint,
    key.created_at,
    coalesce(
      (
        select array_agg(proof.github order by proof.created_at desc, proof.id desc)
        from private.shown_proofs(owner.user_id) as proof
        where proof.fingerprint = key.fingerprint
      ),
      '{}'
    )
  from private.usernames as owner
  left join lateral private.current_key(owner.user_id) as key on true
  where lower(query) ~ '^[a-z0-9][a-z0-9_-]{0,31}$'
    -- `_` is valid in usernames and a LIKE wildcard: escape it (`-` and digits are literal).
    and owner.username like replace(lower(query), '_', '\_') || '%'
  order by owner.username
  limit 20;
$$;
