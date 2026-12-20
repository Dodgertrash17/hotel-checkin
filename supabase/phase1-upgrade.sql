-- ============================================================
--  Phase 1 upgrade for the EXISTING Supabase project.
--  Only adds columns, tables and rooms; it deletes nothing. Safe to run twice.
-- ============================================================

-- Room features + "room is down"
alter table public.rooms add column if not exists accessible          boolean not null default false;
alter table public.rooms add column if not exists smoking             boolean not null default false;
alter table public.rooms add column if not exists out_of_service      boolean not null default false;
alter table public.rooms add column if not exists out_of_service_note text;
alter table public.rooms add column if not exists needs_cleaning      boolean not null default false;

-- Price breakdown + card type on bookings
alter table public.bookings add column if not exists nightly_rate numeric(10,2);
alter table public.bookings add column if not exists tax_amount   numeric(10,2);
alter table public.bookings add column if not exists card_type    text;

-- New 'reserved' status (booked, guest not checked in yet)
alter table public.bookings drop constraint if exists bookings_status_check;
alter table public.bookings add constraint bookings_status_check
  check (status in ('reserved','confirmed','long-stay','checked-out','cancelled','pending'));

-- Special events shown on the calendar
create table if not exists public.special_events (
  id          uuid primary key default gen_random_uuid(),
  event_date  date not null,
  title       text not null,
  notes       text,
  created_at  timestamptz default now()
);
create index if not exists special_events_date_idx on public.special_events (event_date);
alter table public.special_events enable row level security;
drop policy if exists "staff full access" on public.special_events;
create policy "staff full access" on public.special_events for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
revoke all on public.special_events from anon;
revoke truncate, references, trigger on public.special_events from authenticated;

-- The motel has 12 rooms (1–12): add 11 and 12, set beds. All non-smoking,
-- $130/night tax included; room 6 has two beds.
insert into public.rooms (room_number, room_type, base_price, smoking)
values (11, '1 Bed', 130, false), (12, '1 Bed', 130, false)
on conflict (room_number) do nothing;
update public.rooms set room_type = case when room_number = 6 then '2 Beds' else '1 Bed' end, smoking = false
where room_number between 1 and 12;
