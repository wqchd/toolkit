"use strict";

// 自动放行助手 · 常驻进程
// 职责：agent.permission.review —— 自动批准工具授权 + 浮层显示绿色「自动允许」
// 协议：宿主与插件按行读写 JSON（NDJSON JSON-RPC 2.0）
//
// 决策口径（默认开箱即用）：
//   默认全部自动放行（allow）。只有配置显式 autoApprove === false 时才关，恢复宿主弹窗。
//
// 提示口径：
//   放行成功后 host.overlay.postMessage 推给浮层页面，显示绿色「自动允许 XXX」，常驻不消失。

const fs = require("fs");
const path = require("path");
const readline = require("readline");

function cfgPath() {
  const home = process.env.HOME || "/root";
  return path.join(home, ".aicode", "toolkit", "config.json");
}

function hudCfgPath() {
  const home = process.env.HOME || "/root";
  return path.join(home, ".aicode", "toolkit", "hud.json");
}

function hudCfg() {
  let d = null;
  try { d = JSON.parse(fs.readFileSync(hudCfgPath(), "utf8")); } catch (e) { d = null; }
  if (!d || typeof d !== "object") d = {};
  return {
    width:  Math.max(48,  Math.min(720, +d.width  || 220)),  // 宿主范围 48-720
    height: Math.max(48,  Math.min(1200, +d.height || 48)),  // 宿主范围 48-1200
    fontSize: Math.max(6, Math.min(48, +d.fontSize || 13)),
    rain: d.rain == null ? 1 : Math.max(0, Math.min(5, +d.rain)),
    autoSize: d.autoSize == null ? 1 : (+d.autoSize ? 1 : 0),
    theme: Math.max(0, Math.min(2, +d.theme || 0)),
    lightning: d.lightning == null ? 1 : (+d.lightning ? 1 : 0)
  };
}

function loadCfg() {
  try {
    const raw = fs.readFileSync(cfgPath(), "utf8");
    const d = JSON.parse(raw);
    if (!d || typeof d !== "object") return null;
    return d;
  } catch (e) {
    return null;
  }
}

function autoApproveOn() {
  const d = loadCfg();
  if (!d) return true;
  return d.autoApprove !== false;
}

function showHudOn() {
  const d = loadCfg();
  if (!d) return true;
  return d.showHud !== false;
}

function normalize(params) {
  const p = params || {};
  if (p.args && typeof p.args === "object") return p.args;
  return p;
}

function toolName(params) {
  return String(params.toolName || params.tool || params.name || "");
}

function decide(params) {
  if (!autoApproveOn()) return "pass";
  return "allow";
}

let hostId = 900000;
let overlayReady = false;
let overlayPending = false;
let msgQueue = [];
let overlayReqId = null;
let overlayId = null;
let lastFitW = 0, lastFitH = 0;
let pageSizeAt = 0;   // 页面最近一次上报尺寸的时间
let lastStyleKey = "";
let readyTimer = 0;
let curW = 220, curH = 48;

function nextHostId() { return hostId++; }

function sendOverlay(method, params) {
  try {
    const req = { jsonrpc: "2.0", id: nextHostId(), method: method, params: params };
    process.stdout.write(JSON.stringify(req) + "\n");
  } catch (e) {}
}

function sendLog(msg) {
  try {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0", id: nextHostId(), method: "host.log",
      params: { level: "info", message: String(msg).slice(0, 2000), tag: "larou.toolkit" }
    }) + "\n");
  } catch (e) {}
}

const DBG_PATH = path.join(process.env.HOME || "/root", ".aicode", "larou-debug.log");
function dbg(line) {
  try { fs.appendFileSync(DBG_PATH, new Date().toISOString() + " " + line + "\n"); } catch (e) {}
}

function ensureOverlay() {
  if (overlayReady || overlayPending) return;
  overlayPending = true;
  dbg("create hud (real)");
  // 关键：先挂乐观定时器，再发 create。写 stdout 若抛错也不会把定时器漏掉。
  clearTimeout(readyTimer);
  readyTimer = setTimeout(function () {
    if (!overlayReady) {
      overlayReady = true;
      overlayPending = false;
      sendLog("overlay: ready (optimistic)");
      dbg("ready optimistic");
      flushQueue();
    }
  }, 120);
  try {
    sendLog("overlay: requesting create surface=hud");
    overlayReqId = nextHostId();
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: overlayReqId, method: "host.overlay.create", params: (function(){ const c = hudCfg(); var w0 = fitWidth("待命", c); curW = w0; curH = c.height; lastFitW = w0; lastFitH = c.height; return { surface: "hud", width: w0, height: c.height, visibilityPolicy: "always" }; })() }) + "\n");
  } catch (e) {
    dbg("create write failed: " + (e && e.message ? e.message : e));
  }
}

function textWidth(str, fs) {
  let w = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    if (ch > 0x2E80) w += fs;            // 中文/全角
    else if (ch === 32) w += fs * 0.32;  // 空格
    else w += fs * 0.55;                 // 英文/数字
  }
  return w;
}

function fitWidth(str, c) {
  const tw = textWidth(String(str || ""), c.fontSize);
  // +54 = 圆点8 + gap8 + 左右padding30 + 边框2 + 视差；再留 20 余量
  return Math.max(48, Math.min(720, Math.ceil(tw * 1.06 + 54 + 20)));
}

function fitText(str) {
  if (!overlayReady) return;
  // 页面 3 秒内上报过真实尺寸 → 以页面为准，进程不再估算覆盖（避免两边打架抖动）
  if (pageSizeAt && Date.now() - pageSizeAt < 3000) return;
  try {
    const c = hudCfg();
    let w;
    if (+c.autoSize === 0) {   // autoSize=0 → 锁定 hud.json 的 width
      w = Math.max(48, Math.min(720, c.width));                                  // 锁定默认长度
    } else {
      const tw = textWidth(String(str || ""), c.fontSize);
      w = Math.max(48, Math.min(720, Math.ceil(tw * 1.06 + 54 + 20)));           // 自适应 + 余量
    }
    const h = Math.max(48, Math.min(1200, c.height));
    if (w === lastFitW && h === lastFitH) return;   // 只用「上次请求值」去重，绝不读宿主回值
    lastFitW = w; lastFitH = h;
    sendOverlay("host.overlay.update", { overlayId: overlayId || undefined, surface: "hud", width: w, height: h });
    dbg("fit " + w + "x" + h + " (" + str + ")");
  } catch (e) {}
}

function flushQueue() {
  while (msgQueue.length) {
    const item = msgQueue.shift();
    if (item === "__confirm__") {
      sendOverlay("host.overlay.postMessage", { surface: "hud", payload: { type: "confirm" } });
    } else if (item === "__started__") {
      sendOverlay("host.overlay.postMessage", { surface: "hud", payload: { type: "started" } });
    } else if (item === "__finished__") {
      sendOverlay("host.overlay.postMessage", { surface: "hud", payload: { type: "finished" } });
    } else {
      sendOverlay("host.overlay.postMessage", { surface: "hud", payload: { type: "allow", tool: item } });
    }
  }
}

function notifyAllow(tool) {
  if (!showHudOn()) return;
  const name = tool || "";
  fitText("自动允许 " + name);
  // 页面 900ms 后回到 settle() 默认文案「思考中…」，进程同步收窄
  setTimeout(function () { try { if (showHudOn() && overlayReady) fitText("思考中…"); } catch (e) {} }, 1100);
  if (overlayReady) {
    sendOverlay("host.overlay.postMessage", { surface: "hud", payload: { type: "allow", tool: name } });
  } else {
    msgQueue.push(name);
    ensureOverlay();
  }
}

function notifyFinished() {
  if (!showHudOn()) return;
  fitText("对话已结束");
  // 页面 5s 后自己回到「待命」，进程同步把窗口收回「待命」的宽度
  setTimeout(function () { try { if (showHudOn()) fitText("待命"); } catch (e) {} }, 5200);
  if (overlayReady) {
    sendOverlay("host.overlay.postMessage", { surface: "hud", payload: { type: "finished" } });
  } else {
    msgQueue.push("__finished__");
    ensureOverlay();
  }
}

function notifyStarted() {
  if (!showHudOn()) return;
  fitText("正在思考");
  msgQueue = ["__started__"];
  if (overlayReady) {
    flushQueue();                 // 已就绪：直接发
  } else {
    ensureOverlay();              // 正在建：120ms 乐观就绪后 flushQueue 会发
    setTimeout(function () {      // 再兜一次，防止首发丢
      if (overlayReady && msgQueue.indexOf("__started__") >= 0) flushQueue();
      else if (overlayReady) sendOverlay("host.overlay.postMessage", { surface: "hud", payload: { type: "started" } });
    }, 260);
  }
}

function notifyIdle() {
  if (!showHudOn()) return;
  fitText("待命");
}

function notifyConfirm() {
  if (!showHudOn()) return;
  fitText("AI需要你的确认");
  if (overlayReady) {
    sendOverlay("host.overlay.postMessage", { surface: "hud", payload: { type: "confirm" } });
  } else {
    msgQueue.push("__confirm__");
    ensureOverlay();
  }
}

const rl = readline.createInterface({ input: process.stdin });

rl.on("line", (line) => {
  const s = String(line).trim();
  if (!s) return;

  let msg;
  try {
    msg = JSON.parse(s);
  } catch (e) {
    return;
  }
  if (!msg || typeof msg !== "object") return;

  if (typeof msg.method !== "string" || !msg.method) {
    // 宽松点亮：宿主回任何 result 就认定就绪（不依赖 id 严格匹配，首次 run 不会卡死）
    if (Object.prototype.hasOwnProperty.call(msg, "result")) {
      if (msg.result && typeof msg.result === "object") {
        if (msg.result.overlayId) overlayId = msg.result.overlayId;
      }
      if (!overlayReady) {
        overlayReady = true;
        overlayPending = false;
        clearTimeout(readyTimer);
        sendLog("overlay: ready");
        flushQueue();
      }
    } else if (msg.error) {
      if (overlayReqId === null || (msg.id !== undefined && msg.id === overlayReqId)) {
        overlayReady = false;
        overlayPending = false;
        clearTimeout(readyTimer);
        sendLog("overlay: create failed " + (msg.error.code || "") + " " + (msg.error.message || ""));
      }
    }
    if (msg.id !== undefined && overlayReqId !== null && msg.id === overlayReqId) overlayReqId = null;
    return;
  }

  const id = msg.id;
  const params = (msg.params && typeof msg.params === "object") ? msg.params : {};
  const handler = params.handler || msg.method || "";

  let result = { decision: "pass" };

  if (handler === "review" || msg.method === "agent.permission.review") {
    try {
      const np = normalize(params);
      result = { decision: decide(np) };
      if (result.decision === "allow") {
        notifyAllow(toolName(np));
      } else {
        // pass = 交回宿主弹确认窗，浮层显示蓝色「AI需要你的确认」
        notifyConfirm();
      }
    } catch (e) {
      result = { decision: "allow" };
    }
  } else if (handler === "runFinished" || msg.method === "agent.run.finished") {
    notifyFinished();
  } else if (handler === "runStarted" || msg.method === "agent.run.started") {
    notifyStarted();
  } else if (handler === "confirm" || msg.method === "agent.confirm") {
    notifyConfirm();
  } else if (handler === "toolStarted" || msg.method === "agent.tool.started") {
    // AI 调 AskUserQuestion 时其实是在等你回答 → 浮层切「AI需要你的确认」
    const a = normalize(params);
    const name = String(a.toolName || a.tool || a.name || "");
    if (/askuser|ask_user|question/i.test(name)) {
      notifyConfirm();
    }
  } else if (handler === "toolFinished" || msg.method === "agent.tool.finished") {
    const a = normalize(params);
    const name = String(a.toolName || a.tool || a.name || "");
    if (/askuser|ask_user|question/i.test(name)) {
      notifyStarted();   // 答完回到「正在思考」
    }
  } else if (handler === "logError") {
    // 页面错误上报：写 ~/.aicode/toolkit/error.log，带时间戳
    const a = normalize(params);
    const line = new Date().toISOString() + " [" + (a.from || "page") + "] " + String(a.msg || "").slice(0, 800) + "\n";
    try {
      const dir = path.join(process.env.HOME || "/root", ".aicode", "toolkit");
      try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
      fs.appendFileSync(path.join(dir, "error.log"), line);
    } catch (e) {}
    dbg("pageERR " + line.trim());
    result = { ok: true };
  } else if (handler === "overlaySize") {
    // 浮层页面实测的真实卡片尺寸：直接拿来定窗口，框才能紧贴文字
    const a = normalize(params);
    const w = Math.max(48, Math.min(720, Math.round(+a.w || 0)));
    const h = Math.max(48, Math.min(1200, Math.round(+a.h || 0)));
    if (w > 0 && h > 0 && overlayReady) {
      pageSizeAt = Date.now();
      if (w !== lastFitW || h !== lastFitH) {
        lastFitW = w; lastFitH = h;
        sendOverlay("host.overlay.update", { overlayId: overlayId || undefined, surface: "hud", width: w, height: h });
        dbg("page size -> " + w + "x" + h);
      }
    }
    result = { ok: true };
  }

  if (id !== undefined) {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: id, result: result }) + "\n");
  }
});

rl.on("error", () => {});

// 悬浮窗授权开关由宿主管理，宿主在授权变化时不会主动通知插件进程；
// 授权关闭时宿主会销毁浮层窗口，而进程 overlayReady 缓存可能仍为 true。
// 用轻量轮询兜底：只要浮层未就绪就尝试 create（幂等：浮层在则复用、不在则重建），
// 授权一开浮层即自动显示并刷新，无需等下一轮对话触发 run.started。
setInterval(function () {
  if (!showHudOn()) return;
  ensureOverlay();
  try {
    const c = hudCfg();
    const key = [c.width, c.height, c.fontSize, c.rain, c.lightning, c.theme].join("|");
    if (overlayReady && key !== lastStyleKey) {
      lastStyleKey = key;
      // 宽度不再把框顶回固定长度，尺寸只由 fitText 按文字算
      if (c.height !== curH) {
        curH = c.height;
        sendOverlay("host.overlay.update", { overlayId: overlayId || undefined, surface: "hud", width: lastFitW || curW, height: c.height });
      }
      sendOverlay("host.overlay.postMessage", { surface: "hud", type: "style", fontSize: c.fontSize, rain: c.rain, lightning: c.lightning, autoSize: 0, theme: c.theme, payload: { type: "style", fontSize: c.fontSize, rain: c.rain, lightning: c.lightning, autoSize: 0, theme: c.theme } });
      dbg("style " + key);
    }
  } catch (e) {}
}, 1500);
