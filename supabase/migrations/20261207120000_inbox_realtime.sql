-- Live inbox: when a user's inbox changes, the database broadcasts an empty `changed` event on
-- their private Realtime channel `inbox:<user id>`. The client then reloads the unread count
-- (and the inbox, if open). No data goes over the socket and no table is exposed: Realtime
-- only checks the policy below. Rules: docs/contracts.md "## Sender status".

create function private.inbox_changed(recipient uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  select realtime.send('{}'::jsonb, 'changed', 'inbox:' || recipient::text, true);
$$;

-- A message arrived; messages from ignored senders (stored hidden) don't ping.
create function private.on_message_stored()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_hidden(new) then
    perform private.inbox_changed(new.recipient_id);
  end if;
  return null;
end;
$$;

create trigger inbox_changed after insert on private.messages
  for each row execute function private.on_message_stored();

-- Read or status changes in one tab update the count in the others.
create function private.on_message_read()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.inbox_changed(
    (select message.recipient_id from private.messages as message where message.id = new.message_id)
  );
  return null;
end;
$$;

create trigger inbox_changed after insert on private.message_reads
  for each row execute function private.on_message_read();

create function private.on_sender_status_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.inbox_changed(new.recipient_id);
  return null;
end;
$$;

create trigger inbox_changed after insert on private.sender_statuses
  for each row execute function private.on_sender_status_changed();

-- Signed-in users may listen to their own inbox channel only.
create policy "own inbox channel" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and (select realtime.topic()) = 'inbox:' || (select auth.uid())::text
  );
