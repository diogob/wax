-- Unread messages. A message is read once its recipient opens it (api.mark_read), or, for a
-- sender who isn't accepted, once the recipient changed that sender's status after it arrived
-- ("Show message" or "Ignore"; the one-knock rule uses the same meaning).

create table private.message_reads (
  message_id uuid primary key references private.messages (id),
  created_at timestamptz not null default now()
);

alter table private.message_reads enable row level security;
select private.make_immutable('private.message_reads');

create function private.is_read(message private.messages)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select from private.message_reads as seen where seen.message_id = message.id)
    or exists (
      select from private.sender_statuses as change
      where change.recipient_id = message.recipient_id
        and change.sender_id = message.sender_id
        and change.created_at > message.created_at
    );
$$;

-------------------------------------------------------------------------------
-- The recipient opened a message. Marking it again changes nothing.
--   WX002  not signed in
--   WX003  not a message the caller can open
-------------------------------------------------------------------------------
create function api.mark_read(id uuid)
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
    select from private.messages as stored
    where stored.id = mark_read.id
      and stored.recipient_id = caller
      and not private.is_hidden(stored)
      and (private.sender_status(caller, stored.sender_id)).status = 'accepted'
  ) then
    raise exception 'bad_request: no such message, or its sender is not accepted'
      using errcode = 'WX003';
  end if;
  insert into private.message_reads (message_id) values (mark_read.id)
  on conflict (message_id) do nothing;
end;
$$;

grant execute on function api.mark_read(uuid) to authenticated;

-------------------------------------------------------------------------------
-- Inbox rows say whether they are unread.
-------------------------------------------------------------------------------
alter type api.inbox_message add attribute unread boolean;

create or replace function api.inbox()
returns setof api.inbox_message
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'unauthorized: sign in first' using errcode = 'WX002';
  end if;
  return query
    select message.id, sender.username, message.sender_fingerprint, message.sent_at,
      status.status, not private.is_read(message)
    from private.messages as message
    join private.usernames as sender on sender.user_id = message.sender_id
    join lateral private.sender_status(caller, message.sender_id) as status on true
    where message.recipient_id = caller and not private.is_hidden(message) and status.status <> 'ignored'
    order by message.created_at desc, message.id desc;
end;
$$;

-------------------------------------------------------------------------------
-- How many inbox messages are unread (the nav shows it).
--   WX002  not signed in
-------------------------------------------------------------------------------
create function api.unread_count()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'unauthorized: sign in first' using errcode = 'WX002';
  end if;
  return (select count(*)::integer from api.inbox() as message where message.unread);
end;
$$;

grant execute on function api.unread_count() to authenticated;

-------------------------------------------------------------------------------
-- Account erasure also erases read records of the user's messages.
-------------------------------------------------------------------------------
create or replace function service.delete_account(user_id uuid, username text)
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
  delete from private.message_reads as seen
  using private.messages as message
  where seen.message_id = message.id
    and owner.user_id in (message.sender_id, message.recipient_id);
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

