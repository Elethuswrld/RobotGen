Secure broker secrets — setup and usage

Overview
--------
This project now includes a `broker_secrets` table and helper RPCs to store broker API secrets encrypted at rest using the Postgres `pgcrypto` extension.

Requirements
------------
- Postgres `pgcrypto` extension (migration installs it if allowed).
- A database setting `app.crypto_key` containing a strong symmetric key used for encryption/decryption. This must be set securely in your DB provider (Supabase Project Settings > Database > Query settings / Runtime config) or via `ALTER SYSTEM` (if supported).

How it works
------------
- `public.store_broker_secret(user_id, broker_id, secret_text)` — inserts an encrypted secret and returns the `id` (uuid).
- `public.get_broker_secret(secret_id)` — decrypts and returns the secret. These functions are `SECURITY DEFINER` and require the DB setting `app.crypto_key` to be present.

Recommended flow
----------------
1. Create broker metadata via the existing `brokers` table (from previous migration).
2. Call the RPC `store_broker_secret` from a trusted server-side environment (service role) to encrypt and store the secret. Example (using Supabase JS server with SERVICE_ROLE_KEY):

```js
// server-side example (node or supabase function) - use SERVICE_ROLE_KEY
const { data, error } = await supabase
  .rpc('store_broker_secret', { p_user_id: userId, p_broker_id: brokerId, p_secret: plainSecret });
// returns the secret uuid
```

3. Pass the returned `secret_id` when invoking broker-adapter server functions if they are extended to accept secret references. The `broker-adapter` function currently rejects raw `apiSecret` values to avoid leaking secrets from the browser.

Applying the migration
----------------------
Use the Supabase CLI or your deployment pipeline to apply migrations. Example with Supabase CLI:

```bash
# from repo root
supabase db push
```

Make sure to set the `app.crypto_key` before using the RPCs. Example (Supabase managed DB — set via Project Settings > Database > Runtime Config or run as an admin):

```sql
-- Run as a DB admin
ALTER SYSTEM SET app.crypto_key = 'replace-with-a-very-strong-random-key';
SELECT pg_reload_conf();
```

Important security notes
------------------------
- Keep `app.crypto_key` secret and rotate it regularly. Rotation requires re-encrypting stored secrets.
- Do not call `store_broker_secret` from browser/client-side code. Always call from server-side code with admin/service credentials.
- Consider using an external secrets manager (AWS KMS, Azure Key Vault, HashiCorp Vault) for production-grade key management. The pgcrypto approach is a pragmatic in-DB option but has trade-offs.
