/**
 * Reconciliation Status Display
 * 
 * Shows the state of broker reconciliation:
 * - Last reconciliation time
 * - Positions awaiting confirmation
 * - Reconciliation errors
 */

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertTriangle, CheckCircle2, Clock, Loader2, RefreshCw } from "lucide-react";

interface ReconciliationStatusProps {
  pendingCount: number;
  lastReconciliation: number | null;
  isReconciling?: boolean;
  error?: Error | null;
  onRefresh?: () => void;
}

export const ReconciliationStatus = ({
  pendingCount,
  lastReconciliation,
  isReconciling = false,
  error,
  onRefresh,
}: ReconciliationStatusProps) => {
  const [timeSinceSync, setTimeSinceSync] = useState<string>("never");

  useEffect(() => {
    if (!lastReconciliation) {
      setTimeSinceSync("never");
      return;
    }

    const updateTime = () => {
      const diff = Date.now() - lastReconciliation;
      const seconds = Math.floor(diff / 1000);
      const minutes = Math.floor(seconds / 60);
      const hours = Math.floor(minutes / 60);

      if (hours > 0) {
        setTimeSinceSync(`${hours}h ago`);
      } else if (minutes > 0) {
        setTimeSinceSync(`${minutes}m ago`);
      } else {
        setTimeSinceSync(`${seconds}s ago`);
      }
    };

    updateTime();
    const interval = setInterval(updateTime, 1000);

    return () => clearInterval(interval);
  }, [lastReconciliation]);

  return (
    <div className="space-y-2">
      {/* Reconciliation Status */}
      <div className="flex items-center justify-between p-3 bg-secondary/20 rounded-lg border border-border/50">
        <div className="flex items-center gap-2">
          {isReconciling ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin text-accent" />
              <span className="text-sm font-medium">Reconciling with broker...</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <div className="flex flex-col">
                <span className="text-sm font-medium">Synced with broker</span>
                <span className="text-xs text-muted-foreground">{timeSinceSync}</span>
              </div>
            </>
          )}
        </div>
        {onRefresh && (
          <button
            onClick={onRefresh}
            disabled={isReconciling}
            className="p-1 hover:bg-secondary/50 rounded disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <RefreshCw className={`w-4 h-4 ${isReconciling ? "animate-spin" : ""}`} />
          </button>
        )}
      </div>

      {/* Pending Positions */}
      {pendingCount > 0 && (
        <div className="flex items-center gap-2 p-3 bg-amber-500/10 rounded-lg border border-amber-500/30">
          <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
          <span className="text-sm font-medium text-amber-600">
            {pendingCount} {pendingCount === 1 ? "position" : "positions"} awaiting broker confirmation
          </span>
        </div>
      )}

      {/* Reconciliation Error */}
      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            <div className="flex flex-col gap-1">
              <span className="font-medium">Reconciliation error</span>
              <span className="text-xs">{error.message}</span>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {/* Status Legend */}
      <div className="grid grid-cols-3 gap-2 text-xs">
        <div className="flex items-center gap-1">
          <div className="w-2 h-2 rounded-full bg-emerald-600" />
          <span>Open</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="w-2 h-2 rounded-full bg-amber-600 animate-pulse" />
          <span>Closing</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="w-2 h-2 rounded-full bg-slate-400" />
          <span>Closed</span>
        </div>
      </div>
    </div>
  );
};
