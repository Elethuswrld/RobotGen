# Architecture Diagrams

## Position Reconciliation Flow

### High-Level View

```
┌─────────────────────────────────────────────────────────────────────┐
│                         BROKER (MT5)                                 │
│                    (SOURCE OF TRUTH)                                 │
│                                                                       │
│  Position #123: EURUSD BUY 1.0 @ 1.1000                             │
│  Position #456: GBPUSD SELL 2.0 @ 1.2500                            │
│  [Position #789 CLOSED - no longer in broker]                       │
└──────────────────────────────┬──────────────────────────────────────┘
                               │
                    (poll every 5 seconds)
                               │
        ┌──────────────────────┴──────────────────────┐
        │                                             │
        ▼                                             ▼
┌─────────────────────┐                   ┌──────────────────────┐
│  Backend Service    │                   │  WebSocket Channel   │
│  (getPositions)     │                   │  (real-time updates) │
└──────────┬──────────┘                   └──────────┬───────────┘
           │                                         │
           └─────────────────┬───────────────────────┘
                             │
                    ┌────────▼──────────┐
                    │ reconcilePositions│
                    │  (algorithm)      │
                    │                   │
                    │ Compare:          │
                    │ - Broker positions│
                    │ - Local positions │
                    │                   │
                    │ Apply rules:      │
                    │ - Broker is TRUE  │
                    │ - Keep "closing"  │
                    │ - Mark "closed"   │
                    └────────┬──────────┘
                             │
                    ┌────────▼──────────┐
                    │ useTradingReconcil│
                    │ iation Hook       │
                    │                   │
                    │ State management  │
                    │ Event handlers    │
                    │ Polling logic     │
                    └────────┬──────────┘
                             │
                    ┌────────▼──────────┐
                    │  UI Components    │
                    │                   │
                    │ PositionsTable    │
                    │ - Status column   │
                    │ - Visual indicator│
                    │                   │
                    │ ReconciliationStat│
                    │ - Sync time       │
                    │ - Pending count   │
                    └───────────────────┘
```

---

## Position Lifecycle State Machine

### Simple View (User closes position)

```
START
  │
  ├─► Status: "open" (green ●)
  │   User can close, modify SL/TP
  │
  ├─► User clicks "Close" button
  │   System: markClosing(ticket)
  │
  ├─► Status: "closing" (amber ◐ spinning)
  │   Backend sends close request to MT5
  │   UI disables close button
  │
  ├─► Backend waits for broker response
  │
  ├─┬─────────────────┬──────────────┐
  │ │                 │              │
  │ │ (broker         │ (broker      │
  │ │  confirms)      │  rejects)    │
  │ │                 │              │
  │ ▼                 ▼              │
  │ markClosed()    markRejected()  │
  │ │                │               │
  │ ▼                ▼               │
  │ Status:          Status:         │
  │ "closed"         "rejected"      │
  │ (checkmark ✓)    (error ✗)       │
  │                                  │
  └──────────────────────────────────┘
```

### Complex View (All scenarios)

```
                    ┌──────────────────────────────────────┐
                    │   Position Created                    │
                    │   (from MT5)                         │
                    └───────────────┬──────────────────────┘
                                    │
                                    ▼
                          ┌─────────────────┐
                          │  Status: open   │  ◄─── User/Algo owns position
                          │  (green ●)      │       Can trade normally
                          └────────┬────────┘
                                   │
                        ┌──────────┴──────────┐
                        │                     │
               User/Algo closes        Broker closes externally
               (stop loss/TP)          (margin call / disconnect)
                        │                     │
                        ▼                     ▼
              ┌─────────────────┐   ┌─────────────────────┐
              │ Status: closing │   │ Status: closed      │
              │ (amber ◐)       │   │ (grey -)            │
              │                 │   │                     │
              │ System marks    │   │ Broker already      │
              │ as awaiting     │   │ closed it; we just  │
              │ confirmation    │   │ mark it in UI       │
              │                 │   │                     │
              └────────┬────────┘   └─────────────────────┘
                       │
         ┌─────────────┴─────────────┐
         │                           │
    Broker                       Broker
    confirms                     rejects
    close                        close
         │                           │
         ▼                           ▼
    ┌─────────────────┐   ┌─────────────────────┐
    │ Status: closed  │   │ Status: rejected    │
    │ (checkmark ✓)   │   │ (error icon ✗)      │
    │                 │   │                     │
    │ Position removed│   │ Position reverts    │
    │ from active list│   │ to "open"           │
    │                 │   │ Error shown to user │
    │                 │   │ User can retry      │
    └─────────────────┘   └─────────────────────┘
         │                           │
         └─────────────┬─────────────┘
                       │
              (can be archived
               or logged)
```

---

## Reconciliation Algorithm Flow

```
FUNCTION reconcilePositions(brokerPositions, localPositions):

  1. Create empty result list
  2. Create empty change tracker
  
  3. FOR each position in brokerPositions:
     │
     ├─ ticket = position.ticket
     ├─ IF position NOT in localPositions:
     │  │  # Position newly opened by broker
     │  └─ ADD to result with status="open"
     │     LOG: "position opened"
     │
     └─ ELSE (position IN local):
        ├─ IF local.status == "closing":
        │  │  # Still waiting for confirmation
        │  └─ KEEP status as "closing"
        │
        └─ ELSE:
           └─ SET status to "open"
           
        └─ MERGE broker data into local
           (update prices, pnl, etc)
  
  4. FOR each position in localPositions NOT in brokerPositions:
     │
     ├─ # Broker no longer has this position
     ├─ # So it must be closed
     │
     └─ SET status="closed"
        SET closeTime=now()
        LOG: "position closed by broker"
  
  5. VALIDATE result:
     ├─ Check for duplicate tickets ✗
     └─ Check for invalid status transitions ✗
  
  6. RETURN result:
     ├─ positions: [list of merged positions]
     └─ changes: {opened: [], closed: [], statusChanged: []}
```

---

## Data Flow: User Closes Position

### Detailed Timeline

```
T=0ms   ┌─ User clicks "Close" button on position #123
        │
T=1ms   ├─ Frontend: onClosePosition(ticket=123)
        │
T=2ms   ├─ Frontend: markClosing(123)
        │         └─ Local state: positions[0].status = "closing"
        │         └─ Local state: positions[0].commandId = "close-123-12345"
        │
T=3ms   ├─ UI re-renders: position shows "Closing ◐"
        │                 close button disabled
        │
T=5ms   ├─ Frontend: POST /api/positions/123/close
        │           body: { command_id: "close-123-12345" }
        │
T=10ms  ├─ Network latency
        │
T+50ms  ├─ Backend receives request
        │  └─ Validates request
        │  └─ Fetches user's session
        │  └─ Checks broker secret (encrypted, fetches via RPC)
        │
T+55ms  ├─ Backend: calls MT5 adapter
        │
T+60ms  ├─ MT5 processes close request
        │  └─ Sends order to exchange
        │
T+100ms ├─ MT5 receives confirmation
        │  └─ Position removed from MT5 positions list
        │
T+105ms ├─ Backend: receives MT5 response
        │  └─ Broadcasts "position_update" via WebSocket
        │  └─ Returns 200 OK to frontend
        │
T+110ms ├─ Frontend: receives 200 response
        │  └─ markClosed(123, closePrice=1.1050)
        │  └─ Local state: positions[0].status = "closed"
        │
T+115ms ├─ UI re-renders: position shows "Closed ✓"
        │                 removed from active list (if desired)
        │
T+5000ms├─ Next reconciliation poll (periodic)
        │  └─ Queries broker for positions
        │  └─ Compares with local state
        │  └─ Confirms position #123 not in broker
        │  └─ Final state confirmed: "closed"
        │
END     └─ Position history logged

Timeline: 5.115 seconds total
          (5 seconds + network latency + polling)
```

---

## Integration Points

### 1. Position Update from WebSocket

```
WebSocket event received:
┌─────────────────────────────────────────┐
│ {                                        │
│   event: "position_update"               │
│   positions: [                           │
│     { ticket: 123, symbol: "EURUSD", ... │
│     { ticket: 456, symbol: "GBPUSD", ... │
│   ]                                      │
│ }                                        │
└──────────────┬──────────────────────────┘
               │
               ▼
         reconcilePositions(
           brokerPositions: event.positions,
           localPositions: current state
         )
               │
               ▼
        ┌─────────────────┐
        │ Validates result│
        │ (no duplicates, │
        │  valid trans)   │
        └────────┬────────┘
                 │
                 ▼ (if valid)
          setPositions(result)
```

### 2. Close Position Handler

```
User clicks "Close":
┌──────────────┐
│ onClose()    │
└────────┬─────┘
         │
         ▼
┌──────────────────────────────┐
│ markClosing(ticket)          │
│ - Update state: "closing"    │
│ - Generate commandId         │
│ - Re-render: show spinner    │
└────────┬─────────────────────┘
         │
         ▼
┌──────────────────────────────┐
│ POST /api/positions/{id}/close
│ - Send command_id            │
│ - Wait for response           │
└────────┬─────────────────────┘
         │
    ┌────┴─────┐
    │           │
   2xx        4xx/5xx
    │           │
    ▼           ▼
markClosed() markRejected()
    │           │
    └─┬─────────┘
      │
      ▼
 UI re-renders
 Status updated
```

### 3. Reconciliation Loop

```
useEffect(() => {
  const timer = setInterval(async () => {
    // Every 5 seconds (if pending positions exist)
    
    const pending = getPendingPositions(positions);
    if (pending.length > 0) {
      
      // Query broker for fresh state
      const brokerPos = await getBrokerPositions();
      
      // Reconcile
      const result = reconcilePositions(brokerPos, positions);
      
      // Update if valid
      if (isReconciliationValid(result)) {
        setPositions(result.positions);
      }
    }
  }, 5000);
  
  return () => clearInterval(timer);
}, [positions]);
```

---

## Error Handling Flow

```
Close request fails:

POST /api/positions/123/close
         │
         ▼
    ┌────────────────┐
    │ Error response │
    │ 400 Bad Request│
    │ "Insufficient  │
    │  margin"       │
    └────────┬───────┘
             │
             ▼
    ┌────────────────────────────┐
    │ Frontend catches error      │
    │ markRejected(123,           │
    │   "Insufficient margin")    │
    └────────┬───────────────────┘
             │
             ▼
    ┌────────────────────────────┐
    │ Local state updated:        │
    │ status = "rejected"         │
    │ reason = "Insufficient mg"  │
    │ commandId cleared           │
    └────────┬───────────────────┘
             │
             ▼
    ┌────────────────────────────┐
    │ UI shows:                   │
    │ Position: "Rejected ✗"      │
    │ Error msg: "Insufficient..." │
    │ Close button: re-enabled    │
    └────────┬───────────────────┘
             │
             ▼
    ┌────────────────────────────┐
    │ User can:                   │
    │ - Increase margin           │
    │ - Retry close               │
    │ - Or modify position        │
    └────────────────────────────┘
```

---

## Network Disconnect/Reconnect

```
Normal operation:
┌─────────────┐
│ Connected   │
│ Synced      │
└──────┬──────┘
       │
       │ Network down
       ▼
┌─────────────────────────┐
│ Disconnected            │
│ - Can't sync            │
│ - UI shows error        │
│ - Pending positions     │
│   stay in "closing" for │
│   up to 30 seconds      │
└──────┬──────────────────┘
       │
       │ Network restored
       ▼
┌──────────────────────────┐
│ Reconnecting             │
│ - forceReconcile()       │
│   triggered immediately  │
│ - Query broker for       │
│   fresh positions        │
└──────┬───────────────────┘
       │
       ▼
┌──────────────────────────┐
│ reconcilePositions()     │
│ - Broker state vs local  │
│ - Resolve discrepancies  │
│ - Apply broker authority │
└──────┬───────────────────┘
       │
       ▼
┌──────────────────────────┐
│ UI updated               │
│ - All positions synced   │
│ - Back to "Connected"    │
└──────────────────────────┘
```

---

This architecture ensures your robot **never loses sync** with the broker.

Broker is source of truth. UI is a projection. Position reconciliation makes it real.
