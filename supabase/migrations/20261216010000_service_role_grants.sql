-- The website server talks to Supabase as service_role. Newer Supabase
-- projects don't grant it table access by default, which made every
-- Ringside request fail with "permission denied for table ...".
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
notify pgrst, 'reload schema';
