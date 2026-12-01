-- Settings lists ignored senders, each with "Un-ignore" (api.set_sender_status(username, 'new')).

create type api.ignored_sender as (username text, ignored_at timestamptz);

-------------------------------------------------------------------------------
-- The senders the caller currently ignores, most recently ignored first.
--   WX002  not signed in
-------------------------------------------------------------------------------
create function api.ignored_senders()
returns setof api.ignored_sender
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
    select sender.username, status.since
    from private.usernames as sender
    join lateral private.sender_status(caller, sender.user_id) as status on true
    where sender.user_id in (
        select change.sender_id from private.sender_statuses as change
        where change.recipient_id = caller
      )
      and status.status = 'ignored'
    order by status.since desc;
end;
$$;

grant execute on function api.ignored_senders() to authenticated;
