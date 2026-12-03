-- "Postieľky" (Martina, 2026-12-03): cots lent to flats. 5 cots; one lent cot is
-- one complete SET (cot, mattress - never optional, sheet, duvet, pillow, covers).
-- Every active user of the app sees the loans and moves them through the steps:
--   reported -> prepared (all items ticked) -> on_site (taken by a cleaner) -> returned
-- A loan holds its cots from the arrival day up to the day before check-out (the
-- check-out day is free again). A loan arriving on another loan's check-out day on
-- the same flat continues it: those cots stay, only their linen is swapped.
-- Every step is kept in crib_loan_events (who, when, what).
-- Purely additive: two new tables, their read policies, a helper and three RPCs.
-- Rules mirrored in src/core/cribs.ts. No bare dollar sign outside the function
-- bodies: the Supabase SQL editor splits the script on it.

create table if not exists public.crib_loans (
  id uuid primary key default gen_random_uuid(),
  listing_id text not null,
  listing_name text not null,
  arrival date not null,
  checkout date not null,
  sets int not null check (sets between 1 and 5),
  note text check (note is null or char_length(note) <= 500),
  status text not null default 'reported' check (status in ('reported', 'prepared', 'on_site', 'returned')),
  picked_by text check (picked_by is null or char_length(picked_by) <= 80),
  picked_on date,
  missing text check (missing is null or char_length(missing) <= 500),
  author uuid references public.profiles(id) on delete set null,
  author_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by uuid references public.profiles(id) on delete set null,
  removed_by_name text,
  -- idempotency key of the add action (retries after a lost response)
  client_action_id uuid unique,
  check (checkout > arrival)
);
create index if not exists crib_loans_dates on public.crib_loans (arrival, checkout) where removed_at is null;

create table if not exists public.crib_loan_events (
  id bigint generated always as identity primary key,
  loan_id uuid not null references public.crib_loans(id) on delete cascade,
  status text not null,
  actor uuid,
  actor_name text not null,
  at timestamptz not null default now(),
  data jsonb not null default '{}'
);
create index if not exists crib_loan_events_loan on public.crib_loan_events (loan_id, at);

alter table public.crib_loans enable row level security;
alter table public.crib_loan_events enable row level security;
drop policy if exists crib_loans_select on public.crib_loans;
create policy crib_loans_select on public.crib_loans for select to authenticated
  using (public.is_active_user() and removed_at is null);
drop policy if exists crib_loan_events_select on public.crib_loan_events;
create policy crib_loan_events_select on public.crib_loan_events for select to authenticated
  using (public.is_active_user());
revoke all on public.crib_loans from public, anon;
revoke all on public.crib_loan_events from public, anon;
revoke insert, update, delete, truncate, references, trigger on public.crib_loans from authenticated;
revoke insert, update, delete, truncate, references, trigger on public.crib_loan_events from authenticated;
grant select on public.crib_loans to authenticated;
grant select on public.crib_loan_events to authenticated;

-- cots in use on a day; on today also the ones past check-out that are not back yet
create or replace function public.crib_used_on(p_day date, p_except uuid) returns int
language sql stable security definer set search_path = '' as $fn$
  select coalesce(sum(l.sets) filter (where l.arrival <= p_day and p_day < l.checkout), 0)::int
       + coalesce(sum(
           l.sets - coalesce((select least(l.sets, n.sets) from public.crib_loans n
                              where n.removed_at is null and n.id <> l.id and n.listing_id = l.listing_id and n.arrival = l.checkout limit 1), 0)
         ) filter (where p_day = public.today_ba() and l.checkout < p_day and l.status in ('prepared', 'on_site')), 0)::int
  from public.crib_loans l
  where l.removed_at is null and l.status <> 'returned' and (p_except is null or l.id <> p_except)
$fn$;
revoke execute on function public.crib_used_on(date, uuid) from public, anon, authenticated;

-- report a loan (every active user); refused when a cot is missing on some night
create or replace function public.add_crib_loan(p_listing_id text, p_arrival date, p_checkout date, p_sets int, p_note text, p_action_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  me uuid := auth.uid();
  me_name text;
  lname text;
  existing public.crib_loans;
  row public.crib_loans;
  d date;
  clean_note text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
begin
  if not public.is_active_user() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_action_id is not null then
    select * into existing from public.crib_loans where client_action_id = p_action_id;
    if found then
      return jsonb_build_object('ok', true, 'replayed', true, 'id', existing.id);
    end if;
  end if;
  if p_arrival is null or p_checkout is null or p_checkout <= p_arrival or p_arrival < public.today_ba() - 30 or p_checkout > public.today_ba() + 400 then
    return jsonb_build_object('ok', false, 'status', 'bad_dates');
  end if;
  if p_sets is null or p_sets < 1 or p_sets > 5 then
    return jsonb_build_object('ok', false, 'status', 'bad_sets');
  end if;
  select name into lname from public.listings where guesty_id = p_listing_id and in_scope;
  if lname is null then
    return jsonb_build_object('ok', false, 'status', 'bad_listing');
  end if;
  -- one add at a time, so two people cannot both take the last cot
  perform pg_advisory_xact_lock(hashtext('crib_loans'));
  d := p_arrival;
  while d < p_checkout loop
    if public.crib_used_on(d, null) + p_sets > 5 then
      return jsonb_build_object('ok', false, 'status', 'no_crib', 'day', d);
    end if;
    d := d + 1;
  end loop;
  select display_name into me_name from public.profiles where id = me;
  insert into public.crib_loans (listing_id, listing_name, arrival, checkout, sets, note, author, author_name, client_action_id)
  values (p_listing_id, lname, p_arrival, p_checkout, p_sets, clean_note, me, coalesce(me_name, '—'), p_action_id)
  returning * into row;
  insert into public.crib_loan_events (loan_id, status, actor, actor_name, data)
  values (row.id, 'reported', me, coalesce(me_name, '—'), jsonb_build_object('sets', p_sets, 'arrival', p_arrival, 'checkout', p_checkout));
  return jsonb_build_object('ok', true, 'id', row.id);
end $fn$;

-- move a loan one step forward (or one step back, to undo a click); every active user
create or replace function public.set_crib_status(p_id uuid, p_status text, p_items text[], p_picked_by text, p_picked_on date, p_missing text) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  me uuid := auth.uid();
  me_name text;
  row public.crib_loans;
  steps text[] := array['reported', 'prepared', 'on_site', 'returned'];
  cur int;
  nxt int;
  carried int;
  need text[];
  who text := nullif(left(btrim(coalesce(p_picked_by, '')), 80), '');
  miss text := nullif(left(btrim(coalesce(p_missing, '')), 500), '');
begin
  if not public.is_active_user() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into row from public.crib_loans where id = p_id for update;
  if not found or row.removed_at is not null then
    raise exception 'loan not found' using errcode = 'P0002';
  end if;
  cur := array_position(steps, row.status);
  nxt := array_position(steps, p_status);
  if nxt is null then
    return jsonb_build_object('ok', false, 'status', 'bad_status');
  end if;
  if nxt = cur then
    return jsonb_build_object('ok', true, 'replayed', true);
  end if;
  if abs(nxt - cur) <> 1 then
    return jsonb_build_object('ok', false, 'status', 'bad_step');
  end if;
  select display_name into me_name from public.profiles where id = me;
  if nxt > cur then
    if p_status = 'prepared' then
      -- the whole set (mattress included), or only the linen when every cot stays from the guests before
      select coalesce(min(least(n.sets, row.sets)), 0) into carried from public.crib_loans n
        where n.removed_at is null and n.id <> row.id and n.listing_id = row.listing_id and n.checkout = row.arrival;
      need := case when carried >= row.sets then array['plachta', 'paplon', 'vankus', 'obliecky']
                   else array['postielka', 'matrac', 'plachta', 'paplon', 'vankus', 'obliecky'] end;
      if not (need <@ coalesce(p_items, '{}')) then
        return jsonb_build_object('ok', false, 'status', 'items_missing');
      end if;
      update public.crib_loans set status = 'prepared', updated_at = now() where id = p_id;
    elsif p_status = 'on_site' then
      if who is null then
        return jsonb_build_object('ok', false, 'status', 'who_missing');
      end if;
      update public.crib_loans set status = 'on_site', picked_by = who, picked_on = coalesce(p_picked_on, public.today_ba()), updated_at = now() where id = p_id;
    else
      update public.crib_loans set status = 'returned', missing = miss, updated_at = now() where id = p_id;
    end if;
  else
    update public.crib_loans set status = p_status,
      picked_by = case when p_status in ('reported', 'prepared') then null else picked_by end,
      picked_on = case when p_status in ('reported', 'prepared') then null else picked_on end,
      missing = null, updated_at = now() where id = p_id;
  end if;
  insert into public.crib_loan_events (loan_id, status, actor, actor_name, data)
  values (p_id, p_status, me, coalesce(me_name, '—'), jsonb_strip_nulls(jsonb_build_object(
    'back', nxt < cur, 'items', p_items, 'picked_by', who, 'picked_on', p_picked_on, 'missing', miss)));
  return jsonb_build_object('ok', true);
end $fn$;

-- remove a loan reported by mistake (every active user); the row stays for the record
create or replace function public.remove_crib_loan(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  me uuid := auth.uid();
  me_name text;
  row public.crib_loans;
begin
  if not public.is_active_user() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into row from public.crib_loans where id = p_id for update;
  if not found then
    raise exception 'loan not found' using errcode = 'P0002';
  end if;
  if row.removed_at is not null then
    return jsonb_build_object('ok', true, 'replayed', true);
  end if;
  select display_name into me_name from public.profiles where id = me;
  update public.crib_loans set removed_at = now(), removed_by = me, removed_by_name = coalesce(me_name, '—') where id = p_id;
  insert into public.crib_loan_events (loan_id, status, actor, actor_name) values (p_id, 'removed', me, coalesce(me_name, '—'));
  return jsonb_build_object('ok', true);
end $fn$;

revoke execute on function public.add_crib_loan(text, date, date, int, text, uuid) from public, anon;
revoke execute on function public.set_crib_status(uuid, text, text[], text, date, text) from public, anon;
revoke execute on function public.remove_crib_loan(uuid) from public, anon;
grant execute on function public.add_crib_loan(text, date, date, int, text, uuid) to authenticated;
grant execute on function public.set_crib_status(uuid, text, text[], text, date, text) to authenticated;
grant execute on function public.remove_crib_loan(uuid) to authenticated;
