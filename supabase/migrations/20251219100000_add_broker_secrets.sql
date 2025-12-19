-- Migration: add broker_secrets table and helper functions for encrypted storage
-- Requires pgcrypto extension and a database setting 'app.crypto_key' to be set to a strong secret.

-- Enable pgcrypto for symmetric encryption
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Table to store encrypted broker credentials. Only server-side code or RPC should decrypt.
CREATE TABLE IF NOT EXISTS public.broker_secrets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  broker_id uuid REFERENCES public.brokers(id) ON DELETE CASCADE,
  secret_enc bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.broker_secrets ENABLE ROW LEVEL SECURITY;

-- Owners can manage their own broker secrets (server functions may run with elevated privilege)
CREATE POLICY "Users can manage own broker_secrets"
ON public.broker_secrets FOR ALL
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

-- Helper to store a secret securely using the DB's configured symmetric key
CREATE OR REPLACE FUNCTION public.store_broker_secret(p_user_id uuid, p_broker_id uuid, p_secret text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_id uuid;
BEGIN
  -- Expect the DB to have a secure setting called app.crypto_key
  IF current_setting('app.crypto_key', true) IS NULL THEN
    RAISE EXCEPTION 'app.crypto_key is not configured. Set it via ALTER SYSTEM or your provider settings.';
  END IF;

  INSERT INTO public.broker_secrets (user_id, broker_id, secret_enc)
  VALUES (p_user_id, p_broker_id, pgp_sym_encrypt(p_secret, current_setting('app.crypto_key')))
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- Helper to retrieve and decrypt a secret. This should only be callable by trusted server-side code (service role).
CREATE OR REPLACE FUNCTION public.get_broker_secret(p_secret_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_secret text;
BEGIN
  IF current_setting('app.crypto_key', true) IS NULL THEN
    RAISE EXCEPTION 'app.crypto_key is not configured.';
  END IF;

  SELECT pgp_sym_decrypt(secret_enc, current_setting('app.crypto_key'))::text
    INTO v_secret
    FROM public.broker_secrets
   WHERE id = p_secret_id;

  RETURN v_secret;
END;
$$;
