/** Je eigen account en de taal. */
import { $, $$, busy, confirmDlg, dt, esc, formObj, me, ROLE_LABELS, root, setMsg, toast } from "./basis.js";
import { deviceKey, deviceLabel, deviceSign, hasBridge } from "./brug.js";
import { rerender } from "./navigatie.js";
import { api } from "./sessie.js";
import { TALEN } from "./shared/talen.js";

/** De keuze voor deze browser (cookie); zonder keuze geldt de taal van het toestel. */
export function taalKeuze() {
  const nu = /(?:^|;\s*)taal=([a-z]{2})/.exec(document.cookie)?.[1] ?? "auto";
  return `<label>Taal<select id="taal">${[["auto", "Taal van dit toestel"], ...TALEN].map(([t, naam]) => `<option value="${t}" ${t === nu ? "selected" : ""}>${naam}</option>`).join("")}</select></label>`;
}
export function koppelTaal() {
  $("#taal").onchange = async (e) => {
    const r = await fetch(`/taal/kies/${e.target.value}`, { cache: "no-store" }).catch(() => null);
    if (r?.ok) location.reload(); else toast("Dat lukte niet. Probeer het zo opnieuw.");
  };
}

export async function account() {
  const { staff: s } = await api("/v1/admin/me");
  me.staff = s;
  root.innerHTML = `<h1>Mijn account</h1><p class="lead">${esc(s.email)} · ${esc(ROLE_LABELS[s.role])}</p>
    <form class="panel row" id="nf"><label>Naam <small>(klanten zien je voornaam bij antwoorden)</small><input name="name" value="${esc(s.name ?? "")}" maxlength="80"></label><button class="btn">Opslaan</button></form>
    <div class="panel fields">${taalKeuze()}</div>
    <h2>Tweede stap</h2>
    <ul class="list">
      <li><div class="item"><span class="title">Authenticator-app</span><span class="sub">${s.totp ? "Ingesteld" : "Niet ingesteld"}</span>
        <span class="end">${s.totp ? `<button class="btn small danger" id="totpOff">Uitzetten</button>` : `<button class="btn small" id="totpOn">Instellen</button>`}</span></div></li>
      ${s.devices.map((d) => `<li><div class="item"><span class="title">${esc(d.label ?? "Toestel")}</span><span class="sub">Gekoppeld ${dt(d.createdAt)}${d.lastUsedAt ? ` · laatst ${dt(d.lastUsedAt)}` : ""}</span>
        <span class="end"><button class="btn small danger" data-dev="${esc(d.id)}">Ontkoppelen</button></span></div></li>`).join("")}
    </ul>
    ${hasBridge() ? `<p><button class="btn" id="addDev">Deze telefoon koppelen (vingerafdruk)</button></p>` : `<p class="hint">Een telefoon koppel je door dit beheer te openen in de Eigen Cloud-app.</p>`}
    <div id="totpBox"></div>`;
  koppelTaal();
  $("#nf").onsubmit = async (e) => {
    e.preventDefault();
    await busy(e.submitter, async () => { const r = await api("/v1/admin/me/name", { body: formObj(e.target) }); me.staff = r.staff; $("#meLink").textContent = r.staff.name || r.staff.email; toast("Opgeslagen"); });
  };
  const on = $("#totpOn"), off = $("#totpOff"), add = $("#addDev");
  if (on) on.onclick = () => busy(on, async () => {
    const t = await api("/v1/admin/me/totp", { body: {} });
    $("#totpBox").innerHTML = `<div class="panel fields"><div class="qr"><img alt="QR-code voor je authenticator-app" src="data:image/svg+xml;utf8,${encodeURIComponent(t.qrSvg)}"></div>
      <div class="secret">${esc(t.secret.replace(/(.{4})/g, "$1 ").trim())}</div>
      <form class="row" id="tf"><label>Code uit de app<input name="code" class="code-input" inputmode="numeric" maxlength="6" required></label><button class="btn primary">Bevestigen</button></form><p class="msg" id="tm"></p></div>`;
    $("#tf").onsubmit = async (e) => {
      e.preventDefault();
      await busy(e.submitter, async () => { try { await api("/v1/admin/me/totp/confirm", { body: formObj(e.target) }); toast("Authenticator-app ingesteld"); rerender(); } catch (err) { setMsg($("#tm"), err.message); } });
    };
  });
  if (off) off.onclick = async () => {
    if (!(await confirmDlg("Authenticator-app uitzetten?", "Je logt daarna alleen nog in met je gekoppelde telefoon.", "Uitzetten", true))) return;
    await busy(off, async () => { await api("/v1/admin/me/totp", { method: "DELETE" }); rerender(); });
  };
  if (add) add.onclick = () => busy(add, async () => {
    const publicKey = await deviceKey();
    const { challenge } = await api("/v1/admin/me/device/challenge", { body: {} });
    const signature = await deviceSign(challenge);
    await api("/v1/admin/me/device", { body: { publicKey, signature, label: deviceLabel() } });
    toast("Telefoon gekoppeld");
    rerender();
  });
  $$("[data-dev]").forEach((b) => b.onclick = async () => {
    if (!(await confirmDlg("Toestel ontkoppelen?", "Met dit toestel kun je dan niet meer inloggen.", "Ontkoppelen", true))) return;
    await busy(b, async () => { await api(`/v1/admin/me/device/${b.dataset.dev}`, { method: "DELETE" }); rerender(); });
  });
}
