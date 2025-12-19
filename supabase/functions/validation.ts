import { z } from "https://deno.land/x/zod@v3.22.4/index.ts";

// ============================================================
// Validation Schemas & Errors
// ============================================================

export class ValidationError extends Error {
  constructor(
    public fieldErrors: Record<string, string[]>,
    message = "Validation failed"
  ) {
    super(message);
    this.name = "ValidationError";
  }
}

// ============================================================
// Broker Schemas
// ============================================================

const ALLOWED_BROKER_TYPES = [
  "mt5",
  "binance",
  "bybit",
  "okx",
  "deriv",
  "ctrader",
] as const;

export const BrokerMetadataSchema = z.object({
  user_id: z.string().uuid("Invalid user_id format"),
  name: z.string().min(1, "Broker name is required").max(100),
  type: z.enum(ALLOWED_BROKER_TYPES, {
    errorMap: () => ({
      message: `Broker type must be one of: ${ALLOWED_BROKER_TYPES.join(", ")}`,
    }),
  }),
  account_id: z.string().min(1, "Account ID is required").max(100),
  server: z.string().optional().default(""),
  is_demo: z.boolean().default(false),
  balance: z.number().nonnegative().optional().default(0),
  currency: z.string().length(3).optional().default("USD"),
});

export type BrokerMetadata = z.infer<typeof BrokerMetadataSchema>;

export const BrokerConfigSchema = z.object({
  user_id: z.string().uuid(),
  broker_id: z.string().uuid().optional(),
  name: z.string().min(1),
  type: z.enum(ALLOWED_BROKER_TYPES),
  account_id: z.string().min(1),
  server: z.string().optional().default(""),
  is_demo: z.boolean().default(false),
  login: z.string().optional(), // MT5/cTrader login (same as account_id usually)
  secret_id: z.string().optional(), // Encrypted secret stored server-side; apiSecret must NOT be sent
  apiSecret: z.string().optional(), // DEPRECATED: reject if present
  testnet: z.boolean().optional().default(false),
});

export type BrokerConfig = z.infer<typeof BrokerConfigSchema>;

// ============================================================
// Order Schemas
// ============================================================

const ORDER_TYPES = ["market", "limit", "stop", "stop_limit"] as const;
const ORDER_SIDES = ["buy", "sell"] as const;

export const OrderInputSchema = z.object({
  user_id: z.string().uuid("Invalid user_id"),
  broker_id: z.string().uuid("Invalid broker_id"),
  symbol: z
    .string()
    .min(2, "Symbol must be at least 2 characters")
    .max(20, "Symbol is too long")
    .transform((s) => s.toUpperCase()),
  type: z.enum(ORDER_TYPES, {
    errorMap: () => ({
      message: `Order type must be one of: ${ORDER_TYPES.join(", ")}`,
    }),
  }),
  side: z.enum(ORDER_SIDES, {
    errorMap: () => ({
      message: `Side must be 'buy' or 'sell'`,
    }),
  }),
  volume: z
    .number()
    .positive("Volume must be positive")
    .min(0.01, "Minimum volume is 0.01")
    .max(1000, "Maximum volume is 1000"),
  price: z.number().positive("Price must be positive").optional(),
  stopLoss: z
    .number()
    .optional()
    .refine(
      (sl) =>
        sl === undefined ||
        (Number.isFinite(sl) && Math.abs(sl) < 1000000),
      "Stop-loss out of range"
    ),
  takeProfit: z
    .number()
    .optional()
    .refine(
      (tp) =>
        tp === undefined ||
        (Number.isFinite(tp) && Math.abs(tp) < 1000000),
      "Take-profit out of range"
    ),
  comment: z.string().max(255).optional().default(""),
});

export type OrderInput = z.infer<typeof OrderInputSchema>;

// ============================================================
// Validation Functions
// ============================================================

/**
 * Validate broker metadata (before storing in DB).
 */
export function validateBrokerMetadata(data: unknown): BrokerMetadata {
  try {
    return BrokerMetadataSchema.parse(data);
  } catch (error) {
    if (error instanceof z.ZodError) {
      const fieldErrors: Record<string, string[]> = {};
      error.errors.forEach((err) => {
        const path = err.path.join(".");
        if (!fieldErrors[path]) fieldErrors[path] = [];
        fieldErrors[path].push(err.message);
      });
      throw new ValidationError(fieldErrors, "Broker metadata validation failed");
    }
    throw error;
  }
}

/**
 * Validate broker config for adapter.
 * Rejects plaintext apiSecret; requires secret_id for exchange adapters.
 */
export function validateBrokerConfig(
  data: unknown,
  brokerType?: string
): BrokerConfig {
  try {
    const config = BrokerConfigSchema.parse(data);

    // Reject plaintext apiSecret
    if ("apiSecret" in (data as any) && (data as any).apiSecret) {
      throw new ValidationError(
        { apiSecret: ["Plaintext secrets are not allowed. Use secret_id instead."] },
        "Broker config validation failed"
      );
    }

    // For exchange adapters, require secret_id or reject
    const exchangeAdapters = ["binance", "bybit", "okx"];
    const type = brokerType || config.type;
    if (exchangeAdapters.includes(type) && !config.secret_id) {
      throw new ValidationError(
        { secret_id: [`${type} adapter requires secret_id`] },
        "Broker config validation failed"
      );
    }

    return config;
  } catch (error) {
    if (error instanceof ValidationError) {
      throw error;
    }
    if (error instanceof z.ZodError) {
      const fieldErrors: Record<string, string[]> = {};
      error.errors.forEach((err) => {
        const path = err.path.join(".");
        if (!fieldErrors[path]) fieldErrors[path] = [];
        fieldErrors[path].push(err.message);
      });
      throw new ValidationError(fieldErrors, "Broker config validation failed");
    }
    throw error;
  }
}

/**
 * Validate order input.
 * Enforces sanity checks on price/volume/SL/TP.
 */
export function validateOrderInput(data: unknown): OrderInput {
  try {
    const order = OrderInputSchema.parse(data);

    // For limit orders, price is required
    if (order.type === "limit" && !order.price) {
      throw new ValidationError(
        { price: ["Price is required for limit orders"] },
        "Order validation failed"
      );
    }

    // SL and TP should not be equal
    if (order.stopLoss && order.takeProfit && order.stopLoss === order.takeProfit) {
      throw new ValidationError(
        { stopLoss: ["Stop-loss and take-profit cannot be equal"] },
        "Order validation failed"
      );
    }

    // For buy, SL should be < entry, TP should be > entry
    // For sell, SL should be > entry, TP should be < entry
    if (order.price) {
      if (order.side === "buy") {
        if (order.stopLoss && order.stopLoss >= order.price) {
          throw new ValidationError(
            { stopLoss: ["Stop-loss must be below entry price for buy orders"] },
            "Order validation failed"
          );
        }
        if (order.takeProfit && order.takeProfit <= order.price) {
          throw new ValidationError(
            { takeProfit: ["Take-profit must be above entry price for buy orders"] },
            "Order validation failed"
          );
        }
      } else {
        if (order.stopLoss && order.stopLoss <= order.price) {
          throw new ValidationError(
            { stopLoss: ["Stop-loss must be above entry price for sell orders"] },
            "Order validation failed"
          );
        }
        if (order.takeProfit && order.takeProfit >= order.price) {
          throw new ValidationError(
            { takeProfit: ["Take-profit must be below entry price for sell orders"] },
            "Order validation failed"
          );
        }
      }
    }

    return order;
  } catch (error) {
    if (error instanceof ValidationError) {
      throw error;
    }
    if (error instanceof z.ZodError) {
      const fieldErrors: Record<string, string[]> = {};
      error.errors.forEach((err) => {
        const path = err.path.join(".");
        if (!fieldErrors[path]) fieldErrors[path] = [];
        fieldErrors[path].push(err.message);
      });
      throw new ValidationError(fieldErrors, "Order validation failed");
    }
    throw error;
  }
}

/**
 * Validate that a user owns a broker record (authorization check).
 */
export function validateBrokerOwnership(
  userId: string,
  brokerId: string,
  brokerUserId: string
): void {
  if (userId !== brokerUserId) {
    throw new ValidationError(
      { broker_id: ["Broker does not belong to this user"] },
      "Authorization failed"
    );
  }
}
