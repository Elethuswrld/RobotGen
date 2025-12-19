# Manual End-to-End Testing Checklist

Follow these steps after applying migrations and deploying Edge functions.

Prerequisites
- Supabase DB migrations applied (see `scripts/apply_migrations.ps1`)
- `app.crypto_key` set in DB
- Edge functions deployed and env vars configured (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`)
- Frontend running (`npm run dev`) or production build served

Test 1 — Secret storage flow
1. In the UI, open `Broker Settings` and add a new broker metadata (name, type, account).
2. Use the `store-broker-secret` function (UI should call it) to store the API secret; confirm a `secret_id` is returned.
3. Verify in Supabase (or via RPC `get_broker_secret` using service role key) that secret exists (decrypted only server-side).

Test 2 — Connect broker and fetch positions
1. Connect the broker using the returned `secret_id`.
2. Ensure backend `broker-adapter` uses `secret_id` to fetch decrypted secret and connects to MT5.
3. Confirm positions are returned in `GET /api/positions`.

Test 3 — Close position live flow
1. Place a small test position on MT5 (or via adapter).
2. In UI, click Close on that position.
3. UI should mark it `Closing` (spinner) and disable Close button.
4. Backend should send close to MT5 and return confirmation.
5. UI should show `Closed` on confirmation (or remove from active list after closed)
6. Check `ReconciliationStatus` shows last sync updated.

Test 4 — Close rejection
1. Force a rejection (e.g., attempt to close with insufficient margin or simulate backend error).
2. UI should display `Rejected` with reason and clear `commandId`.
3. Position should remain `Open` or be recoverable.

Test 5 — Network disconnect/reconnect
1. Disconnect network or stop backend.
2. Trigger a close request; position should go to `Closing` locally.
3. Reconnect backend/network; reconciliation should finalize state (closed or rejected) and update UI.

Test 6 — Broker-side close (TP/SL)
1. Trigger TP/SL hit on MT5 (make small position and move price or set TP near current price).
2. After broker closes position, UI should reflect `Closed` after next reconciliation.

Logs & Debugging
- Check browser console for reconciliation logs: `[Reconciliation] Opened:` / `Closed:` / `Status changes:`.
- Check backend logs for function calls to `get_broker_secret`, `closePosition` and MT5 adapter responses.
- Use `reconciliation.forceReconcile()` in the console to force immediate sync during debugging.

Safety
- Use test/demo accounts and low volume when testing with real brokers.
- Rotate secrets after tests.

