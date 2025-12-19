import {
  validateBrokerMetadata,
  validateBrokerConfig,
  validateOrderInput,
  validateBrokerOwnership,
  ValidationError,
  BrokerMetadataSchema,
  OrderInputSchema,
} from "./validation";

// Test: Broker Metadata Validation
test("validateBrokerMetadata: valid input", () => {
  const valid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    name: "My MT5 Account",
    type: "mt5",
    account_id: "123456",
  };
  const result = validateBrokerMetadata(valid);
  expect(result.name).toBe("My MT5 Account");
  expect(result.type).toBe("mt5");
});

test("validateBrokerMetadata: missing required field", () => {
  const invalid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    name: "My MT5 Account",
    // missing type
  };
  expect(() => validateBrokerMetadata(invalid)).toThrow(ValidationError);
});

test("validateBrokerMetadata: invalid broker type", () => {
  const invalid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    name: "My MT5 Account",
    type: "invalid_broker",
    account_id: "123456",
  };
  expect(() => validateBrokerMetadata(invalid)).toThrow(ValidationError);
});

test("validateBrokerMetadata: invalid UUID", () => {
  const invalid = {
    user_id: "not-a-uuid",
    name: "My MT5 Account",
    type: "mt5",
    account_id: "123456",
  };
  expect(() => validateBrokerMetadata(invalid)).toThrow(ValidationError);
});

// Test: Broker Config Validation
test("validateBrokerConfig: valid config", () => {
  const valid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    type: "mt5",
    account_id: "123456",
    name: "MT5",
  };
  const result = validateBrokerConfig(valid);
  expect(result.type).toBe("mt5");
});

test("validateBrokerConfig: reject plaintext apiSecret", () => {
  const invalid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    type: "binance",
    account_id: "key123",
    name: "Binance",
    apiSecret: "my-secret-key",
  };
  const error = expect(() => validateBrokerConfig(invalid)).toThrow(ValidationError);
  try {
    validateBrokerConfig(invalid);
  } catch (e) {
    if (e instanceof ValidationError) {
      expect(e.fieldErrors.apiSecret[0]).toContain("Plaintext secrets are not allowed");
    }
  }
});

test("validateBrokerConfig: exchange adapter requires secret_id", () => {
  const invalid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    type: "binance",
    account_id: "key123",
    name: "Binance",
    // missing secret_id
  };
  expect(() => validateBrokerConfig(invalid)).toThrow(ValidationError);
});

test("validateBrokerConfig: MT5 does not require secret_id", () => {
  const valid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    type: "mt5",
    account_id: "123456",
    name: "MT5",
  };
  const result = validateBrokerConfig(valid);
  expect(result.type).toBe("mt5");
});

// Test: Order Input Validation
test("validateOrderInput: valid market order", () => {
  const valid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    broker_id: "123e4567-e89b-12d3-a456-426614174001",
    symbol: "eurusd",
    type: "market",
    side: "buy",
    volume: 0.1,
  };
  const result = validateOrderInput(valid);
  expect(result.symbol).toBe("EURUSD");
  expect(result.side).toBe("buy");
});

test("validateOrderInput: limit order requires price", () => {
  const invalid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    broker_id: "123e4567-e89b-12d3-a456-426614174001",
    symbol: "eurusd",
    type: "limit",
    side: "buy",
    volume: 0.1,
    // missing price
  };
  expect(() => validateOrderInput(invalid)).toThrow(ValidationError);
});

test("validateOrderInput: volume must be positive", () => {
  const invalid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    broker_id: "123e4567-e89b-12d3-a456-426614174001",
    symbol: "eurusd",
    type: "market",
    side: "buy",
    volume: -0.1,
  };
  expect(() => validateOrderInput(invalid)).toThrow(ValidationError);
});

test("validateOrderInput: SL and TP cannot be equal", () => {
  const invalid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    broker_id: "123e4567-e89b-12d3-a456-426614174001",
    symbol: "eurusd",
    type: "market",
    side: "buy",
    volume: 0.1,
    stopLoss: 1.0,
    takeProfit: 1.0,
  };
  expect(() => validateOrderInput(invalid)).toThrow(ValidationError);
});

test("validateOrderInput: buy SL must be below entry", () => {
  const invalid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    broker_id: "123e4567-e89b-12d3-a456-426614174001",
    symbol: "eurusd",
    type: "limit",
    side: "buy",
    volume: 0.1,
    price: 1.1,
    stopLoss: 1.2, // above entry
    takeProfit: 1.3,
  };
  expect(() => validateOrderInput(invalid)).toThrow(ValidationError);
});

test("validateOrderInput: buy TP must be above entry", () => {
  const invalid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    broker_id: "123e4567-e89b-12d3-a456-426614174001",
    symbol: "eurusd",
    type: "limit",
    side: "buy",
    volume: 0.1,
    price: 1.1,
    stopLoss: 1.0,
    takeProfit: 1.05, // below entry
  };
  expect(() => validateOrderInput(invalid)).toThrow(ValidationError);
});

test("validateOrderInput: sell SL must be above entry", () => {
  const invalid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    broker_id: "123e4567-e89b-12d3-a456-426614174001",
    symbol: "eurusd",
    type: "limit",
    side: "sell",
    volume: 0.1,
    price: 1.1,
    stopLoss: 1.0, // below entry
    takeProfit: 1.05,
  };
  expect(() => validateOrderInput(invalid)).toThrow(ValidationError);
});

test("validateOrderInput: sell TP must be below entry", () => {
  const invalid = {
    user_id: "123e4567-e89b-12d3-a456-426614174000",
    broker_id: "123e4567-e89b-12d3-a456-426614174001",
    symbol: "eurusd",
    type: "limit",
    side: "sell",
    volume: 0.1,
    price: 1.1,
    stopLoss: 1.2,
    takeProfit: 1.15, // above entry
  };
  expect(() => validateOrderInput(invalid)).toThrow(ValidationError);
});

// Test: Broker Ownership
test("validateBrokerOwnership: authorized user", () => {
  const userId = "user-123";
  const brokerId = "broker-456";
  const brokerUserId = "user-123";
  expect(() => validateBrokerOwnership(userId, brokerId, brokerUserId)).not.toThrow();
});

test("validateBrokerOwnership: unauthorized user", () => {
  const userId = "user-123";
  const brokerId = "broker-456";
  const brokerUserId = "user-789"; // different user
  expect(() => validateBrokerOwnership(userId, brokerId, brokerUserId)).toThrow(
    ValidationError
  );
});
