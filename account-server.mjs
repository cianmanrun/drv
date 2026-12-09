const endpoints = new Map([
  ['mainnet', 'https://api.derive.xyz/v3'],
  ['testnet', 'https://testnet.api.derive.xyz/v3']
]);
const reads = new Set(['get_subaccounts', 'get_subaccount', 'get_order_history']);
const writes = new Set(['order', 'cancel']);

export async function handleAccount(req, res, url) {
  if (!url.pathname.startsWith('/api/account/')) return false;
  const reply = (status, payload) => {
    res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
    res.end(JSON.stringify(payload));
  };
  const [, , , network, action, ...extra] = url.pathname.split('/');
  if (req.method !== 'POST' || !endpoints.has(network) || extra.length ||
      !(reads.has(action) || writes.has(action) || action === 'get_instrument')) {
    reply(404, {error: '未知账户接口'});
    return true;
  }
  if (writes.has(action) && network !== 'testnet') {
    reply(403, {error: '主网下单与撤单已关闭'});
    return true;
  }
  // Prevent other local browser origins from driving the wallet relay.
  if (req.headers.origin !== 'http://' + req.headers.host ||
      !/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    reply(403, {error: '请从本地终端页面发起请求'});
    return true;
  }
  try {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 24000) throw new Error('请求超长');
    }
    const params = JSON.parse(raw);
    const headers = {'Content-Type': 'application/json', 'User-Agent': 'DeriveLocalOptions/1'};
    const isPublic = action === 'get_instrument';
    if (!isPublic) {
      for (const key of ['X-DeriveWallet', 'X-DeriveTimestamp', 'X-DeriveSignature']) {
        const value = req.headers[key.toLowerCase()];
        if (typeof value !== 'string') throw new Error('缺少钱包登录签名');
        headers[key] = value;
      }
    }
    const endpoint = endpoints.get(network) + (isPublic ? '/public/' : '/private/') + action;
    const upstream = await fetch(endpoint, {
      method: 'POST', body: JSON.stringify(params), headers, redirect: 'error', signal: AbortSignal.timeout(12000)
    });
    const body = await upstream.json();
    if (body.error || !upstream.ok || body.result == null) {
      reply(upstream.ok ? 422 : 502, {error: body.error?.data || body.error?.message || 'Derive 请求失败'});
    } else {
      reply(200, {result: body.result});
    }
  } catch (error) {
    reply(502, {error: 'Derive 账户请求未完成：' + error.message});
  }
  return true;
}
