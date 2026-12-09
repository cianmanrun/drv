// Shared browser / Node calculations. All money values are expressed in USDC.
export const MAX_BOOK_AGE_MS = 30_000;
const EPS = 1e-9;
const clean = number => Number(number.toFixed(10));
const active = order => order.status === 'open' || order.status === 'partial';

function number(value, label, allowZero = false) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') {
    throw new Error(label + '缺失');
  }
  const n = Number(value);
  if (!Number.isFinite(n) || (allowZero ? n < 0 : n <= 0)) throw new Error(label + '无效');
  return n;
}

function verifyBook(book, side, now, id) {
  if (side !== 'buy' && side !== 'sell') throw new Error('买卖方向无效');
  if (!book) throw new Error('盘口数据缺失');
  if (id && book.id && id !== book.id) throw new Error('盘口合约已切换');
  const timestamp = number(book.updatedAt ?? book.timestamp, '盘口时间');
  if (book.stale || now - timestamp > MAX_BOOK_AGE_MS || timestamp - now > 5000) {
    throw new Error('盘口已过期或时钟不同步');
  }
  const levels = book[side === 'buy' ? 'asks' : 'bids'];
  if (!Array.isArray(levels)) throw new Error('盘口深度缺失');
  const aggregate = new Map();
  for (const level of levels) {
    if (!Array.isArray(level)) throw new Error('盘口档位缺失');
    const price = number(level[0], '档位价格');
    const size = number(level[1], '档位数量', true);
    if (size) aggregate.set(price, clean((aggregate.get(price) || 0) + size));
  }
  return [...aggregate].sort(([a], [b]) => side === 'buy' ? a - b : b - a);
}

// Numeric rates are explicitly configured premium-based simulation fees.
// Instrument fee data supplies a conservative taker estimate, before account discounts.
function fees(rate, fills, base = true) {
  if (!fills.length) return 0;
  const premium = fills.reduce((sum, [p, q]) => sum + p * q, 0);
  if (typeof rate === 'number') return clean(premium * number(rate, '模拟费率', true));
  if (!rate) throw new Error('费用参数缺失');
  const perUnit = number(rate.spot, '指数价') * number(rate.takerFeeRate, '吃单费率', true);
  const cap = number(rate.feeCapRate, '权利金费率上限', true);
  const fixed = number(rate.baseFee, '基础费用', true);
  return clean(fills.reduce((sum, [p, q]) => sum + q * Math.min(perUnit, p * cap), base ? fixed : 0));
}

function fromLevels(levels, side, quantity, limit, rate, base = true) {
  let remaining = quantity;
  const fills = [];
  for (const [price, size] of levels) {
    if (side === 'buy' ? price > limit : price < limit) break;
    const amount = Math.min(remaining, size);
    if (amount > 0) fills.push([price, amount]);
    remaining = clean(remaining - amount);
    if (remaining === 0) break;
  }
  const filled = clean(quantity - remaining);
  const premium = clean(fills.reduce((sum, [p, q]) => sum + p * q, 0));
  const fee = fees(rate, fills, base);
  return { filled, remaining, premium, fee, fills, average: filled ? premium / filled : null,
    worst: fills.at(-1)?.[0] ?? null, complete: remaining === 0,
    total: clean(side === 'buy' ? premium + fee : premium - fee) };
}

export function quote({book, side, quantity, limit, feeRate, now = Date.now(), contract}) {
  const levels = verifyBook(book, side, now, contract?.id);
  if (contract && number(contract.expiry, '到期时间') <= now) throw new Error('合约已到期');
  const bound = limit == null ? (side === 'buy' ? Infinity : 0) : number(limit, '限价');
  return fromLevels(levels, side, number(quantity, '数量'), bound, feeRate ?? contract);
}

function aligned(value, step) {
  return Math.abs(value / step - Math.round(value / step)) <= 1e-7;
}

function checkedContract(contract, now) {
  if (!contract?.id || !['call', 'put'].includes(contract.type)) throw new Error('合约信息缺失');
  if (number(contract.expiry, '到期时间') <= now) throw new Error('合约已到期');
  number(contract.strike, '行权价');
  return {
    step: number(contract.qtyStep ?? contract.step, '数量步长'),
    min: number(contract.minQty, '最小下单量'),
    tick: number(contract.tickSize ?? contract.tick, '价格步长')
  };
}

// A date-only protection request covers that UTC calendar date through 23:59:59.999.
function targetTime(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return Date.parse(value + 'T23:59:59.999Z');
  }
  return typeof value === 'number' ? value : Date.parse(value);
}

export function plan({contract, book, mode, budget, quantity, targetDate, strike, maxPremium, feeRate, signedUnitFee, now = Date.now()}) {
  try {
    const {step, min, tick} = checkedContract(contract, now);
    const target = targetTime(targetDate);
    const protect = mode === 'protect';
    if (!['bull', 'bear', 'protect'].includes(mode)) return null;
    if (contract.type !== (mode === 'bull' ? 'call' : 'put')) return null;
    if (protect && (!Number.isFinite(target) || target <= now || contract.expiry < target)) return null;
    if (strike != null && contract.strike !== number(strike, '行权价')) return null;
    const bound = maxPremium == null ? Infinity : number(maxPremium, '限价');
    const asks = verifyBook(book, 'buy', now, contract.id).filter(([price]) => price <= bound);
    const depth = asks.reduce((sum, [, size]) => sum + size, 0);
    const requested = protect ? number(quantity, '保护数量') : depth;
    const cap = protect ? Infinity : number(budget, '预算');
    const rate = feeRate ?? contract;
    const maximum = contract.maxQty == null ? Infinity : number(contract.maxQty, '最大下单量');
    let hi = Math.floor(Math.min(requested, depth, maximum) / step + EPS);
    let lo = 0;
    if (!Number.isSafeInteger(hi)) return null;
    // Bound the worst-case debit at the signed limit, even if a cheaper ask disappears.
    const candidate = lots => {
      const qty = clean(lots * step);
      const estimate = fromLevels(asks, 'buy', qty, Infinity, rate);
      const limit = maxPremium == null ? clean(Math.ceil(estimate.worst / tick - EPS) * tick)
        : clean(Math.floor(bound / tick + EPS) * tick);
      if (limit < estimate.worst || limit > bound) throw new Error('价格不符合合约步长');
      const feeBound = signedUnitFee ? qty * signedUnitFee(contract, 'buy', qty, limit) : fees(rate, [[limit, qty]]);
      const maxLoss = clean(qty * limit + feeBound);
      return {contract, quantity: qty, limit, quote: estimate, total: estimate.total, maxLoss};
    };
    while (lo < hi) {
      const mid = Math.ceil((hi + lo) / 2);
      if (candidate(mid).maxLoss <= cap + EPS) lo = mid;
      else hi = mid - 1;
    }
    if (!lo || clean(lo * step) < min) return null;
    const result = candidate(lo);
    const scenarios = [];
    if (protect) {
      for (const factor of [0.75, 1, 1.25]) {
        const price = clean(contract.strike * factor);
        const payout = clean(result.quantity * Math.max(contract.strike - price, 0));
        const spotOnlyValue = clean(requested * price);
        scenarios.push({price, payout, spotOnlyValue, protectedValue: clean(spotOnlyValue + payout - result.total)});
      }
    }
    return {...result, covered: result.quantity, requested, later: protect && contract.expiry > target, scenarios};
  } catch {
    return null;
  }
}

export function createAccount(cash = 10000) {
  return {cash: number(cash, '模拟资金', true), orders: [], positions: {}, contracts: {}, liquidity: {}};
}

// Simulation-only stress collateral for a short option. This is intentionally
// distinct from Derive's portfolio / standard margin calculations.
function collateralUnit(contract) {
  return contract.type === 'put' ? Number(contract.strike) : Math.max(Number(contract.strike), number(contract.spot, '模拟保证金参考价'));
}

export function available(account) {
  const projected = {...account.positions};
  let locked = 0;
  for (const order of account.orders.filter(active)) {
    locked += fees(order.feeRate, [[order.limit, order.remaining]], !order.filled);
    if (order.side === 'buy') locked += order.limit * order.remaining;
    else projected[order.contractId] = (projected[order.contractId] || 0) - order.remaining;
  }
  for (const [id, qty] of Object.entries(projected)) {
    if (qty < 0) locked += -qty * collateralUnit(account.contracts[id]);
  }
  return clean(account.cash - locked);
}

function closeCapacity(account, id, side, orderId) {
  const position = account.positions[id] || 0;
  const closing = side === 'sell' ? position : -position;
  const reserved = account.orders.filter(o => o.id !== orderId && o.contractId === id && o.side === side && active(o))
    .reduce((sum, o) => sum + o.remaining, 0);
  return Math.max(0, clean(closing - reserved));
}

export function expireOrders(account, now = Date.now()) {
  for (const order of account.orders) {
    if (active(order) && order.expiry <= now) order.status = 'expired';
  }
  return account;
}

// Only the local simulation consumes this depth. A given exchange snapshot can
// be revisited across refreshes without matching its liquidity twice.
function remainingDepth(account, book, side, id, now) {
  const levels = verifyBook(book, side, now, id);
  const timestamp = Number(book.updatedAt ?? book.timestamp);
  const previous = account.liquidity[id];
  if (previous && previous.timestamp > timestamp) throw new Error('盘口快照已被更新');
  const used = previous?.timestamp === timestamp ? previous[side] : {};
  return levels.map(([price, size]) => [price, Math.max(0, clean(size - (used[price] || 0)))]);
}

export function simulationBook(account, book, contract, now = Date.now()) {
  return {...book, bids: remainingDepth(account, book, 'sell', contract.id, now),
    asks: remainingDepth(account, book, 'buy', contract.id, now)};
}

function fillOrder(account, order, book, now, resting = false) {
  const id = order.contractId;
  const levels = remainingDepth(account, book, order.side, id, now);
  let qty = order.remaining;
  if (order.reduceOnly) {
    const current = account.positions[id] || 0;
    qty = Math.min(qty, Math.max(0, order.side === 'sell' ? current : -current));
    if (!qty) { order.status = 'cancelled'; return; }
  }
  let rate = order.feeRate;
  if (resting && typeof rate === 'object') rate = {...rate, baseFee: 0, takerFeeRate: rate.makerFeeRate};
  const result = fromLevels(levels, order.side, qty, order.limit, rate, !order.filled);
  if (!result.filled) return;
  const timestamp = Number(book.updatedAt ?? book.timestamp);
  let snapshot = account.liquidity[id];
  if (snapshot?.timestamp !== timestamp) snapshot = account.liquidity[id] = {timestamp, buy: {}, sell: {}};
  for (const [price, size] of result.fills) {
    snapshot[order.side][price] = clean((snapshot[order.side][price] || 0) + size);
  }
  order.filled = clean(order.filled + result.filled);
  order.premium = clean(order.premium + result.premium);
  order.fee = clean(order.fee + result.fee);
  order.average = order.premium / order.filled;
  order.remaining = clean(order.quantity - order.filled);
  order.status = order.remaining ? 'partial' : 'filled';
  order.updatedAt = now;
  const sign = order.side === 'buy' ? 1 : -1;
  account.positions[id] = clean((account.positions[id] || 0) + sign * result.filled);
  account.cash = clean(account.cash - sign * result.premium - result.fee);
}

export function place(account, {contract, book, side, quantity, limit, feeRate, reduceOnly = false,
  now = Date.now(), clientId}) {
  const id = contract?.id;
  if (clientId) {
    const existing = account.orders.find(o => o.id === clientId);
    if (existing) {
      if (existing.contractId !== id || existing.side !== side || existing.quantity !== Number(quantity)
        || existing.limit !== Number(limit) || existing.reduceOnly !== Boolean(reduceOnly)) throw new Error('订单请求标识冲突');
      return existing;
    }
  }
  const {step, min, tick} = checkedContract(contract, now);
  const qty = number(quantity, '数量');
  const price = number(limit, '限价');
  if (qty < min || !aligned(qty, step)) throw new Error('数量不符合合约最小值或步长');
  if (contract.maxQty != null && qty > number(contract.maxQty, '最大下单量')) throw new Error('数量超过合约上限');
  if (!aligned(price, tick)) throw new Error('价格不符合合约步长');
  remainingDepth(account, book, side, id, now);
  expireOrders(account, now);
  if (reduceOnly && qty > closeCapacity(account, id, side) + EPS) throw new Error('可平仓数量不足');
  const order = {id: clientId || crypto.randomUUID(), contractId: id, symbol: contract.symbol, expiry: contract.expiry,
    side, quantity: qty, limit: price, reduceOnly: Boolean(reduceOnly), feeRate: feeRate ?? contract, createdAt: now,
    updatedAt: now, status: 'open', filled: 0, remaining: qty, average: null, premium: 0, fee: 0};
  // Price/depth/fee validation and solvency run on a draft. Rejections leave
  // cash, positions, consumed depth, and order history intact.
  const draft = structuredClone(account);
  draft.contracts[id] = {...contract};
  draft.orders.push(order);
  if (available(draft) < -EPS && !reduceOnly) throw new Error('模拟可用余额或保证金不足');
  fillOrder(draft, order, book, now);
  if (available(draft) < -EPS) throw new Error('模拟可用余额或保证金不足');
  Object.assign(account, draft);
  return order;
}

export function match(account, {contract, book, now = Date.now()}) {
  expireOrders(account, now);
  const pending = account.orders.filter(o => o.contractId === contract.id && active(o));
  // Better priced orders on each side take priority, FIFO at equal prices.
  pending.sort((a, b) => a.side.localeCompare(b.side) || (a.side === 'buy' ? b.limit - a.limit : a.limit - b.limit)
    || a.createdAt - b.createdAt);
  for (const order of pending) fillOrder(account, order, book, now, true);
  return account;
}

export function cancel(account, id) {
  const order = account.orders.find(o => o.id === id);
  if (!order) throw new Error('找不到模拟订单');
  if (active(order)) order.status = 'cancelled';
  return order;
}
