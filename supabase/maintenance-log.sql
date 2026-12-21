-- ============================================================
--  Damage / repair log (cleaning staff report broken things).
--  Run once in Dashboard → SQL Editor. Only adds a table; deletes nothing.
--  Safe to run twice.
-- ============================================================

create table if not exists public.maintenance_reports (
  id           uuid primary key default gen_random_uuid(),
  room_id      uuid not null references public.rooms(id) on delete cascade,
  category     text not null
                 check (category in ('remote','tv','furniture','plumbing','electrical','heating-ac','appliance','other')),
  description  text not null check (char_length(description) between 1 and 1000),
  reported_by  text not null check (char_length(reported_by) between 1 and 80),
  shut_down    boolean not null default true,   -- room taken out of service until fixed
  status       text not null default 'open' check (status in ('open','fixed')),
  created_at   timestamptz not null default now(),
  created_by   uuid default auth.uid() references auth.users(id) on delete set null,
  fixed_at     timestamptz,
  fixed_by     text check (fixed_by is null or char_length(fixed_by) <= 80),
  fix_notes    text check (fix_notes is null or char_length(fix_notes) <= 1000)
);
create index if not exists maintenance_reports_room_status_idx on public.maintenance_reports (room_id, status);
create index if not exists maintenance_reports_created_idx     on public.maintenance_reports (created_at desc);

alter table public.maintenance_reports enable row level security;
drop policy if exists "staff full access" on public.maintenance_reports;
create policy "staff full access" on public.maintenance_reports for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
revoke all on public.maintenance_reports from anon;
revoke truncate, references, trigger on public.maintenance_reports from authenticated;
