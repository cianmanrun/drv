import {
  createAccount as paperAccount,
  quote,
  plan,
  place,
  cancel,
  match,
  available,
  simulationBook,
  expireOrders,
} from "./engine.js";
import { createAccount as walletAccount, requiredMaxFee } from "./account.js";

const $ = (id) => document.getElementById(id);
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const num = (v, d = 3) =>
  v != null && Number.isFinite(Number(v))
    ? Number(v).toLocaleString("en-US", { maximumFractionDigits: d })
    : "—";
const date = (t) => new Date(t).toISOString().slice(0, 10);
const stamp = (t) =>
  t ? new Date(t).toLocaleTimeString("zh-CN", { hour12: false }) : "—";
const age = (t) => !t || Date.now() - t > 30000;
const name = (c) =>
  c.symbol +
  " · " +
  date(c.expiry) +
  " · " +
  num(c.strike) +
  " " +
  (c.type === "call" ? "C" : "P");
const pair = (k, v) => "<dt>" + esc(k) + "</dt><dd>" + esc(v) + "</dd>";
const s = {
  network: "mainnet",
  symbol: "HYPE",
  mode: "easy",
  tab: "orders",
  assets: [],
  contracts: [],
  expiry: 0,
  c: null,
  book: null,
  side: "buy",
  quantity: "1",
  limit: "",
  reduce: false,
  expanded: 0,
  epoch: 0,
  seq: 0,
  plansSeq: 0,
  planMode: "bull",
  budget: "100",
  cover: "1",
  strikeInput: "",
  premiumInput: "",
  formRevision: 0,
  target: date(Date.now() + 7 * 864e5),
  plans: [],
  preview: null,
  chainError: "",
  ticketError: "",
  loading: true,
};
let wallet = null,
  ws = null,
  accountKey = "",
  sim,
  noticeTimer,
  submitting = false;
function alertUser(message) {
  $("notice").textContent = message;
  $("notice").hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($("notice").hidden = true), 5500);
}
function key() {
  return (
    "drv-paper-v1/" +
    s.network +
    "/" +
    (ws?.address || "guest") +
    "/" +
    (ws?.subaccountId ?? "-")
  );
}
function account() {
  const k = key();
  if (k !== accountKey) {
    accountKey = k;
    try {
      sim = JSON.parse(localStorage.getItem(k)) || paperAccount();
    } catch {
      sim = paperAccount();
    }
  }
  return sim;
}
function persist() {
  try {
    localStorage.setItem(accountKey, JSON.stringify(sim));
  } catch {
    alertUser("浏览器存储不可用，模拟订单仅在本次页面保留");
  }
}
const real = () => s.network === "testnet";
const fee = (c) => (s.network === "demo" ? 0.005 : c);
const qty = (c) => c.qtyStep || c.minQty || 1;
async function api(path, args = {}) {
  const u = new URL("/api/" + path, location.origin);
  u.search = new URLSearchParams({ network: s.network, ...args });
  const r = await fetch(u, { signal: AbortSignal.timeout(45000) });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "行情服务不可用");
  return data;
}
function invalidate() {
  s.preview = null;
  if ($("confirm").open) $("confirm").close();
}
function resetTicket(keepPlans = false) {
  s.seq++;
  s.c = null;
  s.book = null;
  s.limit = "";
  s.quantity = "1";
  s.reduce = false;
  s.ticketError = "";
  s.expanded = 0;
  if (!keepPlans) s.plans = [];
  s.plansSeq++;
  invalidate();
  drawTicket();
}
function initWallet() {
  const net = s.network;
  ws = null;
  wallet = null;
  if (net !== "demo") {
    const instance = walletAccount({
      network: net,
      onChange: (v) => {
        if (s.network !== net) return;
        const next = v?.revision !== undefined ? v : wallet?.snapshot();
        if (!next) return;
        if (ws?.revision !== next.revision) {
          invalidate();
          s.plansSeq++;
          s.plans = [];
          if ($("cards")) $("cards").textContent = "";
        }
        ws = next;
        drawAccount();
      },
    });
    wallet = instance;
    ws = instance.snapshot();
  }
  drawAccount();
}
function drawAccount() {
  const a = account();
  $("wallet").textContent = ws?.address
    ? ws.address.slice(0, 6) + "…" + ws.address.slice(-4)
    : "连接钱包";
  $("wallet").disabled = s.network === "demo";
  $("accountLabel").textContent = real() ? "Derive 测试网账户" : "本地模拟账户";
  document
    .querySelectorAll("[data-tab]")
    .forEach((b) => b.classList.toggle("active", b.dataset.tab === s.tab));
  const live = real(),
    p = ws?.portfolio || {};
  if (s.tab === "account") {
    const sub = ws?.subaccounts?.length
      ? '<label>子账户 <select id="subacct">' +
        ws.subaccounts
          .map(
            (id) =>
              "<option " +
              (String(id) === String(ws.subaccountId) ? "selected" : "") +
              ">" +
              esc(id) +
              "</option>",
          )
          .join("") +
        "</select></label>"
      : "";
    $("ledger").innerHTML =
      '<div class="block">' +
      sub +
      (ws?.address
        ? ' <button id="acctRefresh">刷新链上账户</button> <button id="disconnect">断开连接</button>'
        : "") +
      "<dl>" +
      (!live
        ? pair("模拟现金 / USDC", num(a.cash)) +
          pair("模拟可用余额", num(available(a)))
        : "") +
      pair("钱包", ws?.address || "未连接") +
      pair("子账户权益 / USD", num(p.subaccount_value)) +
      pair("初始保证金余量", num(p.initial_margin)) +
      pair("维持保证金余量", num(p.maintenance_margin)) +
      pair("挂单保证金", num(p.open_orders_margin)) +
      pair(
        "可用保证金（估算 USD）",
        p.initial_margin != null && p.open_orders_margin != null
          ? num(
              Math.max(
                0,
                Number(p.initial_margin) + Number(p.open_orders_margin),
              ),
            )
          : "—",
      ) +
      pair(
        "抵押品余额",
        Array.isArray(p.collaterals)
          ? p.collaterals
              .map(
                (v) => (v.asset_name || v.currency || "") + " " + num(v.amount),
              )
              .join(" / ")
          : "—",
      ) +
      "</dl>" +
      walletRecords() +
      '<p class="hint">' +
      esc(ws?.error || "") +
      "</p></div>";
    if ($("subacct"))
      $("subacct").onchange = (e) =>
        action(() => wallet.selectSubaccount(Number(e.target.value)));
    if ($("acctRefresh"))
      $("acctRefresh").onclick = () => action(() => wallet.refresh());
    if ($("disconnect")) $("disconnect").onclick = () => wallet.disconnect();
    return;
  }
  const pos = s.tab === "positions",
    history = s.tab === "history";
  const orders = live ? ws?.orders || [] : a.orders;
  let rows = pos
    ? (live
        ? (ws?.positions || []).map((x) => [
            x.instrument_name,
            x.amount ?? x.size,
          ])
        : Object.entries(a.positions)
      ).filter((x) => Number(x[1]) !== 0)
    : orders.filter((o) => {
        const status = orderState(o);
        return (
          history ||
          ["open", "partial", "partial_fill", "untriggered"].includes(status)
        );
      });
  const zh = {
    rejected: "已拒绝",
    untriggered: "等待触发",
    algo_active: "执行中",
    open: "挂单",
    partial: "部分成交",
    filled: "已成交",
    cancelled: "已撤单",
    expired: "已到期",
  };
  const body = rows
    .map((r) => {
      if (pos)
        return (
          "<tr><td>" +
          esc(r[0]) +
          "</td><td>" +
          num(r[1]) +
          '</td><td><button class="link" data-close="' +
          esc(r[0]) +
          '" data-size="' +
          esc(r[1]) +
          '">平仓</button></td></tr>'
        );
      const status = orderState(r),
        id = r.id || r.order_id;
      return (
        "<tr><td>" +
        esc(
          r.contract?.id || r.instrument || r.instrument_name || r.contractId,
        ) +
        "</td><td>" +
        ((r.side || r.direction) === "buy" ? "买入" : "卖出") +
        "</td><td>" +
        num(r.limit ?? r.limit_price) +
        "</td><td>" +
        num(r.filled ?? r.filled_amount) +
        " / " +
        num(r.quantity ?? r.amount) +
        "</td><td>" +
        esc(zh[status] || status) +
        "</td><td>" +
        (["open", "partial"].includes(status)
          ? '<button class="link" data-cancel="' + esc(id) + '">撤单</button>'
          : "") +
        "</td></tr>"
      );
    })
    .join("");
  $("ledger").innerHTML = body
    ? '<div class="scroll"><table class="ledgerTable"><thead><tr>' +
      (pos
        ? ["合约", "净数量", "操作"]
        : ["合约", "方向", "限价", "成交 / 委托量", "状态", "操作"]
      )
        .map((k) => "<th>" + k + "</th>")
        .join("") +
      "</tr></thead><tbody>" +
      body +
      "</tbody></table></div>"
    : '<div class="empty">' +
      (live && !ws?.address
        ? "连接测试网钱包后查看账户"
        : pos
          ? "暂无持仓"
          : history
            ? "暂无历史订单"
            : "暂无当前委托") +
      "</div>";
}
function walletRecords() {
  if (!ws?.portfolio || real()) return "";
  const rows = (ws.orders || [])
    .map(
      (o) =>
        "<tr><td>" +
        esc(o.instrument_name) +
        "</td><td>" +
        esc(orderState(o)) +
        "</td><td>" +
        num(o.filled_amount) +
        " / " +
        num(o.amount) +
        "</td></tr>",
    )
    .join("");
  const positions = (ws.positions || [])
    .map(
      (o) =>
        "<tr><td>" +
        esc(o.instrument_name) +
        "</td><td>" +
        num(o.amount) +
        "</td></tr>",
    )
    .join("");
  return (
    '<details><summary>主网订单（只读）</summary><div class="scroll"><table>' +
    rows +
    "</table></div></details><details><summary>主网持仓（只读）</summary><table>" +
    positions +
    "</table></details>"
  );
}
function orderState(o) {
  return o.order_status === "open" && Number(o.filled_amount) > 0
    ? "partial"
    : o.status || o.order_status;
}
async function action(fn) {
  try {
    await fn();
  } catch (e) {
    alertUser(e.message || String(e));
  }
}
function assets() {
  const q = $("search").value.toUpperCase();
  $("assetList").innerHTML =
    s.assets
      .filter((v) => v.includes(q))
      .map(
        (v) =>
          '<button class="assetBtn ' +
          (v === s.symbol ? "active" : "") +
          '" data-symbol="' +
          esc(v) +
          '"><b>' +
          esc(v[0]) +
          "</b>" +
          esc(v) +
          "</button>",
      )
      .join("") || '<div class="empty">暂无标的</div>';
}
function overview() {
  const ex = new Set(s.contracts.map((c) => c.expiry));
  $("assetName").textContent = s.symbol;
  $("coin").textContent = s.symbol[0];
  $("assetSub").textContent =
    s.network === "demo" ? "演示期权市场" : "Derive 期权";
  $("spot").textContent = num(s.spot);
  $("count").textContent = s.loading || s.chainError ? "—" : s.contracts.length;
  $("expCount").textContent = s.loading || s.chainError ? "—" : ex.size;
  $("asof").textContent = stamp(s.updatedAt);
  $("feed").textContent = s.loading
    ? "读取行情中"
    : s.chainError
      ? "行情不可用"
      : s.network === "demo"
        ? "模拟行情"
        : age(s.updatedAt)
          ? "行情过期"
          : "Derive 行情";
  $("footEnv").textContent = s.network.toUpperCase() + " / LOCAL";
}
async function loadMarket(symbol, refreshAssets = false) {
  if (symbol !== s.symbol || refreshAssets) s.strikeInput = s.premiumInput = "";
  const epoch = ++s.epoch;
  s.symbol = symbol;
  s.contracts = [];
  s.loading = true;
  s.chainError = "";
  s.updatedAt = s.spot = s.expiry = null;
  resetTicket();
  overview();
  assets();
  drawChain();
  drawEasy();
  try {
    if (refreshAssets) {
      const list = await api("assets");
      if (epoch !== s.epoch) return;
      s.assets = list;
      if (!s.assets.includes(s.symbol)) s.symbol = s.assets[0] || symbol;
      assets();
    }
    const data = await api("chain", { symbol: s.symbol });
    if (epoch !== s.epoch) return;
    s.contracts = data.contracts.filter((c) => c.expiry > Date.now());
    s.spot = data.spot;
    s.updatedAt = data.updatedAt;
    s.expiry = Math.min(...s.contracts.map((c) => c.expiry));
    s.loading = false;
  } catch (e) {
    if (epoch !== s.epoch) return;
    s.loading = false;
    s.chainError = e.message;
  }
  overview();
  drawChain();
  drawEasy();
  if (s.mode === "pro") {
    let c = atExpiry()
      .filter((c) => c.type === "call")
      .sort(
        (a, b) => Math.abs(a.strike - s.spot) - Math.abs(b.strike - s.spot),
      )[0];
    if (c) await select(c, false);
  }
}
function atExpiry() {
  return s.contracts.filter(
    (c) => c.expiry === s.expiry && c.expiry > Date.now(),
  );
}
function drawChain() {
  const root = $("chain");
  if (s.loading || s.chainError || !s.contracts.length) {
    root.innerHTML =
      '<div class="empty">' +
      (s.loading
        ? "正在读取在市合约…"
        : s.chainError
          ? "读取失败 · " + esc(s.chainError)
          : "暂无未到期合约") +
      (s.chainError ? "<br><button data-demo>打开演示行情</button>" : "") +
      "</div>";
    return;
  }
  const expiries = [...new Set(s.contracts.map((c) => c.expiry))].sort(
    (a, b) => a - b,
  );
  const map = new Map();
  for (const c of atExpiry()) {
    if (!map.has(c.strike)) map.set(c.strike, {});
    map.get(c.strike)[c.type] = c;
  }
  const cols = ["oi", "iv", "mark", "bid", "ask"],
    labels = ["持仓量", "IV %", "标记", "买价", "卖价"];
  const cells = (c, keys) =>
    keys
      .map((k) => {
        const v = c?.[k],
          size = c?.[k + "Size"];
        let label =
          v == null && (k === "bid" || k === "ask") && size === 0
            ? "空盘"
            : num(v, k === "iv" ? 1 : 4);
        return (
          '<td data-id="' +
          esc(c?.id || "") +
          '" class="' +
          (s.c?.id === c?.id ? "selected " : "") +
          (k === "bid" ? "calls" : k === "ask" ? "puts" : "") +
          '" title="' +
          (c && age(c.updatedAt) ? "报价已过期" : "") +
          '">' +
          label +
          (c && age(c.updatedAt) && ["ask", "bid"].includes(k) ? " ◷" : "") +
          "</td>"
        );
      })
      .join("");
  root.innerHTML =
    '<div class="controls"><label for="expiry">到期日</label><select id="expiry">' +
    expiries
      .map(
        (e) =>
          '<option value="' +
          e +
          '" ' +
          (e === s.expiry ? "selected" : "") +
          ">" +
          date(e) +
          " UTC</option>",
      )
      .join("") +
    '</select></div><div class="scroll"><table><thead><tr class="colgroup"><th colspan="5" class="calls">看涨 CALL</th><th class="strike">USD</th><th colspan="5" class="puts">看跌 PUT</th></tr><tr>' +
    [...labels, "行权价", ...labels.toReversed()]
      .map((k) => "<th>" + k + "</th>")
      .join("") +
    "</tr></thead><tbody>" +
    [...map.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(
        ([k, v]) =>
          '<tr class="chainrow">' +
          cells(v.call, cols) +
          '<td class="strike"><button data-strike="' +
          k +
          '">' +
          num(k) +
          "</button></td>" +
          cells(v.put, cols.toReversed()) +
          "</tr>" +
          (s.expanded === k
            ? '<tr><td colspan="11" style="text-align:center">' +
              [v.call, v.put]
                .filter(Boolean)
                .map(
                  (c) =>
                    '<button data-pick="' +
                    esc(c.id) +
                    '">' +
                    esc(name(c)) +
                    "</button>",
                )
                .join(" ") +
              "</td></tr>"
            : ""),
      )
      .join("") +
    '</tbody></table></div><div class="note">报价单位 USDC　 ·　空盘 无挂单　 ·　— 缺数据　 ·　◷ 已过期</div>';
  $("expiry").onchange = (e) => {
    resetTicket();
    s.expiry = Number(e.target.value);
    drawChain();
    if (atExpiry()[0]) select(atExpiry()[0], false);
  };
}
async function select(
  c,
  open = true,
  side = "buy",
  quantity = "1",
  reduce = false,
) {
  resetTicket(s.mode === "easy");
  const seq = s.seq;
  s.c = c;
  s.side = side;
  s.quantity = quantity;
  s.reduce = reduce;
  if (open) $("trade").classList.add("open");
  drawChain();
  drawTicket();
  try {
    const b = await api("book", { id: c.id });
    if (seq !== s.seq) return;
    s.book = b;
    s.limit = String((side === "buy" ? b.asks : b.bids)?.[0]?.[0] ?? "");
  } catch (e) {
    if (seq !== s.seq) return;
    s.ticketError = e.message;
  }
  drawTicket();
}
function args() {
  return {
    contract: s.c,
    book: s.book,
    side: s.side,
    quantity: Number(s.quantity),
    limit: Number(s.limit),
    feeRate: fee(s.c),
    reduceOnly: s.reduce,
    now: Date.now(),
  };
}
function summary() {
  try {
    const a = args();
    const q = quote({ ...a, book: usableBook(s.c, s.book) });
    return (
      pair("预计成交量", num(q.filled) + " / " + num(s.quantity)) +
      pair("预计成交均价", num(q.average)) +
      pair("预估手续费", num(q.fee, 5) + " USDC") +
      pair(
        s.side === "buy" ? "预计成交支出" : "预计成交收入",
        num(q.total) + " USDC",
      )
    );
  } catch (e) {
    return pair("预览", e.message);
  }
}
function drawTicket() {
  const c = s.c,
    b = s.book,
    root = $("ticket");
  if (!c) {
    root.innerHTML = '<div class="empty">选择期权合约查看盘口与限价单</div>';
    return;
  }
  const levels = (rows, cls) =>
    rows
      ?.slice(0, 3)
      .map(
        ([p, n]) =>
          '<tr><td class="' +
          cls +
          '">' +
          num(p, 5) +
          "</td><td>" +
          num(n) +
          "</td></tr>",
      )
      .join("") ||
    '<tr><td colspan="2">' + (rows ? "无挂单" : "缺数据") + "</td></tr>";
  root.innerHTML =
    '<div class="block"><h3>' +
    esc(name(c)) +
    "</h3><small>" +
    esc(
      s.network === "demo"
        ? "模拟盘口"
        : s.network === "testnet"
          ? "测试网盘口"
          : "主网盘口",
    ) +
    " · " +
    esc(
      b
        ? stamp(b.updatedAt) + (age(b.updatedAt) ? " 已过期" : "")
        : s.ticketError || "读取中",
    ) +
    '</small><table class="book"><thead><tr><th>卖盘 / USDC</th><th>数量</th></tr></thead><tbody>' +
    levels(b?.asks, "puts") +
    "</tbody><thead><tr><th>买盘 / USDC</th><th>数量</th></tr></thead><tbody>" +
    levels(b?.bids, "calls") +
    '</tbody></table><div class="seg"><button data-side="buy" class="' +
    (s.side === "buy" ? "active" : "") +
    '">买入</button><button data-side="sell" class="' +
    (s.side === "sell" ? "active" : "") +
    '">卖出</button></div><label class="field">限价 / USDC<input id="limit" type="number" min="0" step="any" value="' +
    esc(s.limit) +
    '"></label><label class="field">数量' +
    (s.reduce ? " · 只减仓" : "") +
    '<input id="quantity" type="number" min="0" step="any" value="' +
    esc(s.quantity) +
    '"></label><dl id="estimate">' +
    summary() +
    '</dl><button class="primary full" id="preview" ' +
    (!b ? "disabled" : "") +
    ">预览" +
    (real() ? "测试网" : "模拟") +
    "委托</button></div>";
  for (const k of ["limit", "quantity"])
    $(k).oninput = (e) => {
      s[k] = e.target.value;
      invalidate();
      $("estimate").innerHTML = summary();
    };
  $("preview").onclick = () => action(preview);
}

function drawEasy() {
  if (s.mode !== "easy") return;
  const protect = s.planMode === "protect",
    ex = [...new Set(s.contracts.map((c) => c.expiry))].sort((a, b) => a - b);
  $("easy").innerHTML =
    '<div class="easyForm"><div class="intentOptions">' +
    [
      ["bull", "我看好上涨"],
      ["bear", "我看好下跌"],
      ["protect", "持仓保护"],
    ]
      .map(
        ([m, t]) =>
          '<button data-planmode="' +
          m +
          '" class="' +
          (m === s.planMode ? "active" : "") +
          '" aria-pressed="' +
          (m === s.planMode) +
          '"><strong>' +
          t +
          "</strong></button>",
      )
      .join("") +
    '</div><section id="intentForm"' +
    (s.planMode ? "" : " hidden") +
    ">" +
    (protect
      ? '<p class="hedgeHint">为已有现货买一份看跌期权。到期跌破行权价时，期权补偿部分现货损失。</p>'
      : "") +
    '<div class="easyFields"><label class="field">选择币种<select id="easySymbol">' +
    (s.assets.length ? s.assets : [s.symbol])
      .map(
        (x) =>
          "<option " +
          (x === s.symbol ? "selected" : "") +
          ">" +
          esc(x) +
          "</option>",
      )
      .join("") +
    "</select></label>" +
    (protect
      ? '<label class="field">保护至（UTC 日末）<input type="date" id="target" value="' +
        esc(s.target) +
        '"></label><label class="field amountField">我想保护的现货数量<b class="unit">' +
        esc(s.symbol) +
        '</b><input id="cover" type="number" min="0" step="any" value="' +
        esc(s.cover) +
        '"></label>'
      : '<label class="field">到期日<select id="easyExpiry">' +
        ex
          .map(
            (x) =>
              '<option value="' +
              x +
              '" ' +
              (x === s.expiry ? "selected" : "") +
              ">" +
              date(x) +
              "</option>",
          )
          .join("") +
        '</select></label><label class="field amountField">我的预算<b class="unit">USDC</b><input type="number" min="0" step="any" id="budget" value="' +
        esc(s.budget) +
        '"></label>') +
    '</div><div class="priceInputs"><label class="field">' +
    (protect ? "跌到什么价位开始保护？（USD）" : "行权价（USD）") +
    '<input id="strikeInput" list="listedStrikes" type="number" min="0" step="any" placeholder="自动选择" value="' +
    esc(s.strikeInput) +
    '"></label>' +
    '<datalist id="listedStrikes">' +
    [
      ...new Set(
        s.contracts
          .filter(
            (c) =>
              c.type === (s.planMode === "bull" ? "call" : "put") &&
              (protect
                ? c.expiry >= Date.parse(s.target + "T23:59:59.999Z")
                : c.expiry === s.expiry),
          )
          .map((c) => c.strike),
      ),
    ]
      .sort((a, b) => a - b)
      .map((k) => '<option value="' + k + '"></option>')
      .join("") +
    "</datalist>" +
    '<label class="field">每单位期权买入限价（USDC）<input id="premiumInput" type="number" min="0" step="any" placeholder="按当前卖盘" value="' +
    esc(s.premiumInput) +
    '"></label></div><button id="findPlans" class="primary" ' +
    (!ex.length ? "disabled" : "") +
    ">" +
    (protect ? "估算保护成本" : "查看报价") +
    '</button><small class="previewHint">' +
    (real()
      ? "先看方案，确认时才需要钱包。"
      : "无需钱包。确认后只使用模拟资金。") +
    '</small><div id="cards" aria-live="polite"></div></section>' +
    (s.chainError
      ? '<p class="hint">行情不可用 · ' +
        esc(s.chainError) +
        " <button data-demo>打开演示行情</button></p>"
      : "") +
    "</div>";
  $("easySymbol").onchange = (e) => loadMarket(e.target.value);
  for (const key of [
    "budget",
    "cover",
    "target",
    "easyExpiry",
    "strikeInput",
    "premiumInput",
  ])
    if ($(key))
      $(key).oninput = (e) => {
        if (key === "easyExpiry") s.expiry = Number(e.target.value);
        else s[key] = e.target.value;
        s.plansSeq++;
        s.formRevision++;
        s.plans = [];
        invalidate();
        $("cards").textContent = "";
        if (key === "target" || key === "easyExpiry") drawEasy();
      };
  $("findPlans").onclick = () => action(findPlans);
}
function usableBook(c, b) {
  return real() ? b : simulationBook(account(), b, c);
}
async function findPlans() {
  const seq = ++s.plansSeq;
  invalidate();
  s.plans = [];
  const root = $("cards");
  root.textContent = "正在核对卖盘深度与费用…";
  const protect = s.planMode === "protect",
    target = Date.parse(s.target + "T23:59:59.999Z");
  if (
    protect
      ? !(target > Date.now() && Number(s.cover) > 0)
      : !(Number(s.budget) > 0)
  ) {
    root.textContent = "请输入有效的" + (protect ? "保护日期和数量" : "预算");
    return;
  }
  const strike = s.strikeInput === "" ? null : Number(s.strikeInput);
  const maxPremium = s.premiumInput === "" ? null : Number(s.premiumInput);
  if (
    $("strikeInput").validity.badInput ||
    $("premiumInput").validity.badInput ||
    [strike, maxPremium].some(
      (v) => v !== null && !(Number.isFinite(v) && v > 0),
    )
  ) {
    root.textContent = "请输入大于零的价格";
    return;
  }
  const listed = s.contracts.filter(
    (c) =>
      c.type === (s.planMode === "bull" ? "call" : "put") &&
      (protect ? c.expiry >= target : c.expiry === s.expiry) &&
      c.expiry > Date.now() &&
      (strike === null || c.strike === strike),
  );
  if (strike !== null && !listed.length) {
    root.textContent = "所选期限没有这个行权价的在市合约";
    return;
  }
  const options = listed
    .filter((c) => !(c.ask == null && c.askSize === 0))
    .sort(
      (a, b) =>
        a.expiry - b.expiry ||
        Number(b.ask != null) - Number(a.ask != null) ||
        Math.abs(a.strike - s.spot) - Math.abs(b.strike - s.spot),
    );
  let errors = 0;
  for (let i = 0; i < options.length && s.plans.length < 3; i += 3) {
    const res = await Promise.all(
      options.slice(i, i + 3).map(async (c) => {
        try {
          const b = await api("book", { id: c.id });
          if (seq !== s.plansSeq) return null;
          if (age(b.updatedAt)) {
            errors++;
            return null;
          }
          return plan({
            contract: c,
            book: usableBook(c, b),
            mode: s.planMode,
            budget: Number(s.budget),
            quantity: Number(s.cover),
            targetDate: s.target,
            strike,
            maxPremium,
            feeRate: fee(c),
            signedUnitFee: real() ? requiredMaxFee : null,
          });
        } catch {
          errors++;
          return null;
        }
      }),
    );
    if (seq !== s.plansSeq) return;
    s.plans.push(...res.filter(Boolean));
  }
  s.plans = s.plans.slice(0, 3);
  root.innerHTML =
    s.plans
      .map(
        (p, i) =>
          '<article class="card"><div class="row"><div><small>' +
          (protect ? "保护成本（含预估费）" : "预估总成本（含费）") +
          "</small><br><strong>" +
          num(p.total, 4) +
          ' USDC</strong></div><button data-plan="' +
          i +
          '">预览委托</button></div><dl>' +
          pair(
            "到期日（UTC）",
            new Date(p.contract.expiry)
              .toISOString()
              .slice(0, 16)
              .replace("T", " "),
          ) +
          pair(
            protect ? "本次保护费用上限" : "期权最大亏损（含费上限）",
            num(p.maxLoss, 5) + " USDC",
          ) +
          (protect
            ? pair("开始补偿", "到期结算价低于 " + num(p.contract.strike)) +
              pair(
                "已报价的保护数量",
                num(p.covered) + " " + p.contract.symbol,
              ) +
              pair(
                "仍未覆盖",
                num(Math.max(0, p.requested - p.covered)) +
                  " " +
                  p.contract.symbol,
              )
            : pair(
                "到期盈亏平衡价（估算）",
                num(
                  p.contract.strike +
                    ((s.planMode === "bull" ? 1 : -1) * p.total) / p.quantity,
                  4,
                ) + " USD",
              )) +
          "</dl>" +
          (protect
            ? '<p class="hint">' +
              (p.later ? "合约晚于目标日到期。" : "") +
              '以下按合约到期日计算。提前卖出取决于当时买盘。</p><div class="scroll"><table><thead><tr><th>到期价</th><th>只持现货</th><th>期权补偿</th><th>保护后净值</th></tr></thead><tbody>' +
              p.scenarios
                .map(
                  (x) =>
                    "<tr><td>" +
                    num(x.price) +
                    "</td><td>" +
                    num(x.spotOnlyValue) +
                    "</td><td>" +
                    num(x.payout) +
                    "</td><td>" +
                    num(x.protectedValue) +
                    "</td></tr>",
                )
                .join("") +
              "</tbody></table></div><small>保护后净值已扣除本次保护成本。</small>"
            : '<p class="hint">' +
              (s.planMode === "bull"
                ? "到期结算价高于这个价格，才有净收益。"
                : "到期结算价低于这个价格，才有净收益。") +
              "</p>") +
          "</article>",
      )
      .join("") ||
    '<div class="empty">' +
      (errors
        ? "部分盘口不可用或已过期，未找到可验证的方案。"
        : maxPremium !== null
          ? "当前限价内没有满足数量或预算的卖盘"
          : protect
            ? "没有符合保护期限、数量且有卖盘的合约。"
            : "没有符合该预算且有卖盘的合约。") +
      "</div>";
  const alternatives = Array.from(root.querySelectorAll("article")).slice(1);
  if (alternatives.length) {
    const more = document.createElement("details");
    more.innerHTML = "<summary>比较其他报价</summary>";
    more.append(...alternatives);
    root.append(more);
  }
}
async function preview() {
  const seq = s.seq,
    formRevision = s.formRevision,
    c = s.c,
    rev = ws?.revision,
    acct = key();
  if (!c) throw Error("请选择合约");
  if (
    real() &&
    (!ws?.address || ws?.subaccountId == null || ws.status !== "ready")
  )
    throw Error("请先连接测试网钱包及子账户");
  const a = args();
  if (
    !Number.isFinite(a.quantity) ||
    a.quantity <= 0 ||
    !Number.isFinite(a.limit) ||
    a.limit <= 0
  )
    throw Error("请填写有效数量和限价");
  if (
    a.quantity < c.minQty ||
    (a.quantity > c.maxQty && c.maxQty != null) ||
    Math.abs(a.quantity / qty(c) - Math.round(a.quantity / qty(c))) > 1e-7 ||
    Math.abs(a.limit / c.tickSize - Math.round(a.limit / c.tickSize)) > 1e-7
  )
    throw Error("数量或限价不符合合约步长");
  const b = await api("book", { id: c.id });
  if (
    seq !== s.seq ||
    formRevision !== s.formRevision ||
    rev !== ws?.revision ||
    acct !== key() ||
    a.quantity !== Number(s.quantity) ||
    a.limit !== Number(s.limit) ||
    a.side !== s.side
  )
    return;
  s.book = b;
  const q = quote({ ...a, now: Date.now(), book: usableBook(c, b) });
  const maxFee = real()
    ? requiredMaxFee(c, a.side, a.quantity, a.limit)
    : typeof a.feeRate === "number"
      ? a.limit * a.feeRate
      : Math.min(
          c.spot * c.takerFeeRate,
          (a.side === "buy"
            ? a.limit
            : Math.max(a.limit, ...b.bids.map((x) => x[0]))) * c.feeCapRate,
        ) +
        c.baseFee / a.quantity;
  if (!Number.isFinite(maxFee)) throw Error("缺少费用参数");
  const unitFee = real() ? maxFee : Math.ceil(maxFee * 1e8) / 1e8;
  if (
    s.mode === "easy" &&
    (!q.complete ||
      (s.planMode !== "protect" &&
        (a.limit + unitFee) * a.quantity > Number(s.budget) + 1e-8))
  )
    throw Error("盘口深度或费用已变化，请重新获取方案");
  s.preview = {
    ...a,
    book: b,
    revision: rev,
    validUntil: Math.min(c.expiry, b.updatedAt + 30000),
    maxFee: unitFee,
    acct,
    clientId: crypto.randomUUID(),
  };
  drawTicket();
  $("confirmBody").innerHTML =
    "<small>" +
    esc(real() ? "DERIVE TESTNET" : "PAPER TRADING") +
    "</small><h2>" +
    esc(real() ? "确认测试网委托" : "确认模拟委托") +
    "</h2><dl>" +
    (s.mode === "easy"
      ? pair("预计共支付（含费）", num(q.total, 5) + " USDC") +
        pair(
          s.planMode === "protect" ? "本次保护费用上限" : "最多可能亏损",
          num(a.quantity * (a.limit + unitFee), 5) + " USDC",
        )
      : "") +
    pair("合约", name(c)) +
    pair("行权价（USD）", num(c.strike, 8)) +
    pair(
      "方向",
      (a.reduceOnly ? "平仓 · " : "") + (a.side === "buy" ? "买入" : "卖出"),
    ) +
    pair("委托数量", num(a.quantity)) +
    pair(a.side === "buy" ? "买入价格上限" : "卖出价格下限", num(a.limit, 8)) +
    pair("当前深度可成交", num(q.filled) + " / " + num(a.quantity)) +
    pair("预估执行均价", num(q.average, 6)) +
    pair("预估手续费", num(q.fee, 6)) +
    pair(
      "每单位 / 全单费用上限",
      num(unitFee, 8) + " / " + num(unitFee * a.quantity, 8),
    ) +
    pair(
      real() && a.reduceOnly ? "未匹配数量（撤销）" : "未匹配数量（挂单）",
      num(q.remaining),
    ) +
    '</dl><p class="hint">' +
    (real()
      ? "使用浏览器钱包签名，成交以交易所回执为准。"
      : "本机模拟撮合。此委托仅更新本地账户。") +
    "</p>";
  $("submit").textContent = real() ? "签名测试网委托" : "确认模拟委托";
  $("confirm").showModal();
}
async function submit() {
  const p = s.preview;
  if (!p || submitting) return;
  if (
    p.acct !== key() ||
    p.revision !== ws?.revision ||
    p.contract.id !== s.c?.id ||
    Date.now() > p.validUntil
  ) {
    invalidate();
    throw Error("预览已失效，请重新预览");
  }
  submitting = true;
  $("submit").disabled = true;
  invalidate();
  try {
    if (real()) {
      const instance = wallet,
        seq = s.seq,
        mode = s.mode,
        formRevision = s.formRevision,
        r = await instance.placeOrder({
          instrument: p.contract.id,
          side: p.side,
          quantity: p.quantity,
          limit: p.limit,
          maxFee: p.maxFee,
          reduceOnly: p.reduceOnly,
          revision: p.revision,
          validUntil: p.validUntil,
          isCurrent: () =>
            seq === s.seq &&
            mode === s.mode &&
            formRevision === s.formRevision &&
            wallet === instance &&
            p.contract.id === s.c?.id &&
            p.side === s.side &&
            p.quantity === Number(s.quantity) &&
            p.limit === Number(s.limit),
        });
      alertUser(
        "交易所回执 · " +
          (r.order?.order_status || r.order?.order_id || "已接收"),
      );
      await instance.refresh();
    } else {
      const r = place(account(), { ...p, now: Date.now() });
      persist();
      alertUser(
        "模拟回执 · " +
          ({ open: "已挂单", partial: "部分成交", filled: "全部成交" }[
            r.status
          ] || r.status),
      );
      s.tab = r.status === "filled" ? "history" : "orders";
    }
    drawAccount();
    drawTicket();
  } finally {
    submitting = false;
    $("submit").disabled = false;
  }
}
function setMode(mode) {
  s.formRevision++;
  s.mode = mode;
  s.plansSeq++;
  invalidate();
  $("chain").hidden = mode !== "pro";
  $("easy").hidden = mode !== "easy";
  $("marketTitle").textContent = mode === "pro" ? "期权链" : "期权交易";
  $("marketLabel").textContent =
    mode === "pro" ? "OPTION CHAIN" : "STRATEGY BUILDER";
  document.body.classList.toggle("simple", mode === "easy");
  document
    .querySelectorAll("[data-mode]")
    .forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
  $("trade").classList.remove("open");
  drawEasy();
  if (mode === "pro" && s.contracts.length && s.c?.expiry !== s.expiry) {
    const calls = atExpiry().filter((c) => c.type === "call");
    const nearest =
      calls.sort(
        (a, b) => Math.abs(a.strike - s.spot) - Math.abs(b.strike - s.spot),
      )[0] || atExpiry()[0];
    if (nearest) select(nearest, false);
  }
}
function changeNetwork(net) {
  wallet?.disconnect();
  s.network = net;
  s.assets = [];
  $("network").value = net;
  initWallet();
  loadMarket("HYPE", true);
}
document.addEventListener("click", (e) =>
  action(async () => {
    const b = e.target.closest("button,td[data-id]");
    if (!b) return;
    const d = b.dataset;
    if (d.mode) setMode(d.mode);
    else if (d.symbol) await loadMarket(d.symbol);
    else if (d.strike) {
      s.expanded = s.expanded === Number(d.strike) ? null : Number(d.strike);
      drawChain();
    } else if (d.pick || d.id) {
      const c = s.contracts.find((c) => c.id === (d.pick || d.id));
      if (c) await select(c);
    } else if (d.side) {
      invalidate();
      s.reduce = false;
      s.side = d.side;
      s.limit = String(
        (s.side === "buy" ? s.book?.asks : s.book?.bids)?.[0]?.[0] ?? "",
      );
      drawTicket();
    } else if (d.tab) {
      s.tab = d.tab;
      drawAccount();
    } else if (d.planmode) {
      s.formRevision++;
      s.planMode = d.planmode;
      s.plansSeq++;
      invalidate();
      drawEasy();
    } else if (d.plan !== undefined) {
      const p = s.plans[Number(d.plan)];
      if (!p) return;
      const rev = ws?.revision,
        acct = key(),
        formRevision = s.formRevision,
        epoch = s.epoch;
      await select(p.contract, false, "buy", String(p.quantity));
      if (
        s.c?.id !== p.contract.id ||
        s.mode !== "easy" ||
        epoch !== s.epoch ||
        formRevision !== s.formRevision ||
        acct !== key() ||
        rev !== ws?.revision
      )
        return;
      s.limit = String(p.limit);
      await preview();
    } else if (d.cancel) {
      if (real()) {
        await wallet.cancelOrder(d.cancel, ws.revision);
        await wallet.refresh();
      } else {
        cancel(account(), d.cancel);
        persist();
      }
      drawAccount();
    } else if (d.close) {
      const symbol = d.close.split("-")[0];
      if (symbol !== s.symbol) await loadMarket(symbol);
      const c = s.contracts.find((c) => c.id === d.close);
      if (!c) throw Error("找不到在市合约");
      setMode("pro");
      s.expiry = c.expiry;
      await select(
        c,
        true,
        Number(d.size) > 0 ? "sell" : "buy",
        String(Math.abs(Number(d.size))),
        true,
      );
    } else if ("demo" in d) changeNetwork("demo");
  }),
);
$("dismiss").onclick = invalidate;
$("confirm").oncancel = () => {
  s.preview = null;
};
$("submit").onclick = () => action(submit);
$("activity").onclick = () => {
  const open = document.body.classList.toggle("activityOpen");
  $("activity").setAttribute("aria-expanded", String(open));
};
$("wallet").onclick = () =>
  action(async () => {
    document.body.classList.add("activityOpen");
    $("activity").setAttribute("aria-expanded", "true");
    s.tab = "account";
    drawAccount();
    if (!ws?.address) await wallet.connect();
    drawAccount();
  });
$("reload").onclick = () => loadMarket(s.symbol, !s.assets.length);
$("search").oninput = assets;
$("network").onchange = (e) => changeNetwork(e.target.value);
$("mobileOpen").onclick = () => $("trade").classList.add("open");
$("mobileClose").onclick = () => $("trade").classList.remove("open");
let ticking = false;
async function tick() {
  if (ticking || s.loading || document.hidden) return;
  ticking = true;
  const epoch = s.epoch,
    seq = s.seq,
    k = key(),
    c = s.c;
  try {
    if (s.preview && Date.now() > s.preview.validUntil) {
      invalidate();
      alertUser("盘口已过期，请重新预览");
    }
    if (!real()) {
      const a = account();
      expireOrders(a);
      const ids = new Set(
        a.orders
          .filter((o) => ["open", "partial"].includes(o.status))
          .map((o) => o.contractId),
      );
      await Promise.all(
        [...ids].map(async (id) => {
          try {
            const b = await api("book", { id });
            if (k === key() && epoch === s.epoch)
              match(a, { contract: a.contracts[id], book: b });
          } catch {}
        }),
      );
      if (k === key()) {
        persist();
        drawAccount();
      }
    }
    if (c) {
      try {
        const b = await api("book", { id: c.id });
        if (seq === s.seq) {
          s.book = b;
          s.ticketError = "";
        }
      } catch (e) {
        if (seq === s.seq) {
          s.book = null;
          s.ticketError = e.message;
          invalidate();
        }
      }
      if (
        seq === s.seq &&
        !["limit", "quantity"].includes(document.activeElement?.id)
      )
        drawTicket();
    }
    if (s.contracts.length) {
      try {
        const data = await api("chain", { symbol: s.symbol });
        if (epoch !== s.epoch) return;
        s.contracts = data.contracts.filter((c) => c.expiry > Date.now());
        s.spot = data.spot;
        s.updatedAt = data.updatedAt;
        const active = s.contracts.find((x) => x.id === s.c?.id);
        if (s.c && !active) resetTicket();
        else if (active) s.c = active;
        if (!s.contracts.some((x) => x.expiry === s.expiry))
          s.expiry = s.contracts[0]?.expiry;
        overview();
        if (document.activeElement?.id !== "expiry") drawChain();
      } catch {
        if (epoch === s.epoch) {
          overview();
          drawChain();
        }
      }
    }
  } finally {
    ticking = false;
  }
}
setInterval(() => action(tick), 12000);
initWallet();
setMode("easy");
loadMarket("HYPE", true);
