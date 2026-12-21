-- ============================================================
--  DER GHAN MOTEL  —  Supabase schema (current state, Phase 1)
--  For a fresh project: Dashboard → SQL Editor → paste → Run.
--  Then: Authentication → Sign In / Providers → turn OFF
--  "Allow new users to sign up", and add staff with Users → Add user.
--  An existing project is upgraded with supabase/phase1-upgrade.sql instead.
-- ============================================================

create extension if not exists btree_gist;

-- 1. ROOMS  (the motel has 12 rooms, seeded at the bottom)
create table if not exists public.rooms (
  id                  uuid primary key default gen_random_uuid(),
  room_number         integer not null unique,
  room_type           text not null,                 -- beds, e.g. '1 Bed'
  base_price          numeric(10,2) not null,        -- nightly rate, tax included
  max_guests          int not null default 2,
  accessible          boolean not null default false, -- handicap accessible
  smoking             boolean not null default false,
  out_of_service      boolean not null default false, -- room is "down"
  out_of_service_note text,
  needs_cleaning      boolean not null default false, -- set on check-out, cleared by staff
  notes               text,
  created_at          timestamptz default now()
);

-- 2. GUESTS
create table if not exists public.guests (
  id           uuid primary key default gen_random_uuid(),
  full_name    text not null,
  email        text unique,            -- optional; null when the guest has none
  phone        text,
  id_number    text,
  created_at   timestamptz default now()
);

-- 3. BOOKINGS
--  check_out is the DEPARTURE day: a 1-night stay on the 5th has
--  check_in = 5th, check_out = 6th.
--  status: 'reserved'  = booked, guest has not arrived yet (blue)
--          'confirmed' = guest is checked in (occupied)
--          'long-stay' = checked in, monthly/long stay (occupied)
--          'checked-out', 'cancelled'; 'pending' is legacy and shown as reserved.
--  Rates include tax: total_price = nightly_rate × nights,
--  tax_amount = the room tax contained in total_price.
create table if not exists public.bookings (
  id             uuid primary key default gen_random_uuid(),
  room_id        uuid references public.rooms(id) on delete cascade,
  guest_id       uuid references public.guests(id) on delete set null,
  check_in       date not null,
  check_out      date not null,
  nightly_rate   numeric(10,2),
  tax_amount     numeric(10,2),
  total_price    numeric(10,2),
  payment_method text check (payment_method in ('cash','card')),
  card_type      text,                 -- Visa, Mastercard, … when paid by card
  status         text not null default 'confirmed'
                   check (status in ('reserved','confirmed','long-stay','checked-out','cancelled','pending')),
  notes          text,
  created_at     timestamptz default now(),
  constraint bookings_dates_check check (check_out > check_in),
  constraint bookings_room_id_daterange_excl exclude using gist (
    room_id with =,
    daterange(check_in, check_out, '[)') with &&
  ) where (status <> all (array['cancelled','checked-out']))
);

-- 4. SPECIAL EVENTS (shown on the calendar)
create table if not exists public.special_events (
  id          uuid primary key default gen_random_uuid(),
  event_date  date not null,
  title       text not null,
  notes       text,
  created_at  timestamptz default now()
);
create index if not exists special_events_date_idx on public.special_events (event_date);

-- 5. STAFF allow-list: only these auth users can use the app
create table if not exists public.staff (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
-- Add a staff member after creating their login:
--   insert into public.staff (user_id) select id from auth.users where email = 'name@example.com';

-- 6. DAMAGE / REPAIR LOG  (cleaning staff report broken things;
--    a report can take the room out of service until it is marked fixed)
create table if not exists public.maintenance_reports (
  id           uuid primary key default gen_random_uuid(),
  room_id      uuid not null references public.rooms(id) on delete cascade,
  category     text not null
                 check (category in ('remote','tv','furniture','plumbing','electrical','heating-ac','appliance','other')),
  description  text not null check (char_length(description) between 1 and 1000),
  reported_by  text not null check (char_length(reported_by) between 1 and 80),
  shut_down    boolean not null default true,
  status       text not null default 'open' check (status in ('open','fixed')),
  created_at   timestamptz not null default now(),
  created_by   uuid default auth.uid() references auth.users(id) on delete set null,
  fixed_at     timestamptz,
  fixed_by     text check (fixed_by is null or char_length(fixed_by) <= 80),
  fix_notes    text check (fix_notes is null or char_length(fix_notes) <= 1000)
);
create index if not exists maintenance_reports_room_status_idx on public.maintenance_reports (room_id, status);
create index if not exists maintenance_reports_created_idx     on public.maintenance_reports (created_at desc);

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.staff where user_id = (select auth.uid())) $$;
revoke all on function public.is_staff() from public, anon;
grant execute on function public.is_staff() to authenticated;

-- ============================================================
--  ROW LEVEL SECURITY
-- ============================================================
alter table public.rooms          enable row level security;
alter table public.guests         enable row level security;
alter table public.bookings       enable row level security;
alter table public.special_events enable row level security;
alter table public.staff          enable row level security;
alter table public.maintenance_reports enable row level security;

create policy "staff full access" on public.rooms          for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "staff full access" on public.guests         for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "staff full access" on public.bookings       for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "staff full access" on public.special_events for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "staff full access" on public.maintenance_reports for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "staff can see own row" on public.staff for select to authenticated
  using (user_id = (select auth.uid()));

-- Logged-out visitors get nothing; logged-in users get only row-level access
revoke all on public.rooms, public.guests, public.bookings, public.special_events, public.staff, public.maintenance_reports from anon;
revoke truncate, references, trigger on public.rooms, public.guests, public.bookings, public.special_events, public.staff, public.maintenance_reports from authenticated;
revoke insert, update, delete on public.staff from authenticated;

-- ============================================================
--  THE 12 ROOMS  (rooms 1–12, all non-smoking, $130/night tax included;
--  room 6 has two beds, the rest one bed)
-- ============================================================
insert into public.rooms (room_number, room_type, base_price, smoking)
select n, case when n = 6 then '2 Beds' else '1 Bed' end, 130, false
from generate_series(1, 12) as n
on conflict (room_number) do nothing;
