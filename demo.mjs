const spots = { HYPE: 40, BTC: 80000, ETH: 3200, SOL: 140 };
export function demoAssets() {
  return Object.keys(spots);
}
export function demoChain(symbol, now = Date.now()) {
  const spot = spots[symbol];
  if (!spot) throw Error("未知演示标的");
  const midnight = new Date(now);
  midnight.setUTCHours(8, 0, 0, 0);
  const contracts = [];
  for (const days of [7, 14, 28])
    for (const offset of [-3, -2, -1, 0, 1, 2, 3])
      for (const type of ["call", "put"]) {
        const expiry = midnight.getTime() + days * 86400000,
          strike = Math.round(spot * (1 + offset * 0.05));
        const intrinsic = Math.max(
          0,
          (type === "call" ? 1 : -1) * (spot - strike),
        );
        const mark = +(
          intrinsic +
          (spot * (0.012 + days * 0.0008)) / (1 + Math.abs(offset) * 0.6)
        ).toFixed(2);
        const bid = +Math.max(0.01, mark * 0.97).toFixed(2),
          ask = +(mark * 1.03).toFixed(2);
        contracts.push({
          id: [symbol, expiry, strike, type].join("-"),
          symbol,
          expiry,
          strike,
          type,
          spot,
          bid,
          ask,
          mark,
          bidSize: 3,
          askSize: 2,
          iv: 55 + Math.abs(offset) * 2,
          oi: 125 * (4 + offset),
          updatedAt: now,
          qtyStep: 0.1,
          minQty: 0.1,
          maxQty: 100,
          tickSize: 0.01,
        });
      }
  return { symbol, spot, contracts, updatedAt: now };
}
export function demoBook(id) {
  const c = demoChain(id.split("-")[0]).contracts.find((c) => c.id === id);
  if (!c) throw Error("演示合约已到期");
  return {
    id,
    bids: [0, 1, 2].map((i) => [
      +Math.max(0.01, c.bid * (1 - i * 0.05)).toFixed(2),
      3 + i * 2,
    ]),
    asks: [0, 1, 2].map((i) => [
      +(c.ask * (1 + i * 0.05)).toFixed(2),
      2 + i * 2,
    ]),
    updatedAt: Date.now(),
  };
}
