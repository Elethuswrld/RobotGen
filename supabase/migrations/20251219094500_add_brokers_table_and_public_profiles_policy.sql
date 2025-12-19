-- Add public profiles SELECT policy and brokers table

-- Allow authenticated users to read public profile fields (non-sensitive)
CREATE POLICY "Public profiles are viewable"
ON public.profiles FOR SELECT
USING (auth.role() = 'authenticated');

-- Create brokers table to persist broker connections per-user
CREATE TABLE IF NOT EXISTS public.brokers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  type text NOT NULL,
  account_id text,
  server text,
  is_demo boolean DEFAULT false,
  balance numeric,
  currency text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.brokers ENABLE ROW LEVEL SECURITY;

-- Owners can manage their own broker rows
CREATE POLICY "Users can manage own brokers"
ON public.brokers FOR ALL
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

-- Trigger to keep `updated_at` in sync if the shared function exists
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'update_updated_at_column') THEN
    CREATE TRIGGER update_brokers_updated_at
      BEFORE UPDATE ON public.brokers
      FOR EACH ROW
      EXECUTE FUNCTION public.update_updated_at_column();
  END IF;
END$$;
