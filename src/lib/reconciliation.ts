/**
 * Position Reconciliation Engine
 * 
 * The broker (MT5) is the source of truth.
 * This module reconciles UI state with broker state.
 * 
 * Position Lifecycle:
 *   open → (user clicks close) → closing → (broker confirms) → closed
 *   open → (broker closes remotely) → closed
 *   closing → (broker rejects) → rejected
 */

export type PositionStatus = "open" | "closing" | "closed" | "rejected";

export interface Position {
  ticket: string | number;
  symbol: string;
  side: "buy" | "sell";
  volume: number;
  entryPrice: number;
  currentPrice?: number;
  pnl?: number;
  pnlPercent?: number;
  status: PositionStatus;
  openTime: number;
  closeTime?: number;
  closePrice?: number;
  reason?: string; // "user_close", "tp_hit", "sl_hit", "margin_call", etc.
  command_id?: string; // Pending close command ID
}

export interface PositionReconciliationResult {
  positions: Position[];
  changes: {
    opened: Position[];
    closed: Position[];
    statusChanged: { position: Position; oldStatus: PositionStatus }[];
    unchanged: Position[];
  };
}

/**
 * Compare broker positions with local positions.
 * Broker positions are source of truth.
 * 
 * Rules:
 * 1. If position exists in broker but not locally: it's open
 * 2. If position exists locally but not in broker: it's closed (mark as closed, don't delete)
 * 3. If position exists in both: update from broker, keep local status if "closing"
 * 4. If local status is "closing" and broker doesn't have it: mark as closed
 * 5. If local status is "closing" and broker still has it: keep as "closing" (waiting for confirmation)
 */
export function reconcilePositions(
  brokerPositions: Position[],
  localPositions: Position[]
): PositionReconciliationResult {
  const result: PositionReconciliationResult = {
    positions: [],
    changes: {
      opened: [],
      closed: [],
      statusChanged: [],
      unchanged: [],
    },
  };

  // Index local positions by ticket for quick lookup
  const localMap = new Map(localPositions.map((p) => [String(p.ticket), p]));
  const processedTickets = new Set<string>();

  // Process broker positions (these are source of truth)
  for (const brokerPos of brokerPositions) {
    const ticket = String(brokerPos.ticket);
    processedTickets.add(ticket);
    const localPos = localMap.get(ticket);

    if (!localPos) {
      // New position from broker
      const newPos: Position = {
        ...brokerPos,
        status: "open",
      };
      result.positions.push(newPos);
      result.changes.opened.push(newPos);
    } else {
      // Position exists in both: merge, broker data takes precedence
      const oldStatus = localPos.status;
      const mergedPos: Position = {
        ...brokerPos,
        // Keep local status if "closing" (waiting for confirmation)
        status: localPos.status === "closing" ? "closing" : "open",
        // Preserve command_id if still waiting for response
        command_id: localPos.command_id,
      };

      if (oldStatus !== mergedPos.status) {
        result.changes.statusChanged.push({ position: mergedPos, oldStatus });
      } else {
        result.changes.unchanged.push(mergedPos);
      }

      result.positions.push(mergedPos);
    }
  }

  // Process local positions not found in broker (they've been closed)
  for (const [ticket, localPos] of localMap) {
    if (!processedTickets.has(ticket)) {
      const closedPos: Position = {
        ...localPos,
        status: "closed",
        closeTime: Date.now(),
      };
      result.positions.push(closedPos);
      result.changes.closed.push(closedPos);

      if (localPos.status !== "closed" && localPos.status !== "closing") {
        result.changes.statusChanged.push({
          position: closedPos,
          oldStatus: localPos.status,
        });
      }
    }
  }

  return result;
}

/**
 * Validate reconciliation result for inconsistencies.
 * Returns true if reconciliation is valid, false if there are critical issues.
 */
export function isReconciliationValid(result: PositionReconciliationResult): boolean {
  // Check for duplicate tickets
  const tickets = new Set<string>();
  for (const pos of result.positions) {
    const ticket = String(pos.ticket);
    if (tickets.has(ticket)) {
      console.warn(`Reconciliation: Duplicate ticket found: ${ticket}`);
      return false;
    }
    tickets.add(ticket);
  }

  // Check for invalid status transitions
  for (const change of result.changes.statusChanged) {
    const { oldStatus, position } = change;
    const newStatus = position.status;

    // Valid transitions:
    // open -> closing, open -> closed, closing -> closed, closing -> rejected
    const validTransitions: Record<PositionStatus, PositionStatus[]> = {
      open: ["closing", "closed"],
      closing: ["closed", "rejected"],
      closed: [],
      rejected: [],
    };

    if (!validTransitions[oldStatus].includes(newStatus)) {
      console.warn(
        `Reconciliation: Invalid status transition: ${oldStatus} -> ${newStatus} (ticket: ${position.ticket})`
      );
      return false;
    }
  }

  return true;
}

/**
 * Create a close request for a position.
 * Marks position as "closing" locally; waits for broker confirmation.
 */
export function createClosePositionRequest(
  position: Position
): { commandId: string; updatedPosition: Position } {
  const commandId = `close-${position.ticket}-${Date.now()}`;
  const updatedPosition: Position = {
    ...position,
    status: "closing",
    command_id: commandId,
  };
  return { commandId, updatedPosition };
}

/**
 * Handle broker confirmation of a close request.
 * Marks position as "closed" after broker confirms.
 */
export function handleCloseConfirmation(
  position: Position,
  closePrice: number
): Position {
  return {
    ...position,
    status: "closed",
    closePrice,
    closeTime: Date.now(),
    command_id: undefined,
  };
}

/**
 * Handle broker rejection of a close request.
 */
export function handleCloseRejection(
  position: Position,
  reason: string
): Position {
  return {
    ...position,
    status: "rejected",
    reason,
    command_id: undefined,
  };
}

/**
 * Get positions that are waiting for broker confirmation.
 */
export function getPendingPositions(positions: Position[]): Position[] {
  return positions.filter((p) => p.status === "closing");
}

/**
 * Get active (open or closing) positions.
 */
export function getActivePositions(positions: Position[]): Position[] {
  return positions.filter((p) => p.status === "open" || p.status === "closing");
}

/**
 * Get closed positions (for history/logging).
 */
export function getClosedPositions(positions: Position[]): Position[] {
  return positions.filter((p) => p.status === "closed" || p.status === "rejected");
}
