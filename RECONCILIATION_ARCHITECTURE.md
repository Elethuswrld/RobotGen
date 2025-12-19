# Position Reconciliation Architecture

## Overview

**The broker (MT5) is the source of truth.** The UI and backend state must eventually converge to what the broker reports.

This document describes the reconciliation system that ensures:
- No ghost trades (positions that were supposed to close but reappear)
- No orphaned trades (broker closed them, but UI still shows them)
- All position state changes are confirmed by the broker
- UI always reflects actual broker state

---

## The Problem We're Solving

### Before Reconciliation

```
User clicks "Close" on trade #123
    ↓
UI removes trade immediately
    ↓
Backend sends close request to MT5
    ↓
MT5 confirms close ✓
    OR
MT5 rejects (margin insufficient) ✗
    ↓
UI doesn't know about rejection
    ↓
User thinks trade is closed
    ↓
Broker still has the position
    ↓
Next tick updates: trade reappears in UI
    ↓
User sees "ghost trade" 😱
```

### After Reconciliation

```
User clicks "Close" on trade #123
    ↓
UI marks trade as "closing" (not deleted)
    ↓
Backend sends close request to MT5
    ↓
MT5 confirms close ✓
    ↓
Backend broadcasts confirmation
    ↓
UI marks trade as "closed" (now can remove)
    OR
MT5 rejects ✗
    ↓
UI marks trade as "rejected" (show error, revert to "open")
    ↓
User sees actionable feedback
    ↓
No ghost trades ✓
```

---

## Position Lifecycle

Every position flows through these states:

```
┌─────────────────────────────────────────────┐
│                                             │
│         "open"                              │
│   (actively tradeable)                      │
│                                             │
└──────────┬──────────────────────┬───────────┘
           │                      │
    User/algo         Broker closed
    clicks close       remotely (TP/SL/etc)
           │                      │
    ┌──────▼───────┐       ┌──────▼────────┐
    │             │       │               │
    │  "closing"  │       │   "closed"    │
    │ (awaiting   │       │ (final state) │
    │ confirmation)       │               │
    │             │       └───────────────┘
    └──────┬──────┘
           │
      Broker
     responds
           │
    ┌──────┴──────────┐
    │                 │
  ✓ Confirmed    ✗ Rejected
    │                 │
┌───▼──────┐   ┌──────▼──────┐
│"closed"  │   │"rejected"   │
│(final)   │   │(show error) │
└──────────┘   └─────────────┘
```

**Key Rules:**
- Only valid transitions: `open → closing → closed`, `open → closed`, `closing → rejected`
- Once `closed` or `rejected`, position cannot change state
- `closing` is temporary; reconciliation will finalize it to `closed` or `rejected`

---

## Reconciliation Algorithm

### Input
- **Broker positions**: What MT5 actually has (source of truth)
- **Local positions**: What the UI thinks it has

### Process

```typescript
for each position in broker:
    if position NOT in local:
        # New position opened by broker/EA
        add to local as "open"
    else:
        # Position exists in both
        if local.status == "closing":
            # Still waiting for confirmation, keep as "closing"
            keep status = "closing"
        else:
            # Normal state
            status = "open"
        # Update price/pnl data from broker
        merge broker data into local

for each position in local NOT found in broker:
    # Broker no longer has it (must be closed)
    mark as "closed"
    set closeTime = now()
```

### Output
- Updated position list (broker state authority)
- Change log (what opened, closed, changed status)

---

## Implementation Files

### Core Reconciliation Engine
- **`src/lib/reconciliation.ts`**: 
  - `reconcilePositions()` — main algorithm
  - `PositionStatus` type — state machine
  - Validator functions (valid transitions, duplicates)
  - State helper functions (`getPendingPositions()`, `getClosedPositions()`, etc.)

### Frontend Integration
- **`src/hooks/useTradingReconciliation.ts`**:
  - React hook managing reconciliation lifecycle
  - Periodic polling (5s default) for pending positions
  - Force reconciliation on demand
  - Local state management (mark as closing/closed/rejected)

### UI Components
- **`src/components/trading/PositionsTable.tsx`**:
  - Shows position status with visual indicators
  - Disables "Close" button if already `closing` or `closed`
  - Status column: "Open" (green), "Closing" (spinning amber), "Closed" (checkmark)

- **`src/components/trading/ReconciliationStatus.tsx`**:
  - Dashboard widget showing reconciliation health
  - Last sync time
  - Pending position count
  - Reconciliation errors

### Types
- **`src/types/trading.ts`**:
  - `PositionStatus` type
  - `PositionWithReconciliation` interface

---

## Integration Points

### 1. WebSocket Position Updates

When broker sends a new position via WebSocket:

```typescript
// Old (no reconciliation):
positions.push(newPosition);  // ❌ Immediate, unvalidated

// New (with reconciliation):
const result = reconcilePositions([...brokerPositions, newPosition], localPositions);
setPositions(result.positions);  // ✓ Validated, merged
```

### 2. Close Position Handler

```typescript
// When user clicks close:
const { commandId, updatedPosition } = createClosePositionRequest(position);

// Send to backend:
await closePosition({
  ticket: position.ticket,
  command_id: commandId,
});

// Optimistically mark local state:
markClosing(position.ticket);

// Backend confirms via WebSocket or next reconciliation:
// → Mark as "closed" when broker confirms
// → Mark as "rejected" + show error if broker rejects
```

### 3. Periodic Reconciliation Loop

```typescript
useEffect(() => {
  const interval = setInterval(async () => {
    const brokerPositions = await getBrokerPositions();
    const result = reconcilePositions(brokerPositions, localPositions);
    
    if (!isReconciliationValid(result)) {
      onError("Invalid reconciliation state");
      return;
    }
    
    setPositions(result.positions);
    logChanges(result.changes);
  }, 5000);
  
  return () => clearInterval(interval);
}, []);
```

### 4. Reconnection Handler

After network disconnect/reconnect:

```typescript
onReconnect(() => {
  // Force full reconciliation
  forceReconcile();
});
```

---

## Testing Strategy

### Unit Tests (`src/lib/reconciliation.test.ts`)

24 comprehensive tests covering:

1. **Basic reconciliation**
   - Preserving open positions
   - Adding new positions from broker
   - Marking closed positions

2. **State transitions**
   - Valid: `open → closing → closed`
   - Invalid: `open → rejected` (should return false)

3. **Ghost trade scenarios**
   - Position was "closing", now missing from broker → mark "closed"
   - Position marked "closed" locally, but broker still has it → revert to "open"

4. **Concurrent operations**
   - Multiple positions in different states
   - Ensure no duplicates or invalid transitions

5. **Validation**
   - `isReconciliationValid()` catches duplicates, invalid transitions

---

## Real-World Scenarios

### Scenario 1: User closes trade, broker confirms

```
1. User clicks Close on ticket #123
2. markClosing(123) → status = "closing", commandId = "close-123-12345"
3. Backend sends close request to MT5
4. MT5 processes and removes position from its list
5. Next reconciliation:
   - Broker has no #123
   - Local has #123 with status="closing"
   - Reconciliation marks it "closed"
   - Result: cleanly removed from UI
```

### Scenario 2: Close request fails (insufficient margin)

```
1. User clicks Close on ticket #456
2. markClosing(456)
3. Backend sends close request to MT5
4. MT5 rejects (not enough margin)
5. Backend sends error message → markRejected(456, "Insufficient margin")
6. UI shows "Rejected" status and error
7. Position remains as "open" (user can retry when margin improves)
```

### Scenario 3: Network disconnects, reconnects

```
1. Frontend disconnected from backend
2. Backend tries to send position update via WebSocket → fails silently
3. Frontend reconnects
4. forceReconcile() called
5. Backend fetches fresh broker positions from MT5
6. reconcilePositions() merges broker state with local state
7. Any discrepancies are resolved (broker state wins)
8. UI updates to reflect true state
```

### Scenario 4: Broker closes position via TP/SL

```
1. Position #789 is open, TP hit
2. MT5 closes position automatically
3. Next broker update arrives (WebSocket or polling)
4. reconcilePositions() sees broker no longer has #789
5. Local still has it, so marks as "closed"
6. UI shows "Closed (TP hit)" or similar
```

---

## Error Handling

### Invalid Reconciliation State

If reconciliation produces an invalid state:

```typescript
const result = reconcilePositions(broker, local);

if (!isReconciliationValid(result)) {
  console.error("Reconciliation failed validation");
  onReconciliationError(new Error("Invalid state transition"));
  // Don't apply result; keep current state
  return;
}
```

### Pending Positions Timeout

If a position stays in "closing" for > 30s without confirmation:

```typescript
const pendingPositions = getPendingPositions(positions);

for (const pos of pendingPositions) {
  if (Date.now() - (pos.closeTime || 0) > 30000) {
    console.warn(`Position ${pos.ticket} pending > 30s, forcing reconciliation`);
    forceReconcile();
  }
}
```

---

## Performance Considerations

### Reconciliation Frequency

- **Periodic**: 5s poll (captures pending position confirmations)
- **On demand**: Force reconciliation after close request
- **On reconnect**: Full reconciliation after network recovery

### Data Size

- Per-position: ~100-150 bytes
- With 100 positions: ~15KB
- Reconciliation comparison: O(n log n) → negligible

### Broker Query Cost

- Reconciliation only queries broker when needed:
  - On mount (initial sync)
  - After reconnect
  - Periodically if pending positions exist
- Not on every UI interaction

---

## Debugging Reconciliation Issues

### Enable Verbose Logging

```typescript
const reconciliation = useTradingReconciliation(getBrokerPositions, {
  onReconciliationError: (error) => {
    console.error("[RECON ERROR]", error);
  },
});
```

### Check Pending Positions

```typescript
// UI should show spinning indicator
const pending = getPendingPositions(positions);
console.log(`Pending: ${pending.length} positions`);

// Manually force resolution
setTimeout(() => {
  reconciliation.forceReconcile();
}, 5000);
```

### Inspect Reconciliation Result

```typescript
// Log each reconciliation
reconciliation.lastReconciliation // timestamp
reconciliation.pendingCount // how many "closing"
reconciliation.positions // current merged state
```

---

## Deployment Checklist

- [ ] Reconciliation engine deployed to client
- [ ] Reconciliation hook integrated into trading pages
- [ ] PositionsTable shows status indicators
- [ ] ReconciliationStatus widget added to dashboard
- [ ] Backend returns positions in correct format
- [ ] WebSocket updates trigger reconciliation (if applicable)
- [ ] Error logging configured
- [ ] Manual testing: close trade → watch status flow
- [ ] Manual testing: network disconnect → reconnect → positions reconciled
- [ ] Manual testing: broker closes position externally → UI updates

---

## Future Enhancements

1. **Partial fills**: Track partial close/modify operations
2. **Async order pipeline**: Track pending orders (not yet positions)
3. **Historical state**: Store reconciliation history for auditing
4. **Broker adapters**: Each broker (MT5, Binance, etc.) implements same Position interface
5. **Conflict resolution**: Handle rare race conditions (concurrent close + modify)
6. **Machine learning**: Detect reconciliation patterns, predict broker delays
