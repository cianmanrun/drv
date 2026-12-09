import market from "./market-strings.js";
import errors from "./errors-en.js";

const english = {
  ...errors,
  ...market,
  "跌到什么价位开始保护？（USD）": "Protection strike (USD)",
  "行权价（USD）": "Strike price (USD)",
  自动选择: "Choose automatically",
  "每单位期权买入限价（USDC）": "Max premium per unit (USDC)",
  按当前卖盘: "Use current offers",
  请输入大于零的价格: "Enter a price greater than zero.",
  所选期限没有这个行权价的在市合约:
    "No listed contract has this strike and meets your expiry requirement.",
  当前限价内没有满足数量或预算的卖盘:
    "No offer within your price cap meets the quantity or budget requirements.",
  "为已有现货买一份看跌期权。到期跌破行权价时，期权补偿部分现货损失。":
    "Buy a put on the asset you already hold. If it settles below the strike at expiry, the payout offsets part of your spot loss.",
  我想保护的现货数量: "Spot holdings to protect",
  估算保护成本: "Estimate protection cost",
  "保护成本（含预估费）": "Protection cost including estimated fees",
  本次保护费用上限: "Maximum cost of this hedge",
  已报价的保护数量: "Quantity covered by this quote",
  仍未覆盖: "Quantity left unprotected",
  只持现货: "Spot only",
  保护后净值: "With hedge, net",
  "保护后净值已扣除本次保护成本。":
    "Hedged value includes the cost of protection.",
  我的预算: "My budget",
  查看报价: "View quotes",
  期权交易: "Trade options",
  比较其他报价: "Compare other quotes",
  订单与持仓: "Orders and positions",
  "你想用期权做什么？": "What would you like to do?",
  我看好上涨: "I expect a rise",
  我看好下跌: "I expect a fall",
  我想保护持仓: "Protect my holdings",
  "花一笔固定预算，买入看涨期权。": "Buy a call with a fixed budget.",
  "花一笔固定预算，买入看跌期权。": "Buy a put with a fixed budget.",
  "已经持有现货，希望下跌时得到部分补偿。":
    "Offset some losses if the asset I hold falls.",
  选择币种: "Choose an asset",
  查看费用与方案: "See costs and options",
  "无需钱包。确认后只使用模拟资金。":
    "No wallet needed. Confirmed orders use paper funds.",
  "先看方案，确认时才需要钱包。":
    "Explore first. Connect a wallet to confirm an order.",
  "到期盈亏平衡价（估算）": "Estimated break-even at expiry",
  "到期结算价高于这个价格，才有净收益。":
    "At expiry, the settlement price must be above this level for a net gain.",
  "到期结算价低于这个价格，才有净收益。":
    "At expiry, the settlement price must be below this level for a net gain.",
  "预计共支付（含费）": "Estimated total including fees",
  最多可能亏损: "Maximum possible loss",
  期权工作台: "Options terminal",
  行情与交易环境: "Market and trading environment",
  "主网行情 · 模拟下单": "Mainnet · Paper orders",
  "演示行情 · 模拟下单": "Demo · Paper orders",
  "测试网 · 钱包下单": "Testnet · Wallet orders",
  专业交易: "Pro trading",
  简易交易: "Simple trading",
  连接钱包: "Connect wallet",
  正在连接行情: "Connecting to market data",
  期权市场: "Options market",
  "标的指数 / USD": "Index / USD",
  在市合约: "Active contracts",
  到期日数量: "Expiries",
  行情更新时间: "Market update",
  标的市场: "Markets",
  搜索标的: "Search assets",
  期权链: "Option chain",
  刷新行情: "Refresh market data",
  "↻ 刷新": "↻ Refresh",
  交易区: "Order ticket",
  关闭交易区: "Close order ticket",
  当前委托: "Open orders",
  历史订单: "Order history",
  持仓: "Positions",
  账户: "Account",
  模拟账户: "Paper account",
  打开交易区: "Open order ticket",
  返回: "Back",
  确认模拟委托: "Confirm paper order",
};
const keys = Object.keys(english)
  .filter(Boolean)
  .sort((a, b) => b.length - a.length);
const escapePattern = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pattern = new RegExp(keys.map(escapePattern).join("|"), "gu");
export const translate = (text) => text.replace(pattern, (key) => english[key]);
const isChinese = /[\u3400-\u9fff]/;
const originals = new WeakMap();
const attributes = ["placeholder", "title", "aria-label"];
const toggle = document.getElementById("language");
const dialogToggle = document.getElementById("dialogLanguage");
let locale = "zh";
try {
  locale = localStorage.getItem("drv-language") === "en" ? "en" : "zh";
} catch {}

function localize(node, attribute, current) {
  if (!current) return;
  let record = originals.get(node);
  if (!record) {
    if (!isChinese.test(current)) return;
    record = new Map();
    originals.set(node, record);
  }
  const prior = record.get(attribute);
  const source = prior && prior.shown === current ? prior.source : current;
  const shown = locale === "en" ? translate(source) : source;
  record.set(attribute, { source, shown });
  if (shown !== current) {
    if (attribute) node.setAttribute(attribute, shown);
    else node.nodeValue = shown;
  }
}
function update(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    localize(node, "", node.nodeValue);
    return;
  }
  if (
    node.nodeType !== Node.ELEMENT_NODE ||
    ["SCRIPT", "STYLE"].includes(node.tagName) ||
    node === toggle
  )
    return;
  for (const a of attributes) localize(node, a, node.getAttribute(a));
  for (const child of node.childNodes) update(child);
}
function switchLanguage(next) {
  locale = next;
  document.documentElement.lang = next === "en" ? "en" : "zh-CN";
  toggle.textContent = next === "en" ? "中文" : "English";
  toggle.lang = next === "en" ? "zh-CN" : "en";
  toggle.title = next === "en" ? "切换到中文" : "Switch to English";
  toggle.setAttribute("aria-label", toggle.title);
  dialogToggle.textContent = next === "en" ? "ZH" : "EN";
  dialogToggle.setAttribute("aria-label", toggle.title);
  update(document.documentElement);
  try {
    localStorage.setItem("drv-language", next);
  } catch {}
}
toggle.onclick = () => switchLanguage(locale === "en" ? "zh" : "en");
dialogToggle.onclick = toggle.onclick;
switchLanguage(locale);
new MutationObserver((changes) => {
  for (const change of changes) {
    if (change.type === "attributes") {
      if (change.target !== toggle)
        localize(
          change.target,
          change.attributeName,
          change.target.getAttribute(change.attributeName),
        );
    } else if (change.type === "characterData") update(change.target);
    else for (const node of change.addedNodes) update(node);
  }
}).observe(document.documentElement, {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: attributes,
});
