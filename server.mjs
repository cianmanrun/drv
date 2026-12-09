import http from "node:http";
import { readFile } from "node:fs/promises";
import { demoAssets, demoBook, demoChain } from "./demo.mjs";
import { getAssets, getBook, getChain } from "./market.mjs";
import { handleAccount } from "./account-server.mjs";
const types = { html: "text/html", css: "text/css", js: "text/javascript" };
const files = new Set([
  "index.html",
  "style.css",
  "app.js",
  "account.js",
  "engine.js",
  "i18n.js",
  "market-strings.js",
  "errors-en.js",
]);
const port = Number(process.env.PORT || 4173);
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  try {
    if (url.pathname.startsWith("/api/account/")) {
      if (await handleAccount(req, res, url)) return;
    }
    if (req.method !== "GET") {
      res.writeHead(405).end();
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      const network = url.searchParams.get("network") || "mainnet",
        demo = network === "demo";
      if (!["mainnet", "testnet", "demo"].includes(network))
        throw Error("无效环境");
      const symbol = url.searchParams.get("symbol") || "HYPE",
        id = url.searchParams.get("id") || "";
      let result;
      if (url.pathname === "/api/assets")
        result = demo ? demoAssets() : await getAssets(network);
      else if (url.pathname === "/api/chain")
        result = demo ? demoChain(symbol) : await getChain(symbol, network);
      else if (url.pathname === "/api/book")
        result = demo ? demoBook(id) : await getBook(id, network);
      else {
        res.writeHead(404).end();
        return;
      }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(result));
      return;
    }
    const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    if (!files.has(name)) {
      res.writeHead(404).end();
      return;
    }
    const body = await readFile(new URL("./dist/" + name, import.meta.url));
    res.setHeader(
      "Content-Type",
      types[name.split(".").pop()] + "; charset=utf-8",
    );
    res.end(body);
  } catch (e) {
    if (!res.headersSent)
      res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: String(e.message || e).slice(0, 350) }));
  }
});
server.listen(port, "127.0.0.1", () =>
  console.log("DRV Terminal http://127.0.0.1:" + port),
);
