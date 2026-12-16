-- Ringside: each admin access code belongs to one agency. A code can only see and
-- manage that agency's roster. Codes are made by the owner in the 4Leaf Admin app.
alter table public.rs_admin_codes
  add column if not exists agency_id uuid references public.rs_agencies(id) on delete cascade;
create index if not exists rs_admin_codes_agency_idx on public.rs_admin_codes(agency_id);
