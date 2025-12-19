/**
 * Position Reconciliation Engine Tests
 * 
 * Verifies that broker state is always authoritative and UI state
 * eventually converges to broker state.
 */

import {
  reconcilePositions,
  isReconciliationValid,
  createClosePositionRequest,
  handleCloseConfirmation,
  handleCloseRejection,
  getPendingPositions,
  getActivePositions,
  getClosedPositions,
  Position,
} from "./reconciliation";

describe("Position Reconciliation Engine", () => {
  // Helper to create test positions
  const createPos = (
    ticket: number,
    symbol: string = "EURUSD",
    side: "buy" | "sell" = "buy",
    status = "open" as const
  ): Position => ({
    ticket,
    symbol,
    side,
    volume: 1.0,
    entryPrice: 1.1000,
    currentPrice: 1.1050,
    status,
    openTime: Date.now(),
  });

  describe("reconcilePositions", () => {
    it("should preserve open positions found in both broker and local state", () => {
      const broker = [createPos(1)];
      const local = [createPos(1)];

      const result = reconcilePositions(broker, local);

      expect(result.positions).toHaveLength(1);
      expect(result.positions[0].ticket).toBe(1);
      expect(result.positions[0].status).toBe("open");
      expect(result.changes.unchanged).toHaveLength(1);
      expect(result.changes.opened).toHaveLength(0);
      expect(result.changes.closed).toHaveLength(0);
    });

    it("should add new positions from broker", () => {
      const broker = [createPos(1), createPos(2)];
      const local = [createPos(1)];

      const result = reconcilePositions(broker, local);

      expect(result.positions).toHaveLength(2);
      expect(result.changes.opened).toHaveLength(1);
      expect(result.changes.opened[0].ticket).toBe(2);
    });

    it("should mark positions as closed if they exist locally but not in broker", () => {
      const broker = [createPos(1)];
      const local = [createPos(1), createPos(2)];

      const result = reconcilePositions(broker, local);

      expect(result.positions).toHaveLength(2);
      const closedPos = result.positions.find((p) => p.ticket === 2);
      expect(closedPos?.status).toBe("closed");
      expect(closedPos?.closeTime).toBeDefined();
      expect(result.changes.closed).toHaveLength(1);
    });

    it("should keep local 'closing' status even when broker still has position", () => {
      const broker = [createPos(1)];
      const local = [createPos(1, "EURUSD", "buy", "closing" as const)];

      const result = reconcilePositions(broker, local);

      expect(result.positions[0].status).toBe("closing");
      expect(result.changes.statusChanged).toHaveLength(0); // No change in status
    });

    it("should transition 'closing' position to 'closed' when not in broker", () => {
      const broker: Position[] = [];
      const local = [createPos(1, "EURUSD", "buy", "closing" as const)];

      const result = reconcilePositions(broker, local);

      expect(result.positions[0].status).toBe("closed");
      expect(result.changes.closed).toHaveLength(1);
    });

    it("should handle empty broker state (all local positions closed)", () => {
      const broker: Position[] = [];
      const local = [createPos(1), createPos(2)];

      const result = reconcilePositions(broker, local);

      expect(result.positions).toHaveLength(2);
      expect(result.changes.closed).toHaveLength(2);
      expect(result.positions.every((p) => p.status === "closed")).toBe(true);
    });

    it("should handle empty local state (all broker positions new)", () => {
      const broker = [createPos(1), createPos(2)];
      const local: Position[] = [];

      const result = reconcilePositions(broker, local);

      expect(result.positions).toHaveLength(2);
      expect(result.changes.opened).toHaveLength(2);
      expect(result.positions.every((p) => p.status === "open")).toBe(true);
    });

    it("should update position data from broker (price, pnl, etc)", () => {
      const broker: Position[] = [
        {
          ...createPos(1),
          currentPrice: 1.1100, // Updated price
          pnl: 100,
          pnlPercent: 0.91,
        },
      ];
      const local = [createPos(1)]; // Old price

      const result = reconcilePositions(broker, local);

      expect(result.positions[0].currentPrice).toBe(1.1100);
      expect(result.positions[0].pnl).toBe(100);
    });

    it("should preserve command_id when position is in 'closing' state", () => {
      const broker = [createPos(1)];
      const local = [{ ...createPos(1, "EURUSD", "buy", "closing" as const), command_id: "close-123" }];

      const result = reconcilePositions(broker, local);

      expect(result.positions[0].command_id).toBe("close-123");
    });
  });

  describe("isReconciliationValid", () => {
    it("should return true for valid reconciliation", () => {
      const result = {
        positions: [createPos(1)],
        changes: {
          opened: [],
          closed: [],
          statusChanged: [],
          unchanged: [createPos(1)],
        },
      };

      expect(isReconciliationValid(result)).toBe(true);
    });

    it("should return false for duplicate tickets", () => {
      const result = {
        positions: [createPos(1), createPos(1)],
        changes: {
          opened: [],
          closed: [],
          statusChanged: [],
          unchanged: [],
        },
      };

      expect(isReconciliationValid(result)).toBe(false);
    });

    it("should return false for invalid status transition (open -> rejected)", () => {
      const pos = createPos(1, "EURUSD", "buy", "rejected" as const);
      const result = {
        positions: [pos],
        changes: {
          opened: [],
          closed: [],
          statusChanged: [{ position: pos, oldStatus: "open" as const }],
          unchanged: [],
        },
      };

      expect(isReconciliationValid(result)).toBe(false);
    });

    it("should allow open -> closing -> closed transitions", () => {
      const pos1 = { ...createPos(1), status: "closing" as const };
      const pos2 = { ...createPos(2), status: "closed" as const };
      const result = {
        positions: [pos1, pos2],
        changes: {
          opened: [],
          closed: [pos2],
          statusChanged: [
            { position: pos1, oldStatus: "open" as const },
            { position: pos2, oldStatus: "closing" as const },
          ],
          unchanged: [],
        },
      };

      expect(isReconciliationValid(result)).toBe(true);
    });
  });

  describe("createClosePositionRequest", () => {
    it("should mark position as 'closing' and generate command_id", () => {
      const pos = createPos(1);

      const { commandId, updatedPosition } = createClosePositionRequest(pos);

      expect(updatedPosition.status).toBe("closing");
      expect(updatedPosition.command_id).toBe(commandId);
      expect(commandId).toMatch(/^close-1-\d+$/);
    });

    it("should preserve original position data", () => {
      const pos = { ...createPos(1), pnl: 50 };

      const { updatedPosition } = createClosePositionRequest(pos);

      expect(updatedPosition.ticket).toBe(pos.ticket);
      expect(updatedPosition.symbol).toBe(pos.symbol);
      expect(updatedPosition.pnl).toBe(50);
    });
  });

  describe("handleCloseConfirmation", () => {
    it("should mark position as 'closed' with close price and time", () => {
      const pos = { ...createPos(1, "EURUSD", "buy", "closing" as const), command_id: "close-123" };

      const closed = handleCloseConfirmation(pos, 1.1100);

      expect(closed.status).toBe("closed");
      expect(closed.closePrice).toBe(1.1100);
      expect(closed.closeTime).toBeDefined();
      expect(closed.command_id).toBeUndefined();
    });
  });

  describe("handleCloseRejection", () => {
    it("should mark position as 'rejected' with reason and clear command_id", () => {
      const pos = { ...createPos(1, "EURUSD", "buy", "closing" as const), command_id: "close-123" };

      const rejected = handleCloseRejection(pos, "Insufficient margin");

      expect(rejected.status).toBe("rejected");
      expect(rejected.reason).toBe("Insufficient margin");
      expect(rejected.command_id).toBeUndefined();
    });
  });

  describe("getPendingPositions", () => {
    it("should return only positions with 'closing' status", () => {
      const positions = [
        createPos(1, "EURUSD", "buy", "open" as const),
        createPos(2, "EURUSD", "buy", "closing" as const),
        createPos(3, "EURUSD", "buy", "closed" as const),
      ];

      const pending = getPendingPositions(positions);

      expect(pending).toHaveLength(1);
      expect(pending[0].ticket).toBe(2);
    });

    it("should return empty array if no pending positions", () => {
      const positions = [createPos(1), createPos(2)];

      const pending = getPendingPositions(positions);

      expect(pending).toHaveLength(0);
    });
  });

  describe("getActivePositions", () => {
    it("should return positions with 'open' or 'closing' status", () => {
      const positions = [
        createPos(1, "EURUSD", "buy", "open" as const),
        createPos(2, "EURUSD", "buy", "closing" as const),
        createPos(3, "EURUSD", "buy", "closed" as const),
      ];

      const active = getActivePositions(positions);

      expect(active).toHaveLength(2);
      expect(active.map((p) => p.ticket).sort()).toEqual([1, 2]);
    });
  });

  describe("getClosedPositions", () => {
    it("should return positions with 'closed' or 'rejected' status", () => {
      const positions = [
        createPos(1, "EURUSD", "buy", "open" as const),
        createPos(2, "EURUSD", "buy", "closed" as const),
        createPos(3, "EURUSD", "buy", "rejected" as const),
      ];

      const closed = getClosedPositions(positions);

      expect(closed).toHaveLength(2);
      expect(closed.map((p) => p.ticket).sort()).toEqual([2, 3]);
    });
  });

  describe("Real-world scenario: Ghost trade resolution", () => {
    it("should resolve UI showing closed trade that broker no longer has", () => {
      // Scenario: User clicked close, UI removed it, but broker still had it
      // Backend reconnects and reconciles
      const broker: Position[] = []; // Broker confirmed close
      const local = [
        {
          ...createPos(1),
          status: "closing" as const,
          command_id: "close-456",
        },
      ];

      const result = reconcilePositions(broker, local);

      expect(result.positions[0].status).toBe("closed");
      expect(result.changes.closed).toHaveLength(1);
    });

    it("should resolve UI thinking trade is closed when broker still has it", () => {
      // Scenario: Backend error, close request failed silently, but UI thought it was closed
      const broker = [createPos(1)];
      const local = [{ ...createPos(1), status: "closed" as const }];

      const result = reconcilePositions(broker, local);

      // Broker says it's open, so it's open
      expect(result.positions[0].status).toBe("open");
      expect(result.changes.statusChanged).toHaveLength(1);
    });

    it("should handle multiple concurrent operations", () => {
      const broker = [
        createPos(1, "EURUSD"),
        createPos(2, "GBPUSD"),
        // Position 3 was closed by broker
      ];

      const local = [
        { ...createPos(1), status: "open" as const },
        { ...createPos(2), status: "closing" as const, command_id: "close-789" },
        { ...createPos(3), status: "closing" as const }, // Waiting for close, but broker already closed it
      ];

      const result = reconcilePositions(broker, local);

      expect(result.positions).toHaveLength(3);
      expect(result.positions.find((p) => p.ticket === 1)?.status).toBe("open");
      expect(result.positions.find((p) => p.ticket === 2)?.status).toBe("closing");
      expect(result.positions.find((p) => p.ticket === 3)?.status).toBe("closed");

      expect(isReconciliationValid(result)).toBe(true);
    });
  });
});
