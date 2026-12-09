-- BYOK (Bring Your Own Keys): encrypted user-supplied API keys for Pro/Elite subscribers.
--
-- user_provider_keys stores AES-256-GCM ciphertext/IV as base64 TEXT so supabase-js
-- handles the columns with zero encoding friction. RLS is enabled with no permissive
-- policies, so only service-role edge functions (which bypass RLS) can read or write rows.
-- Client-side supabase queries against this table receive a 42501 permission-denied error,
-- which is intentional: all access is mediated through manage-provider-keys.

CREATE TABLE IF NOT EXISTS public.user_provider_keys (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider        TEXT        NOT NULL CHECK (provider IN ('openai', 'perplexity', 'google_maps')),
  ciphertext      TEXT        NOT NULL,
  iv              TEXT        NOT NULL,
  key_hint        TEXT        NOT NULL,
  is_valid        BOOLEAN     NOT NULL DEFAULT true,
  last_verified_at TIMESTAMPTZ,
  enabled         BOOLEAN     NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT user_provider_keys_user_provider_unique UNIQUE (user_id, provider)
);

ALTER TABLE public.user_provider_keys ENABLE ROW LEVEL SECURITY;

-- Track BYOK auto-fallback events on property rows
ALTER TABLE public.properties
  ADD COLUMN IF NOT EXISTS byok_fallback BOOLEAN;

-- Track which key source was used for each generation cost row
ALTER TABLE public.generation_costs
  ADD COLUMN IF NOT EXISTS key_source TEXT CHECK (key_source IN ('platform', 'byok'));
