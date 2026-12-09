import market from "./market-strings.js";
import errors from "./errors-en.js";

const english = {
  ...errors,
  ...market,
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
