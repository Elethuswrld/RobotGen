import { runBacktest } from "./backtesting-core";

function makeCandles(count: number) {
  const candles = [] as any[];
  let price = 1.1000;
  const start = Date.now();
  for (let i = 0; i < count; i++) {
    const open = price;
    const change = (Math.sin(i / 10) * 0.0005) + (Math.random() - 0.5) * 0.0002;
    const close = open + change;
    const high = Math.max(open, close) + Math.random() * 0.0001;
    const low = Math.min(open, close) - Math.random() * 0.0001;
    const volume = 100 + Math.floor(Math.random() * 50);
    candles.push({ time: start + i * 60000, open, high, low, close, volume });
    price = close;
  }
  return candles;
}
test("backtest: runBacktest returns expected shape", () => {
  const candles = makeCandles(300);
  const config = {
    strategyId: 'ma-cross',
    symbol: 'EURUSD',
    timeframe: 'M1',
    startDate: '2020-01-01',
    endDate: '2020-02-01',
    initialBalance: 10000,
    spread: 1,
    slippage: 1,
    params: { fastPeriod: 5, slowPeriod: 20, atrMultiplier: 1.5 },
  } as any;

  const result = runBacktest(config, candles as any);

  expect(typeof result.totalTrades).toBe('number');
  expect(Array.isArray(result.trades)).toBe(true);
  expect(Array.isArray(result.equityCurve)).toBe(true);
  expect(Object.prototype.hasOwnProperty.call(result, 'totalPnL')).toBe(true);
});

