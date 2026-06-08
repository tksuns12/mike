-- Mike desktop (local mode) — pre-schema provisioning for VANILLA Postgres.
-- Runs BEFORE backend/schema.sql. No GoTrue, no supabase/postgres image, no Kong.
--
-- Creates the PostgREST role set and a minimal auth.users table so that
-- schema.sql's foreign keys (public.user_profiles, public.user_api_keys ->
-- auth.users(id)) and its on_auth_user_created trigger keep working unchanged.
--
-- psql vars expected:  -v authenticator_password='<secret>'

-- PostgREST role set ---------------------------------------------------------
-- NB: psql does NOT substitute :'vars' inside dollar-quoted ($$) blocks, so the
-- authenticator password is applied with a top-level ALTER ROLE below.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then
    create role authenticator login noinherit;
  end if;
end $$;

-- authenticator is the LOGIN role PostgREST connects as; it SET ROLEs to the
-- JWT's `role` claim (anon / authenticated / service_role) per request.
alter role authenticator with login noinherit password :'authenticator_password';

grant anon, authenticated, service_role to authenticator;

-- pgcrypto: gen_random_uuid() is used as a default across schema.sql ---------
create extension if not exists pgcrypto;

-- Minimal auth.users (GoTrue would normally own this). schema.sql only needs
-- the id column for its FKs, and handle_new_user() reads only new.id.
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  created_at timestamptz not null default now()
);

grant usage on schema public to anon, authenticated, service_role;
grant usage on schema auth to service_role;
