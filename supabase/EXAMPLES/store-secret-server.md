Server-side example: store broker secret (Node.js)

Use the Supabase service role key only on trusted servers.

```js
// example: server/storeBrokerSecret.js
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

export async function storeBrokerSecret(userId, brokerId, plainSecret) {
  // Calls the DB RPC to store encrypted secret and returns secret id
  const { data, error } = await supabase.rpc('store_broker_secret', {
    p_user_id: userId,
    p_broker_id: brokerId,
    p_secret: plainSecret,
  });

  if (error) throw error;
  return data; // uuid of the created secret
}

// Example usage:
// (async () => {
//   const secretId = await storeBrokerSecret('user-uuid', 'broker-uuid', 'my-secret');
//   console.log('secret id', secretId);
// })();
```
