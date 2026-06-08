-- Mike desktop (local mode) — post-schema provisioning. Runs AFTER schema.sql.
--
-- 1. Seeds the single local user (fires on_auth_user_created -> user_profiles).
-- 2. Grants service_role access to the tables schema.sql created. schema.sql
--    revokes from anon/authenticated (not service_role), but the tables are
--    owned by the bootstrap superuser, so service_role still needs explicit
--    grants. PostgREST switches to service_role from the backend's service JWT.
--
-- psql vars expected:  -v local_user_id='<uuid>'

-- Seed the one local user.
insert into auth.users (id, email)
values (:'local_user_id', 'local@mike.localhost')
on conflict (id) do nothing;

-- service_role: full access to backend-owned data.
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
alter default privileges in schema public
  grant all privileges on tables to service_role;
alter default privileges in schema public
  grant all privileges on sequences to service_role;
