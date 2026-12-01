-- Account deletion. Rules: docs/contracts.md "## Accounts". delete-account purges the Wax rows
-- here, then removes the key files and the auth user.

-- A deleted account. The username stays taken forever. `key_files` are the Storage objects
-- delete-account removes (its keys that weren't revoked; revoked ones keep warning importers):
-- the key rows are gone, so a retry reads them from here.
create table private.account_deletions (
  -- No foreign key: the auth user is deleted afterwards.
  user_id uuid primary key,
  username text not null unique,
  key_files text[] not null,
  created_at timestamptz not null default now()
);

alter table private.account_deletions enable row level security;
select private.make_immutable('private.account_deletions');

-------------------------------------------------------------------------------
-- Deletes the user's Wax rows: username, keys, revocations, proofs, messages they sent or
-- received, and sender statuses on both sides. Returns the key files to remove. Calling it
-- again for a deleted account returns the same files.
--   WX003  `username` is not the user's (the client asks them to type it)
-------------------------------------------------------------------------------
create function service.delete_account(user_id uuid, username text)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  deleted private.account_deletions;
  owner private.usernames;
  files text[];
begin
  select * into deleted from private.account_deletions as done
  where done.user_id = delete_account.user_id;
  if found then
    return deleted.key_files;
  end if;

  select * into owner from private.usernames as name
  where name.user_id = delete_account.user_id;
  if owner.username is distinct from delete_account.username then
    raise exception 'bad_request: type your username to confirm' using errcode = 'WX003';
  end if;

  select coalesce(array_agg(key.fingerprint || '.asc' order by key.created_at), '{}') into files
  from private.keys as key
  where key.user_id = owner.user_id
    and not exists (
      select from private.key_revocations as revoked where revoked.fingerprint = key.fingerprint
    );

  perform set_config('wax.purge', 'on', true);
  delete from private.message_notifications as notified
  using private.messages as message
  where notified.message_id = message.id
    and owner.user_id in (message.sender_id, message.recipient_id);
  delete from private.messages as message
  where owner.user_id in (message.sender_id, message.recipient_id);
  delete from private.sender_statuses as change
  where owner.user_id in (change.sender_id, change.recipient_id);
  delete from private.github_proof_removals as removal
  using private.github_proofs as proof
  where removal.proof_id = proof.id and proof.user_id = owner.user_id;
  delete from private.github_proofs as proof where proof.user_id = owner.user_id;
  delete from private.key_revocations as revoked
  using private.keys as key
  where revoked.fingerprint = key.fingerprint and key.user_id = owner.user_id;
  delete from private.keys as key where key.user_id = owner.user_id;
  delete from private.key_challenges as challenge where challenge.user_id = owner.user_id;
  delete from private.usernames as name where name.user_id = owner.user_id;
  perform set_config('wax.purge', 'off', true);

  insert into private.account_deletions (user_id, username, key_files)
  values (owner.user_id, owner.username, files);
  return files;
end;
$$;

grant execute on function service.delete_account(uuid, text) to service_role;

-------------------------------------------------------------------------------
-- A deleted account's username can't be claimed again.
-------------------------------------------------------------------------------
create or replace function api.claim_username(name text)
returns text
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

  if name is null or name !~ '^[a-z0-9][a-z0-9_-]{1,31}$' then
    raise exception 'bad_request: username must be 2-32 of a-z, 0-9, _ and -, starting with a letter or digit'
      using errcode = 'WX003';
  end if;

  if exists (select from private.usernames where user_id = caller) then
    raise exception 'conflict: you already have a username' using errcode = 'WX004';
  end if;

  if exists (select from private.account_deletions as deleted where deleted.username = name) then
    raise exception 'conflict: username is taken' using errcode = 'WX004';
  end if;

  insert into private.usernames (user_id, username) values (caller, name);
  return name;
exception
  when unique_violation then
    raise exception 'conflict: username is taken' using errcode = 'WX004';
end;
$$;
