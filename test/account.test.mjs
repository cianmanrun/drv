import test from 'node:test';
import assert from 'node:assert/strict';
import {tradeAction,createAccount,requiredMaxFee} from '../dist/account.js';
import {handleAccount} from '../account-server.mjs';
import {EventEmitter} from 'node:events';

const address = '0x'+'12'.repeat(20);
const instrument = 'HYPE-20991231-60-P';
const meta = {base_asset_address:address,base_asset_sub_id:'1234', minimum_amount:'1',maximum_amount:'1000',
  amount_step:'0.1',tick_size:'0.01',instrument_name:instrument,is_active:true,option_details:{expiry:4102400000}};
const order = {meta,address,subaccountId:42,chainId:11155111,side:'buy',quantity:'1.5',limit:'2',maxFee:'0.015',
  nonce:'1710000000000001234',expiry:1800000000};

test('wallet Action signs all seven trade words and the Sepolia domain', () => {
  const action = tradeAction(order);
  assert.equal(action.domain.chainId,11155111);
  assert.equal(action.types.Action.find(x=>x.name==='data').type,'bytes');
  const decoded = action.message.data.slice(2).match(/.{64}/g).map(s=>BigInt('0x'+s));
  assert.deepEqual(decoded,[BigInt(address),1234n,2n*10n**18n,15n*10n**17n,15n*10n**15n,42n,1n]);
  assert.equal(tradeAction({...order,side:'sell'}).message.data.at(-1),'0');
  assert.throws(()=>tradeAction({...order,quantity:'1.55'}),/步长/);
});

test('the relay rejects mainnet mutations before reading credentials',async()=>{
  const res = {writeHead(status){this.status=status},end(){}};
  for (const verb of ['order','cancel']) {
    assert.equal(await handleAccount({method:'POST'},res,new URL('http://localhost/api/account/mainnet/'+verb)),true);
    assert.equal(res.status,403);
  }
});

test('signed fee bound includes the minimum partial fill and strictly exceeds the exchange threshold',()=>{
  const c = {makerFeeRate:0.0001,takerFeeRate:0.0003,spot:60,qtyStep:0.1,baseFee:0.5};
  assert.equal(requiredMaxFee(c,'buy',20,2),5.036001);
  assert.equal(requiredMaxFee(c,'sell',20,100),5.060001);
  assert.throws(()=>requiredMaxFee({...c,spot:null},'sell',10,5));
});

test('a change of subaccount while a wallet signature is pending invalidates submission',async t=>{
  const wallet = new EventEmitter();
  let signing, complete;
  const inSignature = new Promise(resolve=>signing=resolve);
  const signed = new Promise(resolve=>complete=resolve);
  wallet.request = async ({method})=>{
    if (method==='eth_chainId') return '0xaa36a7';
    if (method==='personal_sign') return 'test-login';
    if (method==='eth_signTypedData_v4') {signing();return signed;}
    return [address];
  };
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const action = url.split('/').at(-1), params = JSON.parse(opts.body);
    calls.push(action);
    const results = {get_subaccounts:{subaccount_ids:[42,43]},get_subaccount:{subaccount_id:params.subaccount_id,positions:[],open_orders:[]},
      get_order_history:{orders:[]},get_instrument:meta};
    return Response.json({result:results[action]});
  });
  const account=createAccount({network:'testnet',provider:wallet});
  await account.connect();
  const revision = account.snapshot().revision;
  const pending = account.placeOrder({...order,instrument,revision,validUntil:Date.now()+30000});
  await inSignature;
  await account.selectSubaccount(43);
  complete('test-order');
  await assert.rejects(pending,/重新预览/);
  assert.equal(calls.includes('order'),false);
  assert.equal(account.snapshot().subaccountId,43);
  account.disconnect();
});
