# Position Reconciliation Integration Guide

## Quick Start: Using Reconciliation in Your Trading Page

### 1. Import the Hook and Components

```typescript
import { useTradingReconciliation } from "@/hooks/useTradingReconciliation";
import { ReconciliationStatus } from "@/components/trading/ReconciliationStatus";
import { PositionsTable } from "@/components/trading/PositionsTable";
```

### 2. Get Broker Positions (from your MT5 adapter or backend)

```typescript
const getBrokerPositions = async () => {
  try {
    // Option A: From backend API
    const response = await fetch("/api/positions", {
      headers: {
        Authorization: `Bearer ${session.access_token}`,
      },
    });
    const data = await response.json();
    return data.positions; // Must be Position[] format

    // Option B: From WebSocket (real-time)
    // (handled separately; pass to reconciliation on update)
  } catch (error) {
    console.error("Failed to get broker positions:", error);
    return [];
  }
};
```

### 3. Initialize Reconciliation Hook

```typescript
const {
  positions,           // Current reconciled positions
  pendingCount,        // How many positions are "closing"
  lastReconciliation,  // Timestamp of last sync
  forceReconcile,      // Manual reconciliation trigger
  markClosing,         // Mark position as awaiting confirmation
  markClosed,          // Mark position as closed (after confirmation)
  markRejected,        // Mark position as rejected (close failed)
} = useTradingReconciliation(getBrokerPositions, {
  enabled: true,
  pollIntervalMs: 5000, // Poll every 5 seconds
  onReconciliationError: (error) => {
    console.error("Reconciliation error:", error);
    // Show toast: "Failed to sync with broker"
  },
});
```

### 4. Render UI

```typescript
export function TradingPage() {
  const reconciliation = useTradingReconciliation(getBrokerPositions);

  const handleClosePosition = async (positionId: string) => {
    const position = reconciliation.positions.find((p) => p.id === positionId);
    if (!position) return;

    // Step 1: Mark locally as "closing"
    reconciliation.markClosing(position.ticket);

    try {
      // Step 2: Send close request to backend
      const response = await fetch(`/api/positions/${position.ticket}/close`, {
        method: "POST",
      });

      if (!response.ok) {
        // Step 3a: If failed, mark as rejected
        const error = await response.json();
        reconciliation.markRejected(position.ticket, error.message);
        toast.error(`Failed to close: ${error.message}`);
        return;
      }

      // Step 3b: Backend confirms → reconciliation will catch it
      // (or listen for WebSocket confirmation)
      const result = await response.json();
      reconciliation.markClosed(position.ticket, result.closePrice);
    } catch (error) {
      reconciliation.markRejected(
        position.ticket,
        error instanceof Error ? error.message : "Unknown error"
      );
      toast.error("Network error");
    }
  };

  return (
    <div className="space-y-4">
      {/* Status Widget */}
      <ReconciliationStatus
        pendingCount={reconciliation.pendingCount}
        lastReconciliation={reconciliation.lastReconciliation}
        onRefresh={() => reconciliation.forceReconcile()}
      />

      {/* Positions Table */}
      <PositionsTable
        positions={reconciliation.positions}
        onClosePosition={handleClosePosition}
        onCloseAll={() => {
          // Close all open positions
          reconciliation.positions
            .filter((p) => p.status === "open")
            .forEach((p) => handleClosePosition(p.id));
        }}
      />
    </div>
  );
}
```

---

## Integration with WebSocket Updates

### Scenario: Real-time broker position updates via WebSocket

```typescript
// In your WebSocket message handler:
const handlePositionUpdate = async (brokerPositions: Position[]) => {
  // Don't update state directly!
  // Instead, trigger reconciliation to merge broker state with local state
  
  // Option A: Manual reconciliation with new data
  const result = reconcilePositions(
    brokerPositions,
    reconciliation.positions
  );
  
  if (isReconciliationValid(result)) {
    // Update from reconciliation result (which is source-of-truth aligned)
    reconciliation.positions = result.positions;
  } else {
    // Force full reconciliation to recover
    reconciliation.forceReconcile();
  }

  // Option B: Just force reconciliation (simpler)
  await reconciliation.forceReconcile();
};

// In WebSocket connection setup:
useEffect(() => {
  const unsubscribe = supabase
    .on("broadcast", { event: "position_update" }, (payload) => {
      handlePositionUpdate(payload.new_positions);
    })
    .subscribe();

  return () => {
    unsubscribe();
  };
}, []);
```

---

## Integration with Error Handling

### Display reconciliation status in UI

```typescript
// Component showing health of broker sync
export function BrokerSyncStatus({ reconciliation }) {
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (reconciliation.error) {
      setError(reconciliation.error);
      // Auto-retry after 5s
      const timeout = setTimeout(() => {
        reconciliation.forceReconcile();
      }, 5000);
      return () => clearTimeout(timeout);
    }
  }, [reconciliation.error]);

  return (
    <Alert variant={error ? "destructive" : "default"}>
      <AlertDescription>
        {error
          ? `Sync error: ${error.message} (retrying...)`
          : `Last synced ${formatTime(reconciliation.lastReconciliation)}`}
      </AlertDescription>
    </Alert>
  );
}
```

---

## Advanced: Custom Position Filtering

```typescript
// Only show active positions
const activePositions = reconciliation.positions.filter(
  (p) => p.status === "open" || p.status === "closing"
);

// Only show closed positions (for history)
const closedPositions = reconciliation.positions.filter(
  (p) => p.status === "closed" || p.status === "rejected"
);

// Get all pending close requests
const pendingCloses = getPendingPositions(reconciliation.positions);

// Render closed positions in a separate section
<div>
  <h3>Active Positions ({activePositions.length})</h3>
  <PositionsTable positions={activePositions} />

  <h3>Closed ({closedPositions.length})</h3>
  <ClosedPositionsHistory positions={closedPositions} />
</div>;
```

---

## Testing Reconciliation in Development

### Test 1: Normal Close Flow

```
1. Start dev server: npm run dev
2. Open browser, navigate to trading page
3. In browser console:
   - Find an open position
   - Click "Close"
   - Watch PositionsTable status: "Closing" (spinner)
   - After broker confirms: "Closed" (checkmark)
```

### Test 2: Close Request Failure

```
1. In browser DevTools Network tab:
   - Simulate failure: right-click close request → Throttle → Offline
2. Click "Close" on a position
3. Watch status: "Closing" → "Rejected" (red error)
4. Error message should display
5. Position reverts to "Open"
```

### Test 3: Network Disconnect/Reconnect

```
1. Network tab: Offline
2. Keep page open for 10s
3. Mark status as "Online"
4. Watch reconciliation kick in automatically
5. All positions should sync with broker state
```

### Test 4: Broker Closes Position Externally

```
1. In MT5, manually close a position (outside the app)
2. On next reconciliation poll (5s):
   - Position disappears from UI (marked "closed")
   - No error shown
3. Verify ReconciliationStatus widget shows sync time updated
```

---

## Backend Integration Checklist

### Endpoints Needed

```typescript
// GET /api/positions
// Returns current positions from broker
export interface GetPositionsResponse {
  positions: PositionWithReconciliation[];
  timestamp: number;
}

// POST /api/positions/:ticket/close
// Close a position, return confirmation
export interface ClosePositionRequest {
  command_id: string; // From frontend
}

export interface ClosePositionResponse {
  ticket: number;
  closePrice: number;
  status: "closed";
}

// WebSocket broadcast for real-time updates
// Event: "position_update"
export interface PositionUpdateEvent {
  new_positions: PositionWithReconciliation[];
  timestamp: number;
}
```

### Example Backend Handler

```typescript
// Backend close position handler
app.post("/api/positions/:ticket/close", async (req, res) => {
  const { ticket } = req.params;
  const { command_id } = req.body;
  const userId = req.session.userId;

  try {
    // 1. Validate ownership
    const position = await db.query(
      "SELECT user_id FROM positions WHERE ticket = $1",
      [ticket]
    );
    if (position.user_id !== userId) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    // 2. Send close request to MT5
    const result = await mt5.closePosition(ticket);

    if (!result.success) {
      return res.status(400).json({
        error: "Broker rejected close request",
        reason: result.reason,
      });
    }

    // 3. Broadcast update to all connected clients
    supabase.realtime.broadcast("position_update", {
      new_positions: await mt5.getPositions(userId),
      timestamp: Date.now(),
    });

    // 4. Return confirmation
    res.json({
      ticket,
      closePrice: result.closePrice,
      status: "closed",
    });
  } catch (error) {
    res.status(500).json({ error: "Internal server error" });
  }
});
```

---

## Troubleshooting

### Problem: Positions keep reappearing

**Root cause**: Reconciliation not running, or broker state not being fetched

**Solution**:
1. Check console for reconciliation errors
2. Verify `getBrokerPositions()` is returning fresh data from MT5
3. Check that reconciliation hook is initialized with `enabled: true`
4. Force reconcile manually: `reconciliation.forceReconcile()`

### Problem: "Closing" spinner never ends

**Root cause**: Backend didn't receive close confirmation from broker, or WebSocket not broadcasting update

**Solution**:
1. Manually trigger reconciliation: `reconciliation.forceReconcile()`
2. Check MT5 terminal: is position actually closed there?
3. Check backend logs for close request errors
4. If position is closed on MT5, manually call `reconciliation.markClosed(ticket, closePrice)`

### Problem: Position shows "Rejected" but should work

**Root cause**: Broker rejected close request (e.g., not enough margin, invalid position state)

**Solution**:
1. Check rejection reason in UI error message
2. Fix the issue (e.g., increase margin)
3. Click close again
4. If still failing, check MT5 terminal for position constraints

---

## Performance Tips

1. **Reduce poll interval if many pending positions**:
   ```typescript
   pollIntervalMs: getPendingPositions(positions).length > 0 ? 2000 : 5000
   ```

2. **Batch close operations**:
   ```typescript
   // Don't await each close individually
   const closePromises = positionsToClose.map((p) =>
     handleClosePosition(p.id)
   );
   await Promise.all(closePromises);
   ```

3. **Debounce rapid reconciliation calls**:
   ```typescript
   const reconcileDebounced = useCallback(
     debounce(() => reconciliation.forceReconcile(), 500),
     []
   );
   ```

---

## Monitoring & Analytics

Log reconciliation events for debugging:

```typescript
{
  onReconciliationError: (error) => {
    analytics.track("reconciliation_error", {
      error: error.message,
      timestamp: Date.now(),
    });
  },
}

// Log pending positions
setInterval(() => {
  const pending = getPendingPositions(positions);
  if (pending.length > 0) {
    analytics.track("pending_positions", {
      count: pending.length,
      tickets: pending.map((p) => p.ticket),
    });
  }
}, 10000);
```
