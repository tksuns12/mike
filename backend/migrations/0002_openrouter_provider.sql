-- Allow 'openrouter' as a user_api_keys provider (per-user OpenRouter key).
-- Idempotent: drop + re-add the provider CHECK with the wider value set.

alter table public.user_api_keys
  drop constraint if exists user_api_keys_provider_check;

alter table public.user_api_keys
  add constraint user_api_keys_provider_check
  check (provider in ('claude', 'gemini', 'openai', 'openrouter'));
