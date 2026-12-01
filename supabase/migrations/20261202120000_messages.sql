-- Messages: a clearsigned envelope around a message encrypted to recipient and sender.
-- send-message checks the signature and the encryption; this stores the result and applies
-- sender status. Rules: docs/statements.md "## Message", docs/contracts.md "## Sender status".

create type api.sender_status as enum ('new', 'accepted', 'ignored');

-- Each recipient's status for a sender is the newest row for the pair; no row means `new`.
-- A message from a sender counts as unread while it is newer than the latest status change.
create table private.sender_statuses (
  id uuid primary key default private.uuidv7(),
  recipient_id uuid not null references private.usernames (user_id),
  sender_id uuid not null references private.usernames (user_id),
  status api.sender_status not null,
  created_at timestamptz not null default now(),
  check (recipient_id <> sender_id)
);

create index sender_statuses_pair on private.sender_statuses (recipient_id, sender_id, created_at desc);

alter table private.sender_statuses enable row level security;
select private.make_immutable('private.sender_statuses');

-- `id` is the statement's Id, chosen by the sender. Ids are unique across senders: a random UUID
-- only collides with one the sender saw, so another sender's id is refused, not shared.
create table private.messages (
  id uuid primary key,
  sender_id uuid not null references private.usernames (user_id),
  recipient_id uuid not null references private.usernames (user_id),
  -- The current keys when it was sent: the outer signature's and the recipient's.
  sender_fingerprint text not null references private.keys (fingerprint),
  recipient_fingerprint text not null references private.keys (fingerprint),
  sent_at timestamptz not null,
  -- The whole clearsigned envelope (checked by send-message).
  signed text not null check (octet_length(signed) <= 12288),
  created_at timestamptz not null default now()
);

create index messages_recipient on private.messages (recipient_id, sender_id, created_at desc);
create index messages_sender on private.messages (sender_id, created_at desc);

alter table private.messages enable row level security;
select private.make_immutable('private.messages');

-- A new-message email went out. Written after the email is sent.
create table private.message_notifications (
  message_id uuid primary key references private.messages (id),
  created_at timestamptz not null default now()
);

alter table private.message_notifications enable row level security;
select private.make_immutable('private.message_notifications');

-- The recipient's status for a sender at `at` (default: now), and when it was set.
create function private.sender_status(
  recipient uuid,
  sender uuid,
  at timestamptz default 'infinity',
  out status api.sender_status,
  out since timestamptz
)
language sql
stable
set search_path = ''
as $$
  select coalesce(latest.status, 'new'), latest.created_at
  from (select) as nothing
  left join lateral (
    select change.status, change.created_at
    from private.sender_statuses as change
    where change.recipient_id = recipient and change.sender_id = sender and change.created_at <= at
    order by change.created_at desc, change.id desc
    limit 1
  ) as latest on true;
$$;

-- Stored while the sender was ignored: never shown to the recipient, even after a later change.
create function private.is_hidden(message private.messages)
returns boolean
language sql
stable
set search_path = ''
as $$
  select (private.sender_status(message.recipient_id, message.sender_id, message.created_at)).status
    = 'ignored';
$$;

-------------------------------------------------------------------------------
-- Store a message send-message has checked. `username`, `recipient`, `id`, `sent` and the two
-- fingerprints come from the signed envelope. Returns whether to email the recipient, and where.
-- Resending the same envelope stores nothing and answers again (email until one went out).
--   WX003  From is not the sender's username; To has no published key; Sent is not within
--          10 minutes of now
--   WX004  a key changed meanwhile; the Id was used for another message; one knock
-------------------------------------------------------------------------------
create function service.store_message(
  sender_id uuid,
  username text,
  recipient text,
  id uuid,
  sent timestamptz,
  sender_fingerprint text,
  recipient_fingerprint text,
  signed text
)
returns table (notify boolean, email text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  receiver uuid;
  existing private.messages;
  current api.sender_status;
  since timestamptz;
begin
  if not exists (
    select from private.usernames as name
    where name.user_id = store_message.sender_id and name.username = store_message.username
  ) then
    raise exception 'bad_request: From is not your username' using errcode = 'WX003';
  end if;

  select name.user_id into receiver
  from private.usernames as name
  where name.username = store_message.recipient;
  if receiver is null or (private.current_key(receiver)).fingerprint is null then
    raise exception 'bad_request: % has no published key', recipient using errcode = 'WX003';
  end if;
  if receiver = store_message.sender_id then
    raise exception 'bad_request: you cannot message yourself' using errcode = 'WX003';
  end if;

  select * into existing from private.messages as message where message.id = store_message.id;
  if found then
    if existing.sender_id <> store_message.sender_id or existing.signed <> store_message.signed then
      raise exception 'conflict: this message Id was already used; get a new command'
        using errcode = 'WX004';
    end if;
    return query
      select not private.is_hidden(existing)
          and (private.sender_status(receiver, store_message.sender_id)).status <> 'ignored'
          and not exists (
            select from private.message_notifications as sent_email
            where sent_email.message_id = existing.id
          ),
        account.email::text
      from auth.users as account
      where account.id = receiver;
    return;
  end if;

  if abs(extract(epoch from now() - store_message.sent)) > 600 then
    raise exception 'bad_request: Sent must be within 10 minutes of now; get a new command'
      using errcode = 'WX003';
  end if;
  if (private.current_key(store_message.sender_id)).fingerprint
    is distinct from store_message.sender_fingerprint then
    raise exception 'conflict: the message is not signed by your current key; get a new command'
      using errcode = 'WX004';
  end if;
  if (private.current_key(receiver)).fingerprint
    is distinct from store_message.recipient_fingerprint then
    raise exception 'conflict: % changed key; get a new command', recipient
      using errcode = 'WX004';
  end if;

  select status.status, status.since into current, since
  from private.sender_status(receiver, store_message.sender_id) as status;

  if current = 'new' and exists (
    select from private.messages as earlier
    where earlier.recipient_id = receiver
      and earlier.sender_id = store_message.sender_id
      and (since is null or earlier.created_at > since)
  ) then
    raise exception 'conflict: % has not read your previous message yet', recipient
      using errcode = 'WX004';
  end if;

  if current = 'ignored' then
    -- The first 10 within 30 days of the ignore are kept (hidden, as everything stored since the
    -- ignore); later ones are dropped.
    if now() > since + interval '30 days' or (
      select count(*) from private.messages as earlier
      where earlier.recipient_id = receiver
        and earlier.sender_id = store_message.sender_id
        and earlier.created_at > since
    ) >= 10 then
      return query select false, null::text;
      return;
    end if;
  end if;

  insert into private.messages (
    id, sender_id, recipient_id, sender_fingerprint, recipient_fingerprint, sent_at, signed
  )
  values (
    store_message.id, store_message.sender_id, receiver, store_message.sender_fingerprint,
    store_message.recipient_fingerprint, store_message.sent, store_message.signed
  );

  return query
    select current <> 'ignored', account.email::text
    from auth.users as account
    where account.id = receiver;
end;
$$;

grant execute on function service.store_message(uuid, text, text, uuid, timestamptz, text, text, text)
  to service_role;

-------------------------------------------------------------------------------
-- Record that the new-message email went out. Idempotent.
-------------------------------------------------------------------------------
create function service.message_notified(id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.message_notifications (message_id)
  values (message_notified.id)
  on conflict do nothing;
$$;

grant execute on function service.message_notified(uuid) to service_role;

-------------------------------------------------------------------------------
-- The usernames and current keys of a sender and a recipient, for message-template and
-- send-message. No row if either user has no current
-- key, or they are the same user.
-------------------------------------------------------------------------------
create function service.correspondents(sender_id uuid, recipient text)
returns table (
  sender text,
  sender_fingerprint text,
  sender_public_key text,
  recipient text,
  recipient_fingerprint text,
  recipient_public_key text
)
language sql
stable
security definer
set search_path = ''
as $$
  select sender.username, sender_key.fingerprint, sender_key.public_key,
    receiver.username, receiver_key.fingerprint, receiver_key.public_key
  from private.usernames as sender
  join lateral private.current_key(sender.user_id) as sender_key on true
  join private.usernames as receiver on receiver.username = correspondents.recipient
  join lateral private.current_key(receiver.user_id) as receiver_key on true
  where sender.user_id = correspondents.sender_id
    and receiver.user_id <> sender.user_id
    and sender_key.fingerprint is not null
    and receiver_key.fingerprint is not null;
$$;

grant execute on function service.correspondents(uuid, text) to service_role;

-------------------------------------------------------------------------------
-- The caller's received messages, newest first, without content. Ignored senders' messages and
-- hidden ones are not listed.
--   WX002  not signed in
-------------------------------------------------------------------------------
create type api.inbox_message as (
  id uuid,
  sender text,
  sender_fingerprint text,
  sent_at timestamptz,
  status api.sender_status
);

create function api.inbox()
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
    select message.id, sender.username, message.sender_fingerprint, message.sent_at, status.status
    from private.messages as message
    join private.usernames as sender on sender.user_id = message.sender_id
    join lateral private.sender_status(caller, message.sender_id) as status on true
    where message.recipient_id = caller and not private.is_hidden(message) and status.status <> 'ignored'
    order by message.created_at desc, message.id desc;
end;
$$;

grant execute on function api.inbox() to authenticated;

-------------------------------------------------------------------------------
-- The caller's sent messages, newest first, without content (hidden ones too: the sender is
-- never told).
--   WX002  not signed in
-------------------------------------------------------------------------------
create type api.outbox_message as (
  id uuid,
  recipient text,
  recipient_fingerprint text,
  sent_at timestamptz
);

create function api.outbox()
returns setof api.outbox_message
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
    select message.id, recipient.username, message.recipient_fingerprint, message.sent_at
    from private.messages as message
    join private.usernames as recipient on recipient.user_id = message.recipient_id
    where message.sender_id = caller
    order by message.created_at desc, message.id desc;
end;
$$;

grant execute on function api.outbox() to authenticated;

-------------------------------------------------------------------------------
-- One message with its content, for its sender, or for its recipient once the sender is
-- accepted.
--   WX002  not signed in
--   WX003  no such message for the caller, or its sender is not accepted
-------------------------------------------------------------------------------
create type api.message as (
  id uuid,
  sender text,
  sender_fingerprint text,
  recipient text,
  recipient_fingerprint text,
  sent_at timestamptz,
  signed text
);

create function api.message(id uuid)
returns api.message
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  result api.message;
begin
  if caller is null then
    raise exception 'unauthorized: sign in first' using errcode = 'WX002';
  end if;
  select stored.id, sender.username, stored.sender_fingerprint, recipient.username,
    stored.recipient_fingerprint, stored.sent_at, stored.signed
  into result
  from private.messages as stored
  join private.usernames as sender on sender.user_id = stored.sender_id
  join private.usernames as recipient on recipient.user_id = stored.recipient_id
  where stored.id = message.id
    and (
      stored.sender_id = caller
      or (
        stored.recipient_id = caller
        and not private.is_hidden(stored)
        and (private.sender_status(caller, stored.sender_id)).status = 'accepted'
      )
    );
  if not found then
    raise exception 'bad_request: no such message, or its sender is not accepted'
      using errcode = 'WX003';
  end if;
  return result;
end;
$$;

grant execute on function api.message(uuid) to authenticated;

-------------------------------------------------------------------------------
-- Set the caller's status for a sender. "Show message" sets `accepted`, "Ignore" `ignored`.
-- Setting the current status again changes nothing.
--   WX002  not signed in
--   WX003  no such user, or the caller
-------------------------------------------------------------------------------
create function api.set_sender_status(username text, status api.sender_status)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  sender uuid;
begin
  if caller is null then
    raise exception 'unauthorized: sign in first' using errcode = 'WX002';
  end if;
  select name.user_id into sender
  from private.usernames as name
  where name.username = set_sender_status.username;
  if sender is null or sender = caller then
    raise exception 'bad_request: no such sender' using errcode = 'WX003';
  end if;
  if (private.sender_status(caller, sender)).status = set_sender_status.status then
    return;
  end if;
  insert into private.sender_statuses (recipient_id, sender_id, status)
  values (caller, sender, set_sender_status.status);
end;
$$;

grant execute on function api.set_sender_status(text, api.sender_status) to authenticated;
