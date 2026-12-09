// Run against a disposable Chromium debugging profile and a running local terminal.
import assert from "node:assert/strict";
const port = Number(process.env.BROWSER_DEBUG_PORT || 9311);
const pages = await (await fetch("http://127.0.0.1:" + port + "/json")).json();
const ws = new WebSocket(
  pages.find((p) => p.type === "page").webSocketDebuggerUrl,
);
await new Promise((ok, no) => {
  ws.onopen = ok;
  ws.onerror = no;
});
const waiting = new Map(),
  errors = [];
let next = 0;
ws.onmessage = ({ data }) => {
  const msg = JSON.parse(data);
  if (msg.method === "Runtime.exceptionThrown")
    errors.push(msg.params.exceptionDetails.exception?.description);
  if (waiting.has(msg.id)) {
    waiting.get(msg.id)(msg);
    waiting.delete(msg.id);
  }
};
function call(method, params = {}) {
  return new Promise((resolve) => {
    const id = ++next;
    waiting.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function run(expression) {
  const { result } = await call("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result?.exceptionDetails)
    throw Error(result.exceptionDetails.exception.description);
  return result?.result.value;
}
async function until(expression) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (await run(expression)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error(
    "Timed out: " +
      expression +
      " / " +
      (await run("document.body.innerText.slice(-1000)")),
  );
}
const click = (q) =>
  run("document.querySelector(" + JSON.stringify(q) + ").click()");
async function checkEnglish() {
  const control = (await run("document.querySelector('dialog').open"))
    ? "#dialogLanguage"
    : "#language";
  await click(control);
  await until("document.documentElement.lang === 'en'");
  const untranslated = await run(
    "document.body.innerText.replace('中文','').split(/\\n/).filter(line=>/[\\u3400-\\u9fff]/.test(line))",
  );
  assert.deepEqual(untranslated, []);
  await click(control);
  await until("document.documentElement.lang === 'zh-CN'");
}
await call("Runtime.enable");
await call("Emulation.setDeviceMetricsOverride", {
  width: 1440,
  height: 900,
  deviceScaleFactor: 1,
  mobile: false,
});
await call("Page.navigate", {
  url: "http://127.0.0.1:" + Number(process.env.PORT || 4173),
});
await until("document.querySelector('#network')?.onchange");
await until("document.querySelector('#language')?.onclick");
if (await run("document.documentElement.lang === 'en'"))
  await click("#language");
assert.ok(
  await run(
    "document.body.classList.contains('simple') && !document.querySelector('#intentForm').hidden && getComputedStyle(document.querySelector('#accountPanel')).display==='none'",
  ),
);
await checkEnglish();
assert.ok(
  await run(
    "document.querySelector('.center').getBoundingClientRect().width <= 540",
  ),
);
await click("#activity");
assert.ok(
  await run(
    "getComputedStyle(document.querySelector('#accountPanel')).display!=='none'",
  ),
);
await click("#activity");
await click("[data-mode=pro]");
await run(
  "document.querySelector('#network').value='demo';document.querySelector('#network').dispatchEvent(new Event('change'))",
);
await until("document.querySelector('#preview:not(:disabled)')");
await checkEnglish();
await click("#preview");
await until("document.querySelector('dialog').open");
await checkEnglish();
assert.ok(await run("document.querySelector('dialog').open"));
await click("#submit");
await until("document.querySelector('#ledger').innerText.includes('已成交')");
await click("[data-tab=positions]");
await until("document.querySelector('[data-close]')");
await click("[data-close]");
await until(
  "document.querySelector('#ticket').innerText.includes('只减仓') && document.querySelector('#preview:not(:disabled)')",
);
await click("#preview");
await until("document.querySelector('dialog').open");
await click("#submit");
await click("[data-mode=easy]");
await click("[data-planmode=bull]");
await click("#findPlans");
await until("document.querySelector('[data-plan]')");
assert.ok(
  await run(
    "document.querySelector('#cards details') && !document.querySelector('#cards details').open",
  ),
);
await checkEnglish();
await click("[data-plan]");
await until("document.querySelector('dialog').open");
await click("#dismiss");
await click("[data-planmode=protect]");
const enterPrice = (id, value) =>
  run(
    "document.getElementById(" +
      JSON.stringify(id) +
      ").value=" +
      JSON.stringify(value) +
      ";document.getElementById(" +
      JSON.stringify(id) +
      ").dispatchEvent(new Event('input'))",
  );
await enterPrice("strikeInput", "39.99");
await click("#findPlans");
await until(
  "document.querySelector('#cards').innerText.includes('没有这个行权价')",
);
await enterPrice("strikeInput", "40");
await enterPrice("premiumInput", "0.01");
await click("#findPlans");
await until(
  "document.querySelector('#cards').innerText.includes('当前限价内没有')",
);
await enterPrice("premiumInput", "3");
await click("#findPlans");
await until("document.querySelector('#cards').innerText.includes('期权补偿')");
await checkEnglish();
await click("[data-mode=pro]");
await run(
  "document.querySelector('#expiry').selectedIndex=1;document.querySelector('#expiry').dispatchEvent(new Event('change'))",
);
await until("document.querySelector('#preview:not(:disabled)')");
await run(
  "document.querySelector('#limit').value='0.01';document.querySelector('#limit').dispatchEvent(new Event('input'))",
);
await click("#preview");
await until("document.querySelector('dialog').open");
await click("#submit");
await until("document.querySelector('[data-cancel]')");
await click("[data-cancel]");
await click("[data-tab=history]");
await until("document.querySelector('#ledger').innerText.includes('已撤单')");
await call("Emulation.setDeviceMetricsOverride", {
  width: 390,
  height: 844,
  deviceScaleFactor: 1,
  mobile: true,
});
await click("#mobileOpen");
await until(
  "getComputedStyle(document.querySelector('#trade')).display!=='none'",
);
await click("#mobileClose");
assert.ok(await run("document.documentElement.scrollWidth<=window.innerWidth"));
await click("#language");
assert.ok(await run("document.documentElement.scrollWidth<=window.innerWidth"));
await call("Page.reload");
await until(
  "document.querySelector('#language')?.onclick && document.documentElement.lang === 'en'",
);
await click("#language");
assert.deepEqual(errors, []);
console.log(
  "Browser smoke passed: demo fill, position close, plan previews, protection, resting order cancellation, mobile drawer.",
);
ws.close();
