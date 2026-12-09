const hosts = new Map([
  ['mainnet', 'api.derive.xyz'],
  ['testnet', 'testnet.api.derive.xyz'],
]);
const cache = new Map();

function host(network) {
  if (!hosts.has(network)) throw new Error('未知 Derive 网络');
  return hosts.get(network);
}

function cached(key, ttl, load) {
  const entry = cache.get(key);
  if (entry && entry.expires > Date.now()) return entry.promise;
  const record = { expires: Infinity };
  const promise = load().then(result => {
    record.expires = Date.now() + ttl;
    return result;
  }).catch(error => {
    if (cache.get(key)?.promise === promise) cache.delete(key);
    throw error;
  });
  record.promise = promise;
  cache.set(key, record);
  return promise;
}

const temporary = new Set(['ECONNRESET', 'EAI_AGAIN', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'WS_CONNECT']);

async function retryRead(load) {
  for (let attempt = 1; ; attempt++) {
    try { return await load(); }
    catch (error) {
      const code = error.cause?.code || error.code;
      if (attempt >= 3 || (!temporary.has(code) && error.name !== 'TimeoutError')) {
        if (code && error.message === 'fetch failed') throw new Error(`Derive 网络连接失败（${code}）`, { cause: error });
        throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 200 * attempt));
    }
  }
}

async function rpc(network, method, params) {
  const url = `https://${host(network)}/v3/public/${method}`;
  return retryRead(async () => {
    const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'Local-Derive-Terminal/1.0' },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Derive HTTP ${response.status}`);
    const body = await response.json();
    if (body.error || body.result == null) throw new Error(`Derive ${method}: ${body.error?.message || '缺少响应数据'}`);
    return body.result;
  });
}

function numeric(value) {
  if (value == null || value === '' || !['number', 'string'].includes(typeof value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function catalog(network) {
  return cached(`currencies:${network}`, 12000, () => rpc(network, 'get_all_currencies', {}));
}

export async function getAssets(network = 'mainnet') {
  const list = await catalog(network);
  return list.filter(row => row.option != null).map(row => row.currency).sort();
}

function instruments(network, symbol) {
  return cached(`list:${network}:${symbol}`, 60000, async () => {
    const params = { currency: symbol, expired: false, instrument_type: 'option', page_size: 1000 };
    const first = await rpc(network, 'get_all_instruments', { ...params, page: 1 });
    const list = [...first.instruments];
    for (let page = 2; page <= first.pagination.num_pages; page++) {
      const next = await rpc(network, 'get_all_instruments', { ...params, page });
      list.push(...next.instruments);
    }
    return list;
  });
}

function active(instrument, now) {
  return instrument.is_active === true && instrument.option_details?.expiry * 1000 > now &&
    (!instrument.scheduled_deactivation || instrument.scheduled_deactivation * 1000 > now);
}

function normalise(instrument, ticker = {}) {
  const { option_details: details } = instrument;
  const iv = numeric(ticker.option_pricing?.i);
  const bid = numeric(ticker.b), ask = numeric(ticker.a);
  return {
    id: instrument.instrument_name, symbol: instrument.base_currency,
    type: details.option_type === 'C' ? 'call' : 'put',
    strike: numeric(details.strike), expiry: details.expiry * 1000,
    bid: bid > 0 ? bid : null, ask: ask > 0 ? ask : null,
    bidSize: numeric(ticker.B), askSize: numeric(ticker.A), mark: numeric(ticker.M),
    iv: iv == null ? null : iv * 100, oi: numeric(ticker.stats?.oi),
    updatedAt: numeric(ticker.t), spot: numeric(ticker.I),
    tickSize: numeric(instrument.tick_size), qtyStep: numeric(instrument.amount_step),
    minQty: numeric(instrument.minimum_amount), maxQty: numeric(instrument.maximum_amount),
    baseFee: numeric(instrument.base_fee), makerFeeRate: numeric(instrument.maker_fee_rate),
    takerFeeRate: numeric(instrument.taker_fee_rate), feeCapRate: numeric(instrument.mark_price_fee_rate_cap),
    assetAddress: instrument.base_asset_address, subId: instrument.base_asset_sub_id,
    riskUniverseId: instrument.risk_universe_id,
  };
}

export async function getChain(symbol, network = 'mainnet') {
  if (typeof symbol !== 'string' || !/^[A-Z0-9]{1,20}$/.test(symbol)) throw new Error('无效标的');
  const [meta, currencies] = await Promise.all([instruments(network, symbol), catalog(network)]);
  const listed = meta.filter(row => active(row, Date.now()) && row.base_currency === symbol);
  const expiries = [...new Set(listed.map(row => row.instrument_name.split('-')[1]))];
  const quotes = {};
  const missingExpiries = [];
  for (let i = 0; i < expiries.length; i += 4) {
    await Promise.all(expiries.slice(i, i + 4).map(async date => {
      try {
        const result = await cached(`ticker:${network}:${symbol}:${date}`, 2500, () =>
          rpc(network, 'get_tickers', { currency: symbol, expiry_date: date, instrument_type: 'option' }));
        Object.assign(quotes, result.tickers);
      } catch {
        missingExpiries.push(date);
      }
    }));
  }
  const currency = currencies.find(row => row.currency === symbol);
  const contracts = listed.filter(row => active(row, Date.now())).map(row => normalise(row, quotes[row.instrument_name]));
  contracts.sort((a, b) => a.expiry - b.expiry || a.strike - b.strike || a.type.localeCompare(b.type));
  const updatedAt = Math.max(0, ...contracts.map(row => row.updatedAt || 0)) || null;
  return { symbol, spot: numeric(currency?.spot_price), spot24h: numeric(currency?.spot_price_24h),
    contracts, updatedAt, missingExpiries };
}

function levels(raw, descending) {
  if (!Array.isArray(raw)) throw new Error('盘口缺少档位');
  const result = raw.map(pair => {
    const price = numeric(pair?.[0]), size = numeric(pair?.[1]);
    if (!(price > 0 && size > 0)) throw new Error('盘口档位无效');
    return [price, size];
  });
  return result.sort((a, b) => descending ? b[0] - a[0] : a[0] - b[0]);
}

export async function getBook(id, network = 'mainnet') {
  if (typeof id !== 'string' || !/^[A-Z0-9]{1,20}-\d{8}-\d+(?:\.\d+)?-[CP]$/.test(id)) throw new Error('无效期权标识');
  return cached(`book:${network}:${id}`, 600, async () => {
    const list = await instruments(network, id.split('-')[0]);
    if (!list.some(row => row.instrument_name === id && active(row, Date.now()))) throw new Error('合约未在市');
    const channel = `orderbook.${id}.1.20`;
    return retryRead(() => new Promise((resolve, reject) => {
      const socket = new WebSocket(`wss://${host(network)}/v3/ws`);
      let done = false;
      function finish(error, book) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        socket.close();
        if (error) reject(error);
        else resolve(book);
      }
      const connectionError = message => Object.assign(new Error(message), { code: 'WS_CONNECT' });
      const timer = setTimeout(() => finish(connectionError('Derive 盘口请求超时')), 6500);
      socket.onerror = () => finish(connectionError('Derive 盘口连接失败'));
      socket.onclose = () => finish(connectionError('Derive 盘口连接已关闭'));
      socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'subscribe', params: { channels: [channel] } }));
      socket.onmessage = event => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.error || (msg.result?.status && msg.result.status[channel] !== 'ok')) throw new Error('Derive 盘口订阅失败');
          if (msg.method !== 'subscription' || msg.params.channel !== channel) return;
          const data = msg.params.data;
          if (data.instrument_name !== id || !(numeric(data.timestamp) > 0)) throw new Error('盘口合约或时间缺失');
          finish(null, { id, bids: levels(data.bids, true), asks: levels(data.asks, false), updatedAt: data.timestamp });
        } catch (error) { finish(error); }
      };
    }));
  });
}
