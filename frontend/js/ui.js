/** Shared DOM helpers: formatting, icons, status chips, timeline, stepper, toasts and QR codes. */
import qrcode from "../vendor/qrcode-generator-2.0.4.mjs";
import { APP_CONFIG } from "./config.js";
import { ROLES, STATUS, addressUrl, txUrl } from "./chain.js";
import { ipfsUrl, parseCertRef } from "./ipfs.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Every on-chain string is user input - always escape before putting it in HTML. */
export function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export const shortAddr = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
export const shortHash = (h) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : "");
export const isZeroAddr = (a) => !a || /^0x0{40}$/i.test(a);

export function fmtTime(unixSeconds) {
  if (!unixSeconds) return "—";
  return new Date(unixSeconds * 1000).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function fmtDate(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate ?? "")) return esc(isoDate || "—");
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** True when an ISO date string (YYYY-MM-DD) is before today. */
export function isExpired(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate ?? "")) return false;
  return new Date(`${isoDate}T23:59:59`) < new Date();
}

// ---------------------------------------------------------------------------------------
// Icons (inline SVG, stroke style)
// ---------------------------------------------------------------------------------------
const ICON_PATHS = {
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  box: '<path d="M21 16V8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.7z"/><path d="M3.3 7 12 12l8.7-5M12 22V12"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.6a1 1 0 0 0-.2-.6l-3.5-4.4a1 1 0 0 0-.8-.4H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  store: '<path d="M3 9 4.5 4h15L21 9"/><path d="M3 9h18v1.5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z"/><path d="M5 12.5V20h14v-7.5"/><path d="M10 20v-5h4v5"/>',
  factory: '<path d="M2 20h20"/><path d="M4 20V10l5 3v-3l5 3V5h4l1 15"/>',
  handoff: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 8.7-8.7M16 7l3 3M14 9l2 2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  wallet: '<path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v3"/><path d="M3 5v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/><path d="M21 12h-4a2 2 0 0 0 0 4h4z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 17h3v3"/>',
  print: '<path d="M6 9V2h12v7"/><rect x="6" y="14" width="12" height="8"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
};

export function icon(name, cls = "") {
  return `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] ?? ""}</svg>`;
}

export const STATUS_ICON = ["box", "shield", "handoff", "truck", "handoff", "store"];

export function statusChip(status) {
  const s = STATUS[status] ?? { label: `Status ${status}`, hint: "" };
  return `<span class="chip status-${status}" title="${esc(s.hint)}">${icon(STATUS_ICON[status] ?? "box")}${esc(s.label)}</span>`;
}

export function halalChip(isCertified) {
  return isCertified
    ? `<span class="chip chip-ok">${icon("check")}Certified</span>`
    : `<span class="chip chip-pending">${icon("clock")}Pending</span>`;
}

// ---------------------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------------------

export function labelFor(address) {
  if (!address) return null;
  const labels = APP_CONFIG.addressLabels ?? {};
  const key = Object.keys(labels).find((k) => k.toLowerCase() === address.toLowerCase());
  return key ? labels[key] : null;
}

/**
 * Renders an address with its role tag(s), e.g. [JAKIM] 0x3C44…93BC.
 * @param {object} ctx  { data: SupplyChainData, chainId, me }
 */
export function addressHtml(address, ctx = {}, { showRoles = true } = {}) {
  if (isZeroAddr(address)) return '<span class="muted">—</span>';
  const roles = showRoles && ctx.data ? ctx.data.rolesOf(address) : [];
  const tags = roles
    .map((r) => `<span class="role-tag role-${r}">${esc(ROLES[r]?.short ?? r)}</span>`)
    .join("");
  const name = labelFor(address);
  const isMe = ctx.me && ctx.me.toLowerCase() === address.toLowerCase();
  const url = ctx.chainId ? addressUrl(ctx.chainId, address) : null;
  const text = `<code title="${esc(address)}">${esc(shortAddr(address))}</code>`;
  return `<span class="addr">${tags}${name ? `<span class="addr-name">${esc(name)}</span>` : ""}${
    url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${text}</a>` : text
  }${isMe ? '<span class="you-tag">you</span>' : ""}</span>`;
}

export function txLinkHtml(chainId, hash, text = null) {
  const url = txUrl(chainId, hash);
  const label = esc(text ?? shortHash(hash));
  return url
    ? `<a class="tx-link" href="${esc(url)}" target="_blank" rel="noopener">${label}${icon("external")}</a>`
    : `<code class="tx-link" title="${esc(hash)}">${label}</code>`;
}

// ---------------------------------------------------------------------------------------
// Batch journey: stepper + timeline
// ---------------------------------------------------------------------------------------

export function stepperHtml(status) {
  return `<ol class="stepper">${STATUS.map((s, i) => {
    const state = i < status ? "done" : i === status ? "current" : "todo";
    return `<li class="step ${state}">
      <span class="step-dot">${state === "todo" ? i + 1 : icon(i < status || status === STATUS.length - 1 ? "check" : STATUS_ICON[i])}</span>
      <span class="step-label">${esc(s.label)}</span>
    </li>`;
  }).join("")}</ol>`;
}

function describeEvent(ev, ctx) {
  const who = addressHtml(ev.actor, ctx);
  switch (ev.name) {
    case "BatchCreated":
      return { icon: "factory", title: "Batch registered by the Producer", body: `${who}<div class="muted small">${esc(ev.productName)}</div>` };
    case "BatchCertified": {
      const { ref, cid } = parseCertRef(ev.halalCertRef);
      return {
        icon: "shield",
        title: "Certified Halal by JAKIM",
        body: `${who}<div class="small">Certificate <strong>${esc(ref)}</strong>${
          cid ? ` · <a href="${esc(ipfsUrl(cid))}" target="_blank" rel="noopener">document on IPFS ${icon("external")}</a>` : ""
        }</div>`,
      };
    }
    case "BatchTransferred":
      return {
        icon: ev.newStatus === 2 ? "truck" : "store",
        title: ev.newStatus === 2 ? "Custody transferred to Distributor" : "Custody transferred to Retailer",
        body: `<div class="handoff">${who}<span class="arrow">${icon("handoff")}</span>${addressHtml(ev.to, ctx)}</div>`,
      };
    case "StatusUpdated":
      return ev.newStatus === 3
        ? { icon: "truck", title: "Shipment in transit", body: who }
        : { icon: "store", title: "Received at the pharmacy", body: who };
    case "CustodyReassigned":
      return {
        icon: "key",
        title: "Custody reassigned by the System Admin",
        body: `<div class="handoff">${addressHtml(ev.from, ctx)}<span class="arrow">${icon("handoff")}</span>${addressHtml(ev.to, ctx)}</div>
          <div class="muted small">The previous holder's role was revoked, so the System Admin moved the batch to another registered stakeholder.</div>`,
      };
    default:
      return { icon: "info", title: ev.name, body: who };
  }
}

export function timelineHtml(events, ctx) {
  if (!events.length) return '<p class="muted">No events found for this batch.</p>';
  return `<ol class="timeline">${events
    .map((ev) => {
      const d = describeEvent(ev, ctx);
      return `<li class="tl-item">
        <span class="tl-icon">${icon(d.icon)}</span>
        <div class="tl-body">
          <div class="tl-head"><strong>${esc(d.title)}</strong><time>${fmtTime(ev.timestamp)}</time></div>
          <div class="tl-who">${d.body}</div>
          <div class="tl-meta">Block #${ev.blockNumber} · tx ${txLinkHtml(ctx.chainId, ev.txHash)}</div>
        </div>
      </li>`;
    })
    .join("")}</ol>`;
}

// ---------------------------------------------------------------------------------------
// QR codes (bonus feature)
// ---------------------------------------------------------------------------------------

/** Draws `text` as a QR code on a canvas (crisp, any size). */
export function drawQr(canvas, text, { size = 220, margin = 2 } = {}) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const cell = Math.max(1, Math.floor(size / (count + margin * 2)));
  const px = cell * (count + margin * 2);
  canvas.width = px;
  canvas.height = px;
  const g = canvas.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, px, px);
  g.fillStyle = "#1f1d18";
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) g.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
    }
  }
  return canvas;
}

export function verifyUrl(batchId, chainId) {
  const url = new URL("verify.html", location.href);
  url.search = new URLSearchParams({ batch: batchId, chain: String(chainId) }).toString();
  return url.toString();
}

// ---------------------------------------------------------------------------------------
// Toasts (transaction progress & errors)
// ---------------------------------------------------------------------------------------

function toastRoot() {
  let root = $("#toasts");
  if (!root) {
    root = document.createElement("div");
    root.id = "toasts";
    root.className = "toasts";
    root.setAttribute("aria-live", "polite");
    document.body.append(root);
  }
  return root;
}

/**
 * toast({ type: "info"|"success"|"error"|"pending", title, html }) -> handle with update()/close().
 * Pending toasts stay until updated; others auto-close.
 */
export function toast({ type = "info", title, html = "", timeout }) {
  const el = document.createElement("div");
  toastRoot().prepend(el);
  let timer;
  const handle = {
    update(next) {
      const t = next.type ?? type;
      el.className = `toast toast-${t}`;
      const ic = { success: "check", error: "alert", pending: "clock", info: "info" }[t];
      el.innerHTML = `<span class="toast-icon">${t === "pending" ? '<span class="spinner"></span>' : icon(ic)}</span>
        <div class="toast-body"><strong>${esc(next.title ?? title)}</strong><div>${next.html ?? ""}</div></div>
        <button class="toast-close" aria-label="Close">${icon("x")}</button>`;
      el.querySelector(".toast-close").onclick = () => handle.close();
      clearTimeout(timer);
      const ms = next.timeout ?? (t === "pending" ? 0 : t === "error" ? 12000 : 6000);
      if (ms) timer = setTimeout(() => handle.close(), ms);
      return handle;
    },
    close() {
      clearTimeout(timer);
      el.remove();
    },
  };
  return handle.update({ type, title, html, timeout });
}

// ---------------------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------------------

export function setBusy(button, busy, busyText = "Working…") {
  if (!button) return;
  if (busy) {
    button.dataset.label ??= button.innerHTML;
    button.innerHTML = `<span class="spinner"></span>${esc(busyText)}`;
    button.disabled = true;
  } else {
    if (button.dataset.label) button.innerHTML = button.dataset.label;
    delete button.dataset.label;
    button.disabled = false;
  }
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast({ type: "success", title: "Copied", html: esc(text), timeout: 2500 });
  } catch {
    /* clipboard blocked - ignore */
  }
}
