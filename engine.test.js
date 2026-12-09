import test from 'node:test';
import assert from 'node:assert/strict';
import {quote, plan, place, match, cancel, available, createAccount, expireOrders, simulationBook} from './dist/engine.js';

const now = Date.UTC(2026, 11, 9);
const c = {id: 'HYPE-20261225-40-C', symbol: 'HYPE', type: 'call', expiry: Date.UTC(2026, 11, 25, 8),
  strike: 40, qtyStep: 0.1, minQty: 0.1, maxQty: 50, tickSize: 0.1, spot: 39, mark: 80,
  baseFee: 0.5, takerFeeRate: 0.0003, makerFeeRate: 0.0001, feeCapRate: 0.125};
const book = {id: c.id, updatedAt: now, bids: [[1, 1], [1.5, 2]], asks: [[4, 1], [2, 2]]};
const args = {contract: c, side: 'buy', quantity: 3, book, now};
const paper = (account, changes = {}) => place(account, {...args, limit: 4, feeRate: 0.01, ...changes});

test('BUY walks asks, SELL walks bids, estimates use executable size', () => {
  const buy = quote({...args, feeRate: 0.01});
  assert.deepEqual([buy.premium, buy.fee, buy.total, buy.worst], [8, 0.08, 8.08, 4]);
  assert.equal(buy.average, 8/3);
  const sell = quote({...args, side: 'sell', quantity: 5, feeRate: 0.01});
  assert.deepEqual([sell.filled, sell.remaining, sell.premium, sell.total, sell.complete], [3, 2, 4, 3.96, false]);
  const limit = quote({...args, limit: 2, feeRate: 0});
  assert.deepEqual([limit.filled, limit.remaining, limit.worst], [2, 1, 2]);
});

test('zero depth differs from missing depth and stale data; mark never substitutes', () => {
  const empty = quote({...args, book: {...book, asks: []}});
  assert.deepEqual([empty.filled, empty.average, empty.worst], [0, null, null]);
  for (const change of [{asks: null}, {updatedAt: now - 30001}, {id: 'other'}, {asks: [[null, 3]]}]) {
    assert.throws(() => quote({...args, book: {...book, ...change}}));
  }
  assert.throws(() => quote({...args, contract: {...c, expiry: now}}));
  assert.throws(() => quote({...args, contract: {...c, spot: null}}));
});

test('Derive estimated fees charge the base once and apply the premium cap', () => {
  assert.equal(quote(args).fee, 0.5351);
  const cheap = quote({...args, book: {...book, asks: [[0.001, 3]]}});
  assert.equal(cheap.fee, 0.500375);
});

test('budgets respect size step, minimum and debit at the signed price limit', () => {
  const p = plan({...args, mode: 'bull', budget: 8.08, feeRate: 0.01});
  assert.deepEqual([p.quantity,p.total,p.maxLoss], [2,4.04,4.04]);
  assert.equal(plan({...args, mode: 'bear', budget: 20}), null);
  assert.equal(plan({...args, mode: 'bull', budget: 0.1}), null);
  assert.equal(plan({...args, mode: 'bull', budget: 100, contract: {...c, maxQty: 0.5}}).quantity, 0.5);
  assert.equal(plan({...args, mode: 'bull', budget: 20, book: {...book, asks: []}}), null);
});

test('protection observes date boundary and prices only available size', () => {
  const put = {...c, type: 'put', id: 'HYPE-20261225-40-P'};
  const protect = {...args, book: {...book,id: put.id}, contract: put, mode: 'protect', quantity: 10, feeRate: 0};
  assert.equal(plan({...protect, targetDate: '2026-12-25'}), null);
  const p = plan({...protect, targetDate: '2026-12-24'});
  assert.equal(p.covered, 3);
  assert.equal(p.later, true);
  assert.deepEqual(p.scenarios[0], {price: 30, payout: 30, spotOnlyValue: 300, protectedValue: 322});
  for (const row of p.scenarios) {
    assert.equal(row.protectedValue - row.spotOnlyValue, row.payout - p.total);
  }
  assert.equal(p.scenarios.at(-1).payout, 0);
  assert.equal(plan({...protect, targetDate: put.expiry}).later, false);
});

test('custom strike and premium bind the contract, fillable depth and signed limit', () => {
  const request = {...args, mode:'bull', budget:100, feeRate:0, strike:40, maxPremium:2.39};
  const result = plan(request);
  assert.deepEqual([result.contract.strike,result.quantity,result.limit,result.total,result.maxLoss],[40,2,2.3,4,4.6]);
  assert.equal(plan({...request,strike:39}),null);
  assert.equal(plan({...request,maxPremium:1.99}),null);
});

test('partial fill, same snapshot deduplication, fresh fill, close', () => {
  const a = createAccount(100);
  const o = paper(a, {quantity: 4});
  assert.deepEqual([o.status,o.filled,o.remaining,a.cash,available(a)], ['partial',3,1,91.92,87.88]);
  match(a, args);
  assert.equal(o.filled, 3);
  assert.equal(simulationBook(a, book, c, now).asks.reduce((sum,[,qty]) => sum+qty, 0), 0);
  match(a, {...args, book: {...book, updatedAt: now+20}, now: now+20});
  assert.deepEqual([o.status,o.filled,a.positions[c.id],a.cash], ['filled',4,4,89.9]);
  assert.throws(() => paper(a,{side: 'sell', quantity: 5, limit: 1, reduceOnly: true, book: {...book,updatedAt: now+20}}));
  const close = paper(a,{side: 'sell', quantity: 4,limit: 1, reduceOnly: true,book: {...book,updatedAt: now+20}});
  assert.deepEqual([close.status,a.positions[c.id],a.cash], ['partial',1,93.86]);
});

test('GTC cancellation releases only unfilled quantity; retries are idempotent', () => {
  const a = createAccount(100);
  const o = paper(a, {quantity: 4, clientId:'once'});
  paper(a, {quantity: 4, clientId:'once'});
  assert.equal(a.orders.length, 1);
  assert.equal(cancel(a,o.id).status, 'cancelled');
  assert.deepEqual([available(a),a.positions[c.id]], [91.92,3]);
  assert.throws(() => paper(a,{quantity: 3, clientId:'once'}));
});

test('open reserves funds, expiry releases them, invalid orders are atomic', () => {
  const a = createAccount(10);
  const o = paper(a,{quantity: 3, limit: 1, feeRate: 0});
  assert.deepEqual([o.status,available(a)], ['open',7]);
  const before = structuredClone(a);
  for (const invalid of [{quantity: 1.23}, {limit: 0.23}, {quantity: 60}, {quantity: 4}, {side: 'sell',quantity: 5}]) {
    assert.throws(() => paper(a,invalid));
    assert.deepEqual(a,before);
  }
  expireOrders(a, c.expiry);
  assert.equal(o.status,'expired');
  assert.equal(available(a),10);
});

test('pending closes cannot double-allocate the same position', () => {
  const a = createAccount(100);
  paper(a,{quantity:2});
  paper(a,{side:'sell',quantity:1,limit:4,reduceOnly:true});
  assert.throws(() => paper(a,{side:'sell',quantity:2,limit:4,reduceOnly:true}));
});

test('later fills of a resting simulated order apply maker fees', () => {
  const a = createAccount(100);
  const o = place(a,{...args, quantity: 4, limit:4});
  assert.equal(o.fee, 0.5351);
  match(a,{...args, book:{...book,updatedAt:now+1}, now:now+1});
  assert.equal(o.fee, 0.539);
  assert.equal(o.status,'filled');
});
