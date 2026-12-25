import { icoon } from "/shared/iconen.js";

/** Je boekingspagina's (src/calendar/boeken.ts): anderen kiezen met een link zelf een vrij moment. Opent vanuit het venster Agenda's. */
const DAGEN = [[1, "ma"], [2, "di"], [3, "wo"], [4, "do"], [5, "vr"], [6, "za"], [0, "zo"]];
const DUUR = [10, 15, 20, 30, 45, 60, 90, 120], PAUZE = [0, 5, 10, 15, 30, 60], VOORAF = [[0, "Mag meteen"], [2, "2 uur"], [24, "1 dag"], [48, "2 dagen"], [168, "1 week"]], WEKEN = [1, 2, 4, 8, 12];
const klok = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, minuten = (s) => { const [u, m] = s.split(":").map(Number); return u * 60 + m; };
const kies = (rijen, nu) => rijen.map(([v, t]) => `<option value="${v}" ${v === nu ? "selected" : ""}>${t}</option>`).join("");

export function createBoeken({ api, esc, me, open, head, act, fault, attempt, $, terug }) {
  let data;
  async function start(vers = true) {
    if (vers) data = await api("/api/boeken");
    if (!data.linksAan) return uit();
    if (!data.paginas.length) return formulier();
    open(`${head("Boekingspagina", "Wie de link heeft, kiest zelf een vrij moment. Van je agenda is alleen te zien wanneer je kunt.")}<ul class="files-acts">${data.paginas.map((p, i) => `<li><button type="button" class="meer-row" data-pagina="${i}"><span class="grow">${esc(p.titel)}<br><small class="muted">${p.aan ? (p.open === 1 ? "1 afspraak" : `${p.open} afspraken`) : "Staat uit"}</small></span>${icoon("rechts", "klein")}</button></li>`).join("")}</ul>${fault}
      <div class="row"><button type="button" class="ghost" data-terug>Agenda's</button><span class="grow"></span><button type="button" class="primary" data-nieuw>Nieuwe pagina</button></div>`);
    $("ul").onclick = (e) => { const i = e.target.closest("[data-pagina]")?.dataset.pagina; if (i) pagina(data.paginas[i]); };
    $("[data-terug]").onclick = () => terug(); $("[data-nieuw]").onclick = () => formulier();
  }
  function uit() {
    if (data.linksRegel) return open(`${head("Boekingspagina", "Een regel van je cloud of je groep staat dit niet toe.")}${fault}`);
    if (!me().owner) return open(`${head("Boekingspagina", "Delen met een link staat uit. De eigenaar van de cloud kan het aanzetten.")}${fault}`);
    open(`${head("Boekingspagina", "Hiermee kiezen anderen zelf een vrij moment in je agenda. Daarvoor moet delen met een link aanstaan. Zet het één keer aan met je wachtwoord.")}
      <form><label>Je wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label><label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label>${fault}<div class="row"><span class="grow"></span><button class="primary">Aanzetten</button></div></form>`);
    $("form").onsubmit = (e) => { e.preventDefault(); const f = e.target.elements; attempt(async () => { await api("/api/security/file-links", { method: "POST", body: { open: true, password: f.password.value, code: f.code.value } }); await start(); }); };
  }
  function pagina(p) {
    open(`${head(p.titel, p.aan ? "Stuur deze link naar wie een afspraak met je wil maken." : "Deze pagina staat uit. De link werkt nu niet.")}${p.aan ? `<label>Link<input readonly value="${esc(p.url)}"></label>` : ""}<ul class="files-acts">
      ${p.aan ? act("kopie", "link", "Link kopiëren") + (navigator.share ? act("stuur", "delen", "Link versturen") : "") + `<li><a class="meer-row" href="${esc(p.url)}" target="_blank" rel="noopener">${icoon("zoek")}<span class="grow">Bekijken zoals een ander</span></a></li>` : ""}
      ${act("wijzig", "palet", "Tijden en duur wijzigen")}${act("aan", p.aan ? "slot" : "vink", p.aan ? "Even uitzetten" : "Weer aanzetten")}${act("weg", "prullenbak", "Verwijderen", "danger")}</ul>${fault}<div class="row"><button type="button" class="ghost" data-terug>Terug</button></div>`);
    $("[data-terug]").onclick = () => start(false);
    const vervang = (nieuw) => { data.paginas = data.paginas.map((x) => (x.id === nieuw.id ? nieuw : x)); pagina(nieuw); };
    $("ul").onclick = (e) => {
      const b = e.target.closest("[data-act]"), a = b?.dataset.act;
      if (a === "kopie") { const i = $("input"); i.select(); navigator.clipboard.writeText(p.url).catch(() => document.execCommand("copy")); b.querySelector(".grow").textContent = "Gekopieerd"; }
      if (a === "stuur") navigator.share({ title: p.titel, url: p.url }).catch(() => {});
      if (a === "wijzig") formulier(p);
      if (a === "aan") attempt(async () => vervang(await api(`/api/boeken/${p.id}`, { method: "PATCH", body: { aan: !p.aan } })));
      if (a === "weg" && confirm("Deze pagina verwijderen? Afspraken die al gemaakt zijn, blijven in je agenda staan.")) attempt(async () => { await api(`/api/boeken/${p.id}`, { method: "DELETE" }); data.paginas = data.paginas.filter((x) => x.id !== p.id); if (data.paginas.length) await start(false); else terug(); });
    };
  }
  async function formulier(p) {
    const k = p ?? data.standaard, agendas = (await api("/api/calendars").catch(() => [])).filter((c) => c.role === "owner");
    open(`${head(p ? "Pagina wijzigen" : "Nieuwe boekingspagina", p ? "" : "Wie de link krijgt, kiest zelf een vrij moment in je agenda.")}<form>
      <label>Naam, ook voor de ander te zien<input name="titel" required maxlength="100" value="${esc(p?.titel ?? "Afspraak maken")}"></label>
      <div class="dagkeuze" role="group" aria-label="Dagen">${DAGEN.map(([n, t]) => `<label><input type="checkbox" name="dag" value="${n}" ${k.dagen.includes(n) ? "checked" : ""}><span>${t}</span></label>`).join("")}</div>
      <div class="row boek-tijd"><label>Van<input name="van" type="time" required step="300" value="${klok(k.van)}"></label><label>Tot<input name="tot" type="time" required step="300" value="${klok(Math.min(k.tot, 1439))}"></label><label>Duur<select name="duur">${kies(DUUR.map((n) => [n, `${n} min`]), k.duur)}</select></label></div>
      <details class="fold"><summary>Meer keuzes</summary>
        <label>Plaats of telefoonnummer<input name="plaats" maxlength="200" value="${esc(k.plaats)}" placeholder="Bijvoorbeeld: ik bel je"></label>
        <div class="row boek-tijd"><label>Vooraf<select name="vooraf">${kies(VOORAF, k.vooraf)}</select></label><label>Pauze<select name="pauze">${kies(PAUZE.map((n) => [n, n ? `${n} min` : "Geen"]), k.pauze)}</select></label><label>Tot over<select name="weken">${kies(WEKEN.map((n) => [n, n === 1 ? "1 week" : `${n} weken`]), k.weken)}</select></label></div>
        ${agendas.length > 1 ? `<label>Komt in agenda<select name="agenda">${kies(agendas.map((c) => [c.id, esc(c.name)]), k.agenda ?? agendas[0].id)}</select></label>` : ""}
        <label class="check"><input type="checkbox" name="heledag" ${k.heledag ? "checked" : ""}> Iets dat de hele dag duurt, houdt die dag bezet</label>
        <label class="check"><input type="checkbox" name="volgt" ${k.volgt ? "checked" : ""}> Agenda's die ik volg tellen ook mee</label></details>
      ${fault}<div class="row"><button type="button" class="ghost" data-terug>Terug</button><span class="grow"></span><button class="primary">${p ? "Opslaan" : "Link maken"}</button></div></form>`);
    $("[data-terug]").onclick = () => (p ? pagina(p) : data.paginas.length ? start(false) : terug());
    $("form").onsubmit = (e) => {
      e.preventDefault(); const f = e.target.elements, getal = (n) => Number(f[n].value);
      const body = { titel: f.titel.value, dagen: [...e.target.querySelectorAll("[name=dag]:checked")].map((x) => Number(x.value)), van: minuten(f.van.value), tot: f.tot.value === "23:59" ? 1440 : minuten(f.tot.value), duur: getal("duur"), plaats: f.plaats.value, vooraf: getal("vooraf"), pauze: getal("pauze"), weken: getal("weken"), heledag: f.heledag.checked, volgt: f.volgt.checked,
        ...(f.agenda ? { agenda: getal("agenda") } : {}), ...(p ? {} : { tz: Intl.DateTimeFormat().resolvedOptions().timeZone }) };
      attempt(async () => { const n = await api(p ? `/api/boeken/${p.id}` : "/api/boeken", { method: p ? "PATCH" : "POST", body }); data.paginas = p ? data.paginas.map((x) => (x.id === n.id ? n : x)) : [...data.paginas, n]; pagina(n); });
    };
  }
  return { start: () => start() };
}
