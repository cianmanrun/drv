const networks = {mainnet: 1, testnet: 11155111};
const matching = '0xeB8d770ec18DB98Db922E9D83260A585b9F0DeAD';
const tradeModule = '0xB8D20c2B7a1Ad2EE33Bc50eF10876eD3035b5e7b';
const fields = names => names.map(([name, type]) => ({name, type}));
const types = {
  EIP712Domain: fields([['name','string'],['version','string'],['chainId','uint256'],['verifyingContract','address']]),
  Action: fields([['subaccountId','uint256'],['nonce','uint256'],['module','address'],['data','bytes'],['expiry','uint256'],['owner','address'],['signer','address']])
};

function fixed18(value) {
  const decimal = typeof value === 'number' && String(value).includes('e') ? value.toFixed(12) : String(value);
  if (typeof value === 'number' && Number(decimal) !== value) throw new Error('金额超过可签名精度');
  const match = /^(\d+)(?:\.(\d{1,12}))?$/.exec(decimal);
  if (!match) throw new Error('价格、数量和费用须为最多 12 位小数的非负数');
  const n = BigInt(match[1] + (match[2] || '').padEnd(18, '0'));
  if (n >= 1n << 127n) throw new Error('金额超出 Derive 范围');
  return n;
}

// Bound for a crossing limit order, assuming no builder fee and allowing a
// single amount-step partial fill. Round strictly up to a USDC micro-unit.
export function requiredMaxFee(contract, side, quantity, limit) {
  if (!contract || !['buy','sell'].includes(side)) throw new Error('合约或方向无效');
  const {makerFeeRate, takerFeeRate, baseFee, spot, qtyStep} = contract;
  const inputs = [makerFeeRate,takerFeeRate,baseFee,spot,qtyStep,quantity,limit];
  if (inputs.some(x => x == null || x === '' || !Number.isFinite(Number(x)))) throw new Error('缺少交易费率或标的数据');
  const one = 10n ** 18n, unit = 10n ** 12n;
  const q = fixed18(quantity), step = fixed18(qtyStep);
  if (q < step || !step || q % step || +spot <= 0 || +limit <= 0) throw new Error('数量或价格不符合该合约的步长');
  const rate = fixed18(Math.max(0,Number(makerFeeRate),Number(takerFeeRate)));
  const price = fixed18(Math.max(Number(spot),Number(limit)));
  const base = fixed18(baseFee);
  const numerator = 2n*rate*price*step + base*one*one;
  const micros = numerator / (one*step*unit) + 1n;
  if (micros > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('授权费额超出显示精度');
  return Number(micros) / 1000000;
}

export function tradeAction({meta, address, subaccountId, chainId, side, quantity, limit, maxFee, nonce, expiry}) {
  if (!['buy','sell'].includes(side) || !/^0x[0-9a-f]{40}$/i.test(meta.base_asset_address) ||
      !/^\d+$/.test(meta.base_asset_sub_id)) throw new Error('合约签名参数无效');
  const amount = fixed18(quantity), price = fixed18(limit);
  if (!amount || !price) throw new Error('限价和数量必须大于零');
  if (amount < fixed18(meta.minimum_amount) || amount > fixed18(meta.maximum_amount) ||
      amount % fixed18(meta.amount_step) || price % fixed18(meta.tick_size)) throw new Error('数量或价格不符合该合约的范围或步长');
  const words = [meta.base_asset_address, meta.base_asset_sub_id, price, amount, fixed18(maxFee), subaccountId, Number(side === 'buy')];
  const data = '0x' + words.map(value => BigInt(value).toString(16).padStart(64, '0')).join('');
  return {
    domain: {name:'Matching', version:'1.0', chainId, verifyingContract: matching},
    types, primaryType:'Action',
    message: {subaccountId, nonce, module:tradeModule, data, expiry, owner:address, signer:address}
  };
}

const emptyData = () => ({portfolio:null, orders:[], positions:[]});
export function createAccount({network = 'mainnet', onChange = () => {}, provider} = {}) {
  if (!(network in networks)) throw new Error('账户环境未知');
  let wallet, auth, busy = false, readSequence = 0;
  let state = {network, address:null, chainId:null, revision:0, status:'disconnected', error:'',
    subaccountId:null, subaccounts:[], ...emptyData()};
  const snapshot = () => structuredClone(state);
  const emit = change => {state = {...state, ...change}; onChange(snapshot());};
  function reset(change) {
    auth = null;
    emit({...emptyData(), subaccounts:[], subaccountId:null, error:'', revision:state.revision+1, ...change});
  }
  function current(revision) {
    if (revision !== state.revision) throw new Error('账户或网络已切换，请重新预览');
  }
  async function checkWallet(revision) {
    current(revision);
    const [addresses, chain] = await Promise.all([
      wallet.request({method:'eth_accounts'}), wallet.request({method:'eth_chainId'})
    ]);
    current(revision);
    if (!state.address || state.address.toLowerCase() !== addresses[0]?.toLowerCase() || Number(chain) !== networks[network]) {
      throw new Error('请在钱包选择当前账户和 ' + (network === 'mainnet' ? 'Ethereum 主网' : 'Sepolia 测试网'));
    }
  }
  async function authenticate(revision) {
    await checkWallet(revision);
    if (auth && Date.now() - Number(auth['X-DeriveTimestamp']) < 15000) return auth;
    const timestamp = String(Date.now()), address = state.address;
    const hex = Array.from(new TextEncoder().encode(timestamp), byte => byte.toString(16).padStart(2, '0')).join('');
    const signature = await wallet.request({method:'personal_sign',params:['0x'+hex,address]});
    await checkWallet(revision);
    auth = {'X-DeriveTimestamp':timestamp,'X-DeriveWallet':address,'X-DeriveSignature':signature};
    return auth;
  }
  async function post(action, params, headers = {}) {
    const response = await fetch('/api/account/'+network+'/'+action, {
      method:'POST', headers:{'Content-Type':'application/json',...headers}, body:JSON.stringify(params),
      cache:'no-store', signal:AbortSignal.timeout(16000)
    });
    const payload = await response.json();
    if (!response.ok || payload.error) throw new Error(typeof payload.error === 'string' ? payload.error : JSON.stringify(payload.error || '账户接口不可用'));
    return payload.result;
  }
  async function refresh() {
    const revision = state.revision, sequence = ++readSequence;
    emit({status:'loading',error:''});
    try {
      const headers = await authenticate(revision);
      const {subaccount_ids} = await post('get_subaccounts',{wallet:state.address}, headers);
      current(revision);
      if (sequence !== readSequence) return;
      const ids = subaccount_ids.filter(Number.isSafeInteger);
      const id = ids.includes(state.subaccountId) ? state.subaccountId : ids[0] ?? null;
      if (id !== state.subaccountId) emit({...emptyData(),revision:revision+1,subaccountId:id,subaccounts:ids});
      else emit({subaccounts:ids});
      const selected = state.revision;
      if (id == null) { emit({status:'ready'}); return; }
      const [portfolio,history] = await Promise.all([
        post('get_subaccount',{subaccount_id:id},headers),
        post('get_order_history',{subaccount_id:id,page:1,page_size:100},headers)
      ]);
      current(selected);
      if (sequence !== readSequence) return;
      if (portfolio.failed_to_fetch || portfolio.subaccount_id !== id) throw new Error('子账户数据不可用');
      const orders = new Map(history.orders.map(order=>[order.order_id,order]));
      for (const order of portfolio.open_orders) orders.set(order.order_id,order);
      emit({portfolio,orders:[...orders.values()].sort((a,b)=>b.last_update_timestamp-a.last_update_timestamp),
        positions:portfolio.positions,status:'ready'});
    } catch (error) {
      if (sequence === readSequence) emit({...emptyData(), status:'error',error:error.message});
      throw error;
    }
  }
  async function selectSubaccount(id) {
    id = Number(id);
    if (!state.subaccounts.includes(id)) throw new Error('子账户未授权');
    emit({...emptyData(),subaccountId:id,revision:state.revision+1});
    return refresh();
  }
  async function changed() {
    ++readSequence;
    reset({address:null,chainId:null,status:'loading'});
    const revision = state.revision;
    try {
      const [accounts,chain] = await Promise.all([wallet.request({method:'eth_accounts'}),wallet.request({method:'eth_chainId'})]);
      current(revision);
      emit({address:accounts[0] || null,chainId:Number(chain),status:accounts.length?'loading':'disconnected'});
      if (accounts.length) await refresh();
    } catch (error) {
      if (state.revision === revision) emit({status:'error',error:error.message});
    }
  }
  function disconnect() {
    ++readSequence;
    for (const event of ['accountsChanged','chainChanged']) wallet?.removeListener?.(event,changed);
    wallet?.removeListener?.('disconnect',disconnect);
    wallet = null;
    reset({address:null,chainId:null,status:'disconnected'});
  }
  async function connect() {
    disconnect();
    wallet = provider || globalThis.ethereum;
    if (!wallet?.request) throw new Error('请使用带有浏览器钱包扩展的浏览器');
    const revision = state.revision;
    await wallet.request({method:'eth_requestAccounts'});
    current(revision);
    for (const event of ['accountsChanged','chainChanged']) wallet.on?.(event,changed);
    wallet.on?.('disconnect',disconnect);
    await changed();
    if (state.status === 'error') throw new Error(state.error);
    return snapshot();
  }
  async function mutate(revision, perform) {
    current(revision);
    if (network !== 'testnet') throw new Error('主网交易已关闭');
    if (busy || state.status !== 'ready' || state.subaccountId == null) throw new Error('账户尚未就绪或正在提交');
    busy = true;
    try {
      await checkWallet(revision);
      return await perform();
    } finally {busy = false;}
  }
  async function placeOrder({instrument,side,quantity,limit,maxFee,reduceOnly = false,revision,validUntil,isCurrent = () => true}) {
    return mutate(revision, async () => {
      const assertTime = () => {
        if (!isCurrent() || !Number.isFinite(validUntil) || Date.now() > validUntil) throw new Error('报价已变更或过期，请重新预览');
      };
      assertTime();
      const meta = await post('get_instrument',{instrument_name:instrument});
      current(revision);
      if (meta.instrument_name !== instrument || !meta.is_active || !meta.option_details || meta.option_details.expiry*1000 <= Date.now()) throw new Error('合约已到期或不可交易');
      if (meta.risk_universe_id !== state.portfolio.risk_universe_id) throw new Error('当前子账户与合约的风险市场不匹配，请切换子账户');
      const address = state.address, subaccountId = state.subaccountId;
      const nonce = String(BigInt(Date.now())*1000000n + BigInt(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000));
      const expiry = Math.floor(Date.now()/1000)+600;
      const action = tradeAction({meta,address,subaccountId,chainId:networks[network],side,quantity,limit,maxFee,nonce,expiry});
      assertTime();
      const signature = await wallet.request({method:'eth_signTypedData_v4',params:[address,JSON.stringify(action)]});
      const headers = await authenticate(revision);
      current(revision);
      assertTime();
      try {
        return await post('order',{instrument_name:instrument,subaccount_id:subaccountId,direction:side,
          amount:String(quantity),limit_price:String(limit),max_fee:String(maxFee),reduce_only:reduceOnly,
          order_type:'limit',time_in_force:reduceOnly?'ioc':'gtc',nonce,signer:address,signature,signature_expiry_sec:expiry},headers);
      } catch(error) {
        throw new Error('请刷新订单核对提交结果。'+error.message);
      }
    });
  }
  async function cancelOrder(orderId, revision) {
    return mutate(revision, async () => {
      const order = state.portfolio.open_orders.find(item=>item.order_id === orderId);
      if (!order) throw new Error('未找到该子账户的活动订单');
      const headers = await authenticate(revision);
      current(revision);
      return post('cancel',{instrument_name:order.instrument_name,subaccount_id:state.subaccountId,order_id:orderId},headers);
    });
  }
  return {connect,disconnect,selectSubaccount,refresh,snapshot,placeOrder,cancelOrder};
}
