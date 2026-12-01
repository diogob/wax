-- GitHub proofs: a statement signed by the user's current key, posted as a public gist by the
-- GitHub account it names. verify-proof fetches the gist and checks it; this stores the result.
-- Rules: docs/statements.md "## GitHub proof", docs/contracts.md "## GitHub proofs".

-- Every verification adds a row; a user's proof for a GitHub account is the newest row for it
-- (logins are case-insensitive), unless that row was removed. A proof made with a key that is
-- no longer current is stale.
create table private.github_proofs (
  id uuid primary key default private.uuidv7(),
  user_id uuid not null references private.usernames (user_id),
  github text not null check (github ~ '^[A-Za-z0-9](?:-?[A-Za-z0-9]){0,38}$'),
  fingerprint text not null references private.keys (fingerprint),
  gist_id text not null check (gist_id ~ '^[0-9a-f]{1,64}$'),
  -- The clearsigned statement as found in the gist (verified by verify-proof).
  signed text not null check (octet_length(signed) <= 8192),
  created_at timestamptz not null default now()
);

create index github_proofs_user_id on private.github_proofs (user_id, lower(github), created_at desc);

alter table private.github_proofs enable row level security;
select private.make_immutable('private.github_proofs');

create table private.github_proof_removals (
  proof_id uuid primary key references private.github_proofs (id),
  created_at timestamptz not null default now()
);

alter table private.github_proof_removals enable row level security;
select private.make_immutable('private.github_proof_removals');

-------------------------------------------------------------------------------
-- The user's username and current key: what statements they sign carry and are checked
-- against. No row if they have no username, or no current key.
-------------------------------------------------------------------------------
create function service.signer(user_id uuid)
returns table (username text, fingerprint text, public_key text)
language sql
stable
security definer
set search_path = ''
as $$
  select owner.username, key.fingerprint, key.public_key
  from private.usernames as owner
  join lateral private.current_key(owner.user_id) as key on true
  where owner.user_id = signer.user_id and key.fingerprint is not null;
$$;

grant execute on function service.signer(uuid) to service_role;

-------------------------------------------------------------------------------
-- Store a proof verify-proof has checked. `username`, `github` and `fingerprint` come from the
-- signed statement. Returns the proof's id.
--   WX003  User is not this user's username
--   WX004  Fingerprint is not the user's current key (it changed meanwhile)
-------------------------------------------------------------------------------
create function service.add_github_proof(
  user_id uuid,
  username text,
  github text,
  fingerprint text,
  gist_id text,
  signed text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  stored uuid;
begin
  if not exists (
    select from private.usernames as name
    where name.user_id = add_github_proof.user_id and name.username = add_github_proof.username
  ) then
    raise exception 'bad_request: User is not your username' using errcode = 'WX003';
  end if;

  if (private.current_key(add_github_proof.user_id)).fingerprint
    is distinct from add_github_proof.fingerprint then
    raise exception 'conflict: the proof is not signed by your current key; make a new one'
      using errcode = 'WX004';
  end if;

  insert into private.github_proofs (user_id, github, fingerprint, gist_id, signed)
  values (user_id, github, fingerprint, gist_id, signed)
  returning id into stored;
  return stored;
end;
$$;

grant execute on function service.add_github_proof(uuid, text, text, text, text, text)
  to service_role;

-------------------------------------------------------------------------------
-- Remove one of the caller's proofs. Idempotent.
--   WX002  not signed in
--   WX003  not one of the caller's proofs
-------------------------------------------------------------------------------
create function api.remove_github_proof(id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'unauthorized: sign in first' using errcode = 'WX002';
  end if;
  if not exists (
    select from private.github_proofs as proof
    where proof.id = remove_github_proof.id and proof.user_id = caller
  ) then
    raise exception 'bad_request: this proof is not one of yours' using errcode = 'WX003';
  end if;

  insert into private.github_proof_removals (proof_id)
  values (remove_github_proof.id)
  on conflict do nothing;
end;
$$;

grant execute on function api.remove_github_proof(uuid) to authenticated;

-------------------------------------------------------------------------------
-- Profiles carry the user's proofs, newest first.
-------------------------------------------------------------------------------
create type api.profile_proof as (
  id uuid,
  github text,
  gist_id text,
  -- The key that signed it.
  fingerprint text,
  verified_at timestamptz,
  -- Signed by a key that is no longer current (replaced or revoked).
  stale boolean
);

alter type api.profile add attribute proofs api.profile_proof[];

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
        from (
          select distinct on (lower(latest.github)) latest.*
          from private.github_proofs as latest
          where latest.user_id = owner.user_id
          order by lower(latest.github), latest.created_at desc, latest.id desc
        ) as proof
        where not exists (
          select from private.github_proof_removals as removal where removal.proof_id = proof.id
        )
      ),
      '{}'
    )
  )::api.profile
  from private.usernames as owner
  where owner.username = profile.username;
$$;
