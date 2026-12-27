/** De adressendienst op deze server. */
import { $, $$, busy, confirmDlg, dateStr, dt, errorBox, esc, root, toast } from "./basis.js";
import { rerender } from "./navigatie.js";
import { api } from "./sessie.js";

const NAAM_STATUS = { actief: "In gebruik", bezig: "Wordt aangemaakt", vrijgegeven: "Vrijgegeven" };
export async function adressen() {
  const r = await api("/v1/admin/adressendienst");
  const st = r.status;
  const ab = r.aanbieders;
  root.innerHTML = `<h1>Gratis-adressendienst</h1>
    <p class="lead">Deze server geeft gratis adressen (naam.${esc(st.zone)}) uit aan alle aanbieders op de lijst. Klanten houden zo hun adres als ze overstappen. Hij draait op ${esc(r.publicUrl)}.</p>
    <div class="cards"><div class="card ${st.zoneOk === false ? "bad" : ""}"><span class="muted">Gedeelde zone</span><span class="big">${esc(st.zone)}</span><small class="muted">${st.zoneOk === true ? "staat bij deSEC" : st.zoneOk === false ? "niet gevonden bij deSEC" : "deSEC niet bereikbaar"}</small></div>
      <div class="card"><span class="muted">In gebruik</span><span class="big">${st.namen.actief}</span></div>
      <div class="card"><span class="muted">Vrijgegeven</span><span class="big">${st.namen.vrijgegeven}</span></div></div>
    <h2>Aanbieders</h2>${ab.error ? errorBox(ab.error) : `<ul class="list">${ab.aanbieders.map((a) => `<li><div class="item"><span class="title">${esc(a.naam)}</span><span class="sub">${esc(a.url)}</span><span class="end"><span class="chip ${a.sleutel ? "" : "warn"}">${a.sleutel ? "sleutel klopt" : "geen geldige sleutel"}</span> <small class="muted">${a.namen === 1 ? "1 adres" : `${a.namen} adressen`}</small></span></div></li>`).join("") || `<li class="empty">Nog niemand op de lijst.</li>`}</ul>`}
    <h2>Adressen</h2><ul class="list">${r.namen.map((n) => `<li><div class="item"><span class="title">${esc(n.naam)}</span><span class="sub">${esc(NAAM_STATUS[n.status] ?? n.status)}${n.status === "vrijgegeven" ? ` · weer vrij vanaf ${dateStr(new Date(n.vrijVanaf).toISOString().slice(0, 10))}` : ` · ${esc(n.dienst ?? "")}${n.ref ? ` (${esc(n.ref)})` : ""} · sinds ${dt(n.createdAt)}`}</span>
      <span class="end"><button class="btn small" data-log="${esc(n.naam)}">Logboek</button>${n.status !== "vrijgegeven" ? ` <button class="btn small danger" data-free="${esc(n.naam)}">Vrijgeven…</button>` : ""}</span></div></li>`).join("") || `<li class="empty">Nog geen adressen uitgegeven.</li>`}</ul>
    <h2>Logboek</h2><div id="alog"><button class="btn" data-log="">Laatste gebeurtenissen</button></div>`;
  $$("[data-log]").forEach((b) => b.onclick = () => busy(b, async () => {
    const l = await api(`/v1/admin/adressendienst/logboek${b.dataset.log ? `?naam=${encodeURIComponent(b.dataset.log)}` : ""}`);
    $("#alog").closest("details")?.setAttribute("open", "");
    $("#alog").innerHTML = `<ul class="events">${l.logboek.map((e) => `<li><time>${dt(e.at)}</time>${esc(e.actie)} ${esc(e.naam ?? "")} <small class="muted">${esc(e.dienst ?? "")}</small>${e.detail ? ` <code>${esc(e.detail.slice(0, 200))}</code>` : ""}</li>`).join("") || `<li class="muted">Nog niets.</li>`}</ul>`;
    $("#alog").scrollIntoView({ behavior: "smooth" });
  }));
  $$("[data-free]").forEach((b) => b.onclick = async () => {
    const naam = b.dataset.free;
    if (!(await confirmDlg(`${naam} vrijgeven?`, "Het token van de aanbieder wordt ingetrokken, de verwijzing en de zone (met alle records van de klant) gaan weg. De naam is daarna 30 dagen niet opnieuw uit te geven. Doe dit alleen als de aanbieder het zelf niet meer kan.", "Vrijgeven", true))) return;
    await busy(b, async () => { const x = await api(`/v1/admin/adressendienst/namen/${encodeURIComponent(naam)}/vrijgeven`, { body: { sure: true } }); toast(`${x.naam} vrijgegeven`); rerender(); });
  });
}
