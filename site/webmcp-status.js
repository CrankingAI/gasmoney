// Shows humans what webmcp.js did: whether this browser speaks WebMCP, which tools are live,
// and every tool an agent calls, by name only (arguments can carry an address). It only draws,
// with textContent; webmcp.js owns registration. A page can't see an agent arrive: the draft
// hides that on purpose, so the first sign of one is a tool call.

const $ = (id) => document.getElementById(id);
const state = () => window.__gasmoneyWebMCP ?? { checked: false, registeredInto: [], calls: [] };
const agentCalls = () => state().calls.filter((c) => c.source === "agent");

function hintForThisBrowser() {
  const brands = (navigator.userAgentData?.brands ?? []).map((b) => b.brand).join(" ");
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return "Every iOS browser runs on WebKit, and WebKit has no WebMCP yet.";
  if (/Edg\//.test(ua) || /Microsoft Edge/.test(brands)) return "In Edge, search edge://flags for “WebMCP” and enable it, then reload.";
  if (/Chrome\//.test(ua) && !/Firefox\//.test(ua)) return "Desktop Chrome has WebMCP behind an origin trial; to try it here, search chrome://flags for “WebMCP”, enable it, then reload.";
  return "Firefox and Safari have no WebMCP yet.";
}

function render() {
  const s = state();
  const live = s.registeredInto.length > 0;
  const calls = agentCalls();
  const last = calls.at(-1);

  const support = $("webmcp-support");
  if (support) {
    support.textContent = live
      ? `WebMCP is live in this browser: ${s.tools.length} tools registered in ${s.registeredInto.join(" and ")}. An AI agent in this browser can call them now.`
      : s.checked
        ? `This browser doesn't speak WebMCP (it has no document.modelContext, the registry an agent finds tools in), so an agent here can't call these tools. ${hintForThisBrowser()} The tools still run from DevTools with gmTool().`
        : "Checking whether this browser speaks WebMCP…";
    support.dataset.state = live ? "live" : s.checked ? "absent" : "checking";
  }

  for (const li of document.querySelectorAll("#webmcp-tools li[data-tool]")) {
    const tags = li.querySelector(".tags");
    if (!tags) continue;
    const n = calls.filter((c) => c.tool === li.dataset.tool).length;
    const bits = [];
    if (live) bits.push(Object.assign(document.createElement("span"), { className: "pill", textContent: "live" }));
    if (n) bits.push(Object.assign(document.createElement("span"), { className: "pill called", textContent: `called ×${n}` }));
    tags.replaceChildren(...bits);
  }

  const line = $("webmcp-line");
  if (line) {
    const parts = [];
    if (live) parts.push(`WebMCP: ${s.tools.length} tools live for AI agents in this browser.`);
    else if (s.checked) parts.push("This browser doesn't speak WebMCP, so an AI agent here can't use this page's tools.");
    if (last) parts.push(`Last agent call: ${last.tool}.`);
    line.replaceChildren();
    if (parts.length) {
      line.append(parts.join(" ") + " ");
      line.append(Object.assign(document.createElement("a"), { href: "#agents", textContent: "About the tools" }));
    }
  }
}

// ── The corner notice: one region, updated in place, kept until dismissed ─
let lastSpoken = "";
function announce(text) {
  if (text === lastSpoken) text += " "; // screen readers skip identical repeats
  lastSpoken = text;
  if (typeof document.ariaNotify === "function") {
    document.ariaNotify(text);
    return;
  }
  const live = $("webmcp-live");
  if (live) {
    live.textContent = "";
    requestAnimationFrame(() => (live.textContent = text));
  }
}

function showNotice(call) {
  const box = $("agent-notice");
  const text = $("agent-notice-text");
  if (!box || !text) return;
  const n = agentCalls().length;
  const message = `An AI agent called ${call.tool} on this page${n > 1 ? ` (${n} calls so far)` : ""}.`;
  text.textContent = message;
  if (typeof box.showPopover === "function") {
    box.hidden = false;
    if (!box.matches(":popover-open")) box.showPopover();
  } else {
    box.hidden = false;
  }
  announce(message);
}

$("agent-notice-dismiss")?.addEventListener("click", () => {
  const box = $("agent-notice");
  if (typeof box.hidePopover === "function" && box.matches(":popover-open")) box.hidePopover();
  else box.hidden = true;
});

document.addEventListener("gasmoney:webmcp-ready", render);
document.addEventListener("gasmoney:webmcp-registered", render); // a late context upgrades "absent" to "live"
document.addEventListener("gasmoney:webmcp-call", (e) => {
  render();
  if (e.detail?.source === "agent") showNotice(e.detail);
});
render();
