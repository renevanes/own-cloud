/** Servers: je servers, de kaart en de software. */
import { beeldVan, takenVan } from "/shared/apparaat.js";
import { beloofdTot } from "/shared/cra.js";
import { europeMap } from "/shared/europe.js";
import { SITE } from "/shared/hulplink.js";
import { icoon } from "/shared/iconen.js";
import { rolZin } from "/shared/serverindeling.js";
import { foldSections, phoneScreen } from "../features/fold.js";
import { melding } from "../features/melding.js";
import { $, $$, ago, api, esc, eur, fmtDate } from "./basis.js";
import { features } from "./onderdelen.js";
import { onderdeelLink } from "/shared/onderdeellink.js";

const FLAGS = { NL: "🇳🇱", DE: "🇩🇪", FI: "🇫🇮", FR: "🇫🇷", PL: "🇵🇱", SE: "🇸🇪", ES: "🇪🇸", AT: "🇦🇹", CH: "🇨🇭", BE: "🇧🇪", DK: "🇩🇰", NO: "🇳🇴", IT: "🇮🇹" };
const STATUS_NL = { provisioning: "wordt aangemaakt", syncing: "synchroniseert", ready: "actief", removing: "wordt verwijderd", removed: "verwijderd", failed: "mislukt" };
let cluster = null;

/** Telefoon: Servers in uitklapblokken, met de servers open; de kaart en de technische regels blijven op een groot scherm. */
function foldNodes() {
  const tab = $("#tab-nodes");
  if (!phoneScreen() || tab.dataset.folded) return;
  tab.dataset.folded = "1";
  const box = document.createElement("div");
  box.className = "nodes-fold";
  const part = (title, ...els) => { const h = document.createElement("h3"); h.textContent = title; box.append(h, ...els); };
  part("Servers", $("#nodeCards"), $("#eigenApparaten"));
  part("Stand en kosten", $("#clusterSummary"));
  part("Acties", $(".nodes-head .row-actions"));
  $$(".nodes-cols > section").forEach((s) => box.append(...s.childNodes));
  // Het pad erboven (features/terug.js) en wat ermee samenhangt eronder (features/verband.js) blijven staan.
  tab.replaceChildren(...tab.querySelectorAll(":scope > #menuPad"), box, ...tab.querySelectorAll(":scope > .verband"));
  foldSections(box, { open: "Servers" });
}

async function loadCluster() {
  cluster = await api("/api/cluster/status");
  foldNodes();
  if (!cluster.enabled) return;
  const c = cluster;
  const active = c.nodes.filter((n) => !["removed", "failed"].includes(n.status));
  const countries = [...new Set(active.map((n) => n.country).filter(Boolean))];
  const data = active.filter((n) => n.kind === "data").length, witness = active.filter((n) => n.kind === "witness").length;
  const priced = active.filter((n) => n.monthly_cost != null);
  $("#clusterSummary").innerHTML = [
    `<span class="pill ${c.sleeping ? "warn" : "ok"}">${c.sleeping ? "Slaapt" : "Wakker"}</span>`,
    `<span class="pill">Hoofdcloud: <b>${esc(c.nodes.find((n) => n.isLeader)?.place ?? c.leader)}</b></span>`,
    `<span class="pill">${data} ${data === 1 ? "dataserver" : "dataservers"}${witness ? `, ${witness} ${witness === 1 ? "scheidsrechter" : "scheidsrechters"}` : c.opslagstem ? ", je opslag beslist mee" : c.telefoon ? ", je telefoon beslist mee" : ""}</span>`,
    `<span class="pill">${countries.map((x) => FLAGS[x] || x).join(" ")} ${countries.length} ${countries.length === 1 ? "land" : "landen"}</span>`,
    // Niet elke aanbieder geeft een prijs door; dan geen € 0,00 beweren.
    priced.length ? `<span class="pill">${priced.length < active.length ? "vanaf " : ""}${eur(c.monthlyCost)} / maand</span>` : "",
    c.blobQueue ? `<span class="pill warn">${c.blobQueue} bestanden wachten op upload</span>` : "",
    c.recovery?.oldestPendingAt ? `<span class="pill warn">Oudste upload: ${fmtDate(c.recovery.oldestPendingAt)}</span>` : "",
    c.recovery ? `<span class="pill ${c.recovery.verified ? "ok" : "warn"}">Volledig herstel ${c.recovery.verified ? "gecontroleerd" : "nog niet bevestigd"}${c.recovery.verifiedAt ? " · " + fmtDate(c.recovery.verifiedAt) : ""}</span>` : "",
    ...(c.recovery?.results ?? []).map((r) => `<span class="pill ${r.ok ? "ok" : "warn"}">${esc(r.store)}: ${r.checked ?? "?"} bestanden gecontroleerd, ${r.missing ?? "?"} ontbreken, ${r.damaged ?? "?"} beschadigd · ${r.durationMs ?? "?"} ms</span>`),
  ].join("");

  if ($("#nodeMap")) $("#nodeMap").innerHTML = europeMap(active.map((n) => ({ ...n, status: n.status })));
  $("#nodeCards").innerHTML = active.map((n) => {
    const nooit = n.status === "ready" && !n.isSelf && !n.lastContact, stale = n.status === "ready" && !n.isSelf && (nooit || Date.now() - n.lastContact > 15000);
    const roleText = rolZin(n.kind, n.isLeader, data, witness + (c.telefoon || c.opslagstem ? 1 : 0));
    return `<div class="node ${n.isLeader ? "leader" : ""} ${stale ? "down" : ""}">
      <div class="top"><span class="flag">${FLAGS[n.country] || icoon("server")}</span><a class="name" href="${esc(onderdeelLink(n.id))}">${esc(n.place || n.id)}</a></div>
      <div class="meta"><span class="dot ${stale ? "stale" : n.status}"></span>${stale ? nooit ? "nog geen contact" : "onbereikbaar" : STATUS_NL[n.status] || n.status} · ${roleText}<br>
        ${n.monthly_cost != null ? eur(n.monthly_cost) + " per maand · " : ""}${nooit && n.kind === "data" ? "loopt misschien achter" : `contact ${n.isSelf ? "nu (deze server)" : ago(n.lastContact)}`}${n.kind === "data" && n.lag ? ` · ${n.lag} wijzigingen achter` : ""}</div>
      <div class="tech">${esc(n.id)} · ${esc(n.size ?? "")}${n.ipv4 ? " · " + esc(n.ipv4) : ""}${c.update?.nodes?.[n.id]?.version ? " · versie " + esc(c.update.nodes[n.id].version) : ""}</div>
      ${n.mailPortsClosed ? `<p class="warn-text"><small>Mailprogramma's (zoals Thunderbird of Outlook) kunnen deze server niet bereiken: de firewall van deze oudere server laat poort 993 en 465 nog niet door. Vernieuwen zet een nieuwe server op dezelfde plek, met die poorten open; je gegevens gaan vanzelf mee.</small></p>` : ""}
      ${n.status === "ready" ? `<div class="acts"><a class="btn ghost" href="${esc(onderdeelLink(n.id))}" aria-label="Alle gegevens: ${esc(n.place || n.id)}">${icoon("info")}<span>Gegevens</span></a>${n.mailPortsClosed ? `<button class="ghost" data-renew="${n.id}">${icoon("ververs")}Vernieuwen</button>` : ""}${n.kind === "data" && !n.isLeader && !stale ? `<button class="ghost" data-hoofd="${n.id}">${icoon("server")}Hoofdcloud maken</button>` : ""}<button class="ghost" data-move="${n.id}" aria-label="Verhuizen: ${esc(n.place || n.id)}">${icoon("verhuis")}Verhuizen</button><button class="ghost danger" data-remove="${n.id}" aria-label="Opheffen: ${esc(n.place || n.id)}">Opheffen</button></div>` : ""}
    </div>`;
  }).join("");

  // Je telefoon of NAS: geen server, wel iets wat voor je cloud draait. Een oudere server stuurt ze nog niet mee.
  const eigen = c.eigen ?? [], vak = $("#eigenApparaten"); vak.hidden = !c.eigen;
  vak.innerHTML = `<h4>Je eigen apparaten</h4>${eigen.length ? `<p class="muted"><small>Geen servers: staat er een uit, dan werkt je cloud gewoon door.</small></p>
    <div class="node-cards">${eigen.map((a) => `<div class="node"><div class="top"><span class="flag">${icoon(beeldVan(a))}</span><a class="name" href="${esc(onderdeelLink(a.id))}">${esc(a.naam)}</a></div>
      ${takenVan(a).map((t) => `<a class="node-taak${t.let ? " let" : ""}" href="#instellingen/${t.naar}">${icoon(t.icoon)}<span><b>${t.wat}</b>${t.hoe ? `<small>${esc(t.hoe)}</small>` : ""}</span></a>`).join("")}
      <div class="tech">${a.laatst ? `Laatst gezien: ${fmtDate(a.laatst)}` : "Nog niet gezien"}${a.versie ? ` · versie ${esc(a.versie)}` : ""}</div></div>`).join("")}</div>`
    : `<p class="muted">Je telefoon kan ook iets voor je cloud doen: <a href="#instellingen/meebeslissen">meebeslissen bij een storing</a> of <a href="#instellingen/thuiskopie">een kopie bewaren</a>.</p>`}`;

  $("#storeList").innerHTML = c.stores.map((s) => `<div class="store"><span>${FLAGS[s.country] || icoon("opslag")} <a href="${esc(onderdeelLink(s.name))}"><b>${esc(s.name)}</b></a> · ${s.purpose === "backup" ? "back-up (onveranderbaar)" : "werkkopie"}${s.name === c.opslagstem ? ` · <a href="#instellingen/meebeslissen">beslist mee</a>` : ""}</span>
    <span class="${s.uploadedSeq != null && c.lastSeq - s.uploadedSeq > 50 ? "error" : "muted"}">${s.uploadedSeq == null ? "?" : c.lastSeq - s.uploadedSeq === 0 ? "bij" : `${c.lastSeq - s.uploadedSeq} achter`}</span></div>`).join("");

  const f = $("#policyForm");
  if (document.activeElement?.form !== f) {
    f.elements.autoHeal.checked = !!c.policy.autoHeal;
    f.elements.terugNaarHoofd.checked = c.policy.terugNaarHoofd !== false;
    for (const k of ["minDataNodes", "witnesses", "autoReplaceAfterMin"]) f.elements[k].value = c.policy[k];
  }
  renderUpdate(c.update); features.serverversies.teken(c); features.echt.teken(c, loadCluster);
  const JOB = { update: "Bijwerken", spawn: "Server aanmaken", move: "Verhuizen", remove: "Server opheffen", sleep: "Laten slapen", drill: "Back-up testen", snapshot: "Back-up maken" };
  const JST = { pending: "wacht", running: "bezig", done: "klaar", failed: "mislukt" };
  $("#jobList").innerHTML = c.jobs.map((j) => `<li class="${j.status === "failed" ? "error" : ""}"><time>${fmtDate(j.created)}</time><b>${JOB[j.type] ?? esc(j.type)}</b> · ${JST[j.status] ?? esc(j.status)}${j.error && j.status !== "done" ? " — " + esc(j.error) : ""}</li>`).join("") || `<li class="muted">Niets bezig</li>`;
  $("#eventList").innerHTML = c.events.map((e) => `<li class="${e.level}"><time>${fmtDate(e.ts)}</time>${esc(e.message)}</li>`).join("");
}

function renderUpdate(u) {
  if (!u) return;
  const versions = [...new Set(Object.values(u.nodes).map((n) => n.version).filter(Boolean))];
  const line = features.vorigeversie.regel(u) ?? features.bijwerktijd.proef(u) ?? (u.running ? `Je cloud wordt bijgewerkt naar versie <b>${esc(u.running.version ?? u.latest?.version ?? "")}</b>.`
    : u.failed ? `<span class="error">Versie ${esc(u.failed.version)} kwam op ${esc(u.failed.node)} niet goed op (${esc(u.failed.error)}).</span> De update is gestopt; je servers draaien gewoon door op de vorige versie.`
    : u.available && u.volgt ? `De servers die meedoen hebben de nieuwste versie. ${u.volgt.map(esc).join(" en ")} antwoordt nu niet en krijgt versie <b>${esc(u.available)}</b> zodra hij weer meedoet.`
    : u.available && u.wacht && u.mode === "auto" ? `${u.wacht.op.length ? `Versie <b>${esc(u.available)}</b> is beschikbaar, maar ${u.wacht.op.map(esc).join(" en ")} antwoordt nu niet.` : `Versie <b>${esc(u.available)}</b> is beschikbaar, maar er is nu geen reserve.`} ${u.wacht.vanzelf > Date.now() ? `Je cloud wacht tot ${fmtDate(u.wacht.vanzelf)} en gaat dan vanzelf verder.` : "Je cloud gaat zo vanzelf verder."} Met <b>Nu bijwerken</b> kan het meteen. Hij is dan een paar minuten weg.`
    : u.available ? `Versie <b>${esc(u.available)}</b> is beschikbaar. ${esc(features.bijwerktijd.komt(u))}`
    : u.rustig ? "Een nieuwe versie komt vanzelf zodra die een week goed draait." : u.echt?.onecht ? "" : "Dat is de nieuwste versie.");
  const tot = beloofdTot(u.uitgave), taal = document.documentElement.lang, maand = tot && new Date(`${tot}T12:00:00`).toLocaleDateString(taal, { month: "long", year: "numeric" });
  const legacy = Object.entries(u.nodes).filter(([, n]) => n.updater === false).map(([id]) => id);
  $("#updateBox").innerHTML = `<p class="versie-groot">Versie ${versions.map(esc).join(" en ") || esc(u.current)}</p><p>${line}</p><p><a href="#instellingen/voortgang">${u.running ? "Voortgang bekijken" : "Eerdere updates bekijken"}</a> · <a href="#instellingen/watnieuw">Wat is er nieuw</a></p><p class="muted"><small>${maand ? `Veiligheidsupdates komen er in elk geval tot en met ${maand}. ` : ""}<a href="${SITE}${taal === "nl" ? "" : `${taal}/`}veiligheid.html" target="_blank" rel="noopener">Veiligheid en updates</a></small></p>${u.checkError && u.mode !== "uit" ? `<p class="muted"><small>Laatste controle mislukt: ${esc(u.checkError)}</small></p>` : ""}
    ${legacy.length ? `<p class="muted"><small>${legacy.map(esc).join(", ")} ${legacy.length === 1 ? "is" : "zijn"} van vóór het bijwerken op de plek zelf; ${legacy.length === 1 ? "die wordt" : "die worden"} bij een update vervangen door een nieuwe server.</small></p>` : ""}`;
  const f = $("#updateForm");
  if (document.activeElement?.form !== f) {
    f.elements.mode.value = u.mode;
  }
  $(".win small", f).textContent = features.bijwerktijd.zegt(u);
  $("#updateNow").hidden = !(u.available && !u.running && !u.volgt);
  features.vorigeversie.teken(u, loadCluster);
}

function choosePlacement(title, kind) {
  return new Promise((resolve) => {
    const alle = cluster.policy.placement.filter((p) => !p.kind || p.kind === kind);
    const opts = alle.filter((p) => !(kind === "data" && p.provider === "vultr") && !(p.provider === "akamai" && p.region === "eu-central"));
    if (!opts.length) { alert(alle.length ? "Hier komt geen nieuwe server meer. De schijf heeft daar geen slot. Kies een andere aanbieder of plek bij Aanbieders." : "Je cloud weet nog niet waar een nieuwe server mag staan. Stel eerst een aanbieder in bij Aanbieders."); return resolve(null); }
    $("#placeTitle").textContent = title;
    $("#placeSelect").innerHTML = `<option value="auto">Automatisch (spreiden over aanbieders en landen)</option>` +
      opts.map((p, i) => `<option value="${i}">${FLAGS[p.country] || ""} ${esc(p.provider)} / ${esc(p.region)} · ${esc(p.size)}</option>`).join("");
    $("#placeHint").textContent = opts.length < alle.length ? "Sommige plekken staan hier niet: daar komt geen nieuwe server meer, omdat de schijf geen slot heeft. Wat er al staat blijft werken." : "De nieuwe server haalt zelf de versleutelde data op en sluit aan. Dat duurt meestal een paar minuten.";
    const dlg = $("#placeDlg");
    dlg.returnValue = ""; // anders telt Escape als de vorige keuze
    dlg.onclose = () => resolve(dlg.returnValue === "ok" ? ($("#placeSelect").value === "auto" ? "auto" : opts[Number($("#placeSelect").value)]) : null);
    dlg.showModal();
  });
}

async function startJob(type, params = {}) {
  try { await api("/api/cluster/jobs", { method: "POST", body: { type, params } }); await loadCluster(); }
  catch (e) { melding(e.message); }
}

export async function initNodes() {
  $("#addData").onclick = async () => { const p = await choosePlacement("Nieuwe data-node", "data"); if (p) startJob("spawn", { kind: "data", ...(p === "auto" ? {} : p) }); };
  $("#addWitness").onclick = async () => { const p = await choosePlacement("Nieuwe scheidsrechter", "witness"); if (p) startJob("spawn", { kind: "witness", ...(p === "auto" ? {} : p) }); };
  $("#runDrill").onclick = () => startJob("drill");
  $("#runSnapshot").onclick = () => startJob("snapshot");
  $("#sleepCluster").onclick = () => {
    if (confirm("Je cloud laten slapen?\n\nAlles wordt versleuteld weggeschreven en daarna worden ALLE servers verwijderd. Je betaalt dan alleen nog voor opslag.\nWekken doe je met: eigen wake")) startJob("sleep");
  };
  $("#nodeCards").onclick = async (e) => {
    const mv = e.target.closest("[data-move]")?.dataset.move, rm = e.target.closest("[data-remove]")?.dataset.remove, rn = e.target.closest("[data-renew]")?.dataset.renew, hf = e.target.closest("[data-hoofd]")?.dataset.hoofd;
    if (hf) {
      const n = cluster.nodes.find((x) => x.id === hf);
      if (n && confirm(`${n.place || hf} de hoofdcloud maken?\n\nJe cloud is een paar tellen niet te gebruiken. De huidige hoofdcloud wordt de reserve.`)) {
        try { await api("/api/cluster/hoofd", { method: "POST", body: { nodeId: hf } }); } catch (err) { melding(err.message); }
        setTimeout(() => loadCluster().catch(() => {}), 5000);
      }
    }
    if (rn) {
      const n = cluster.nodes.find((x) => x.id === rn);
      if (n && confirm(`${rn} vernieuwen?\n\nEr komt een nieuwe server op dezelfde plek (${n.provider} / ${n.region}). Die haalt de gegevens op en neemt het over; daarna verdwijnt de oude. Dat duurt meestal een paar minuten.`))
        startJob("move", { nodeId: rn, to: { provider: n.provider, region: n.region, size: n.size, ...(n.country ? { country: n.country } : {}), kind: n.kind } });
    }
    if (mv) { const n = cluster.nodes.find((x) => x.id === mv); const p = await choosePlacement(`${mv} verhuizen naar…`, n.kind); if (p) startJob("move", { nodeId: mv, ...(p === "auto" ? {} : { to: p }) }); }
    if (rm && confirm(`${rm} verwijderen? Staat zelfherstel aan, dan komt er vanzelf een andere voor terug.`)) startJob("remove", { nodeId: rm });
  };
  const umsg = (t, ok) => { $("#updateMsg").textContent = t; $("#updateMsg").className = "form-msg " + (ok ? "ok" : "error"); };
  $("#updateForm .win").onclick = () => features.bijwerktijd.open(loadCluster);
  $("#updateForm").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try { await api("/api/cluster/update", { method: "POST", body: { mode: f.elements.mode.value } }); umsg("Opgeslagen.", true); loadCluster(); }
    catch (err) { umsg(err.message, false); }
  };
  $("#updateCheck").onclick = async (e) => {
    e.target.disabled = true;
    try { const r = await api("/api/cluster/update", { method: "POST", body: { check: true } }); const nee = features.echt.gekeken(r.update); umsg(nee ? nee : r.update.available ? `Versie ${r.update.available} is beschikbaar.` : r.update.checkError ? `Kijken mislukt: ${r.update.checkError}` : r.update.rustig ? "Er is nog geen nieuwere versie die een week goed draait." : "Je hebt de nieuwste versie.", !nee && !r.update.checkError); loadCluster(); }
    catch (err) { umsg(err.message, false); } finally { e.target.disabled = false; }
  };
  $("#updateNow").onclick = async (e) => {
    if (!confirm("Je servers nu bijwerken?\n\nEén server tegelijk; je cloud blijft gewoon werken. Een server die niet gezond terugkomt, zet zichzelf terug.")) return;
    e.target.disabled = true;
    try { await api("/api/cluster/update", { method: "POST", body: { now: true } }); umsg("Bijwerken gestart.", true); loadCluster(); }
    catch (err) { umsg(err.message, false); } finally { e.target.disabled = false; }
  };
  $("#policyForm").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    await api("/api/cluster/policy", { method: "PUT", body: { autoHeal: f.elements.autoHeal.checked, terugNaarHoofd: f.elements.terugNaarHoofd.checked, minDataNodes: Number(f.elements.minDataNodes.value), witnesses: Number(f.elements.witnesses.value), autoReplaceAfterMin: Number(f.elements.autoReplaceAfterMin.value) } });
    loadCluster();
  };
  await loadCluster();
  setInterval(() => { if (!$("#tab-nodes").hidden) loadCluster().catch(() => {}); }, 3000);
}
