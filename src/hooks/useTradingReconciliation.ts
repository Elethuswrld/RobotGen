/**
 * useTradingReconciliation Hook
 * 
 * Handles real-time reconciliation with broker.
 * Ensures UI always reflects actual broker state.
 * 
 * Reconciliation happens:
 * 1. On mount (sync with broker)
 * 2. On every position update from websocket
 * 3. Periodically (5s poll for critical reconciliation)
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  reconcilePositions,
  isReconciliationValid,
  getPendingPositions,
  Position as ReconcilationPosition,
  PositionReconciliationResult,
} from "@/lib/reconciliation";
import { PositionWithReconciliation } from "@/types/trading";

interface UseReconciliationOptions {
  enabled?: boolean;
  pollIntervalMs?: number;
  onReconciliationError?: (error: Error) => void;
}

interface UseReconciliationReturn {
  positions: PositionWithReconciliation[];
  pendingCount: number;
  lastReconciliation: number | null;
  forceReconcile: () => Promise<void>;
  markClosing: (ticket: number | string) => void;
  markClosed: (ticket: number | string, closePrice: number) => void;
  markRejected: (ticket: number | string, reason: string) => void;
}

export function useTradingReconciliation(
  getBrokerPositions: () => Promise<ReconcilationPosition[]>,
  options: UseReconciliationOptions = {}
): UseReconciliationReturn {
  const {
    enabled = true,
    pollIntervalMs = 5000,
    onReconciliationError,
  } = options;

  const [positions, setPositions] = useState<PositionWithReconciliation[]>([]);
  const [lastReconciliation, setLastReconciliation] = useState<number | null>(null);
  const pollIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const pendingPositionsRef = useRef<Map<string | number, string>>(new Map()); // ticket -> commandId

  /**
   * Reconcile local state with broker.
   * Broker is source of truth.
   */
  const reconcile = useCallback(
    async (brokerPositions: ReconcilationPosition[]) => {
      try {
        // Convert current UI positions to reconciliation format
        const localReconciliationFormat = positions.map((p) => ({
          ticket: p.ticket,
          symbol: p.symbol,
          side: p.side,
          volume: p.volume,
          entryPrice: p.openPrice,
          currentPrice: p.currentPrice,
          pnl: p.profit,
          status: p.status,
          openTime: p.openTime,
          closeTime: p.closeTime,
          closePrice: p.closePrice,
          command_id: p.commandId,
        } as ReconcilationPosition));

        // Run reconciliation algorithm
        const result = reconcilePositions(brokerPositions, localReconciliationFormat);

        // Validate result
        if (!isReconciliationValid(result)) {
          throw new Error("Reconciliation produced invalid state");
        }

        // Convert back to UI format
        const reconciled = result.positions.map((rp) => ({
          id: String(rp.ticket),
          ticket: rp.ticket,
          symbol: rp.symbol,
          side: rp.side,
          volume: rp.volume,
          openPrice: rp.entryPrice,
          currentPrice: rp.currentPrice || rp.entryPrice,
          sl: 0, // TODO: get from broker
          tp: 0, // TODO: get from broker
          profit: rp.pnl || 0,
          openTime: rp.openTime,
          closeTime: rp.closeTime,
          closePrice: rp.closePrice,
          status: rp.status as any,
          reason: rp.reason,
          commandId: rp.command_id,
        } as PositionWithReconciliation));

        setPositions(reconciled);
        setLastReconciliation(Date.now());

        // Log reconciliation changes for debugging
        if (result.changes.opened.length > 0) {
          console.log("[Reconciliation] Opened:", result.changes.opened.length);
        }
        if (result.changes.closed.length > 0) {
          console.log("[Reconciliation] Closed:", result.changes.closed.length);
        }
        if (result.changes.statusChanged.length > 0) {
          console.log("[Reconciliation] Status changes:", result.changes.statusChanged.length);
        }
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        console.error("[Reconciliation] Error:", err);
        onReconciliationError?.(err);
      }
    },
    [positions, onReconciliationError]
  );

  /**
   * Force immediate reconciliation with broker.
   */
  const forceReconcile = useCallback(async () => {
    if (!enabled) return;

    try {
      const brokerPositions = await getBrokerPositions();
      await reconcile(brokerPositions);
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      console.error("[Reconciliation] Force reconcile failed:", err);
      onReconciliationError?.(err);
    }
  }, [enabled, getBrokerPositions, reconcile, onReconciliationError]);

  /**
   * Mark position as "closing" locally.
   * Will be confirmed by broker reconciliation.
   */
  const markClosing = useCallback((ticket: number | string) => {
    setPositions((prev) =>
      prev.map((p) =>
        p.ticket === ticket
          ? {
              ...p,
              status: "closing" as const,
              commandId: `close-${ticket}-${Date.now()}`,
            }
          : p
      )
    );
  }, []);

  /**
   * Mark position as "closed" (after broker confirmation).
   */
  const markClosed = useCallback((ticket: number | string, closePrice: number) => {
    setPositions((prev) =>
      prev.map((p) =>
        p.ticket === ticket
          ? {
              ...p,
              status: "closed" as const,
              closePrice,
              closeTime: Date.now(),
              commandId: undefined,
            }
          : p
      )
    );
  }, []);

  /**
   * Mark position as "rejected" (close request failed).
   */
  const markRejected = useCallback((ticket: number | string, reason: string) => {
    setPositions((prev) =>
      prev.map((p) =>
        p.ticket === ticket
          ? {
              ...p,
              status: "rejected" as const,
              reason,
              commandId: undefined,
            }
          : p
      )
    );
  }, []);

  /**
   * Initial reconciliation on mount.
   */
  useEffect(() => {
    if (!enabled) return;

    forceReconcile();
  }, [enabled, forceReconcile]);

  /**
   * Periodic reconciliation poll.
   */
  useEffect(() => {
    if (!enabled) return;

    pollIntervalRef.current = setInterval(async () => {
      const pending = getPendingPositions(
        positions.map((p) => ({
          ticket: p.ticket,
          symbol: p.symbol,
          side: p.side,
          volume: p.volume,
          entryPrice: p.openPrice,
          currentPrice: p.currentPrice,
          pnl: p.profit,
          status: p.status,
          openTime: p.openTime,
          closeTime: p.closeTime,
          closePrice: p.closePrice,
          command_id: p.commandId,
        } as ReconcilationPosition))
      );

      // If there are pending operations, prioritize reconciliation
      if (pending.length > 0) {
        console.log(`[Reconciliation] ${pending.length} positions pending, reconciling...`);
        await forceReconcile();
      }
    }, pollIntervalMs);

    return () => {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
      }
    };
  }, [enabled, positions, pollIntervalMs, forceReconcile]);

  const pendingCount = positions.filter((p) => p.status === "closing").length;

  return {
    positions,
    pendingCount,
    lastReconciliation,
    forceReconcile,
    markClosing,
    markClosed,
    markRejected,
  };
}
