import { icoon } from "/shared/iconen.js";
import { datumTijd } from "/shared/weergave.js";
import { foldSections } from "./fold.js";

/**
 * Andere clouds (src/verbonden): iemand met een eigen cloud leren kennen met een link, zien wat jullie delen en weer stoppen. Delen zelf
 * kan ook vanaf een agenda, takenlijst, map, bestand of album (delen.js); wie je hier kent, staat daar in de lijst. Iemand met Nextcloud voeg je
 * toe met een adres (src/verbonden/nextcloud.ts): `nextcloud` bij zo iemand is het adres dat diegene van jou krijgt.
 */
const SOORT = { calendar: "Agenda", tasklist: "Takenlijst", file: "Map of bestand", album: "Album" };
/** Wat bij de ander blijft staan, en waar je het hier opent. */
const WAAR = { file: "#bestanden/elders/", album: "#fotos/album/cloud:" };
const vandaag = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const eindeVanDag = (dag) => { const d = new Date(`${dag}T00:00`); d.setDate(d.getDate() + 1); return d.getTime() - 1; }; // die hele dag telt nog mee

function createVerbonden({ api, esc, me, section, houdBij, reloadShared, melding }) {
  const root = section("verbonden", "Andere clouds"), dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "verbondenDlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s), dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
  const kop = (t) => `<div class="row"><h3 class="grow">${esc(t)}</h3><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const open = (html) => { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); }, fold = {};
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-dicht]")) dialog.close(); });
  const stuur = (pad, method = "POST", body = undefined) => api(pad, { method, body });
  /** Een knop die even bezig is; een fout komt in het venster. */
  async function doe(b, f) { b.disabled = true; $(".error").textContent = ""; try { await f(); } catch (err) { if (b.isConnected) b.disabled = false; const vak = $(".error"); if (vak) vak.textContent = err.message; } }
  const opnieuw = () => { reloadShared().catch(() => {}); return laad(); };
  let d = null, wie = null; // wie = van wie het venster openstaat

  // ───────── Het scherm ─────────

  const recht = (x) => [SOORT[x.soort], x.rol === "write" ? "samen wijzigen" : "alleen bekijken", x.tot && `tot en met ${dag(x.tot)}`].filter(Boolean).join(" · ");
  function stand(m) {
    if (m.gestopt) return "Heeft de verbinding verbroken";
    if (m.fout) return m.fout;
    const n = m.deelt.length + m.krijgt.filter((x) => !x.open).length;
    return n === 0 ? "Jullie delen nog niets" : n === 1 ? "Jullie delen 1 ding" : `Jullie delen ${n} dingen`;
  }
  const uitleg = `<h3>Hoe werkt het?</h3><p>Jij maakt een link en stuurt die zelf aan iemand met een eigen cloud. De link werkt één keer. Daarna kennen jullie clouds elkaar.</p><p>Kennen is nog niet delen. Je kiest per agenda, takenlijst, map, bestand of album wat de ander krijgt, en de ander moet het eerst aannemen.</p>
    <p>Van een agenda of takenlijst krijgt de ander een kopie die vanzelf meegaat, meestal binnen een halve minuut. Wijzigen jullie tegelijk hetzelfde, dan geldt de laatste wijziging.</p>
    <p>Mappen, bestanden en albums blijven in de cloud van wie ze deelt, en tellen alleen daar mee in de ruimte. De ander vindt ze bij Bestanden, Gedeeld met mij, en bij Foto's, Albums, en kan er zelf een kopie van bewaren. Van een album gaan alleen de eigen foto's van de eigenaar mee, zonder de plaats waar ze gemaakt zijn.</p><p>Stop je met delen, dan krijgt de andere cloud meteen niets meer en verdwijnt het daar. Kopieën die de ander zelf bewaarde, houdt die.</p>
    <p>Wie een taak doet, reacties en gasten van een afspraak gaan niet mee.</p>
    <h3>Heeft de ander Nextcloud?</h3><p>Dan delen jullie mappen en bestanden. Je vult het Nextcloud-adres van de ander in en krijgt zelf een adres om terug te geven. Dat adres is alleen voor die ene persoon: wat iemand anders ernaartoe stuurt, weigert je cloud. Ook hier komt er niets binnen zonder jouw ja.</p>
    <p>Nextcloud vertelt niet zelf dat er iets veranderde. Je cloud kijkt elke tien minuten.</p>`;
  function teken() {
    const nieuw = d.mensen.flatMap((m) => m.krijgt.filter((x) => x.open).map((x) => ({ ...x, van: m.naam }))), kan = d.aan && !d.dicht;
    root.innerHTML = `<h2>Andere clouds</h2><p>Deel agenda's, takenlijsten, mappen en albums met iemand die een eigen cloud heeft.</p><p class="error" role="alert"></p>
      ${d.dicht ? `<p class="muted">${esc(d.dicht)}</p>` : d.aan ? "" : `<p class="muted">Dit staat nu uit door een regel van je cloud. ${me().owner ? 'Aanzetten doe je bij <a href="#instellingen/regels">Regels</a>.' : "De eigenaar kan het aanzetten."}</p>`}
      ${nieuw.length ? `<ul class="feature-list" data-nieuw>${nieuw.map((x) => `<li class="cloud-vraag"><span class="grow">${esc(x.naam)}<small>${esc(`${x.van} wil dit met je delen`)} · ${esc(recht(x))}</small></span><button type="button" class="ghost" data-nee="${esc(x.id)}">Afwijzen</button><button type="button" class="primary" data-ja="${esc(x.id)}">Aannemen</button></li>`).join("")}</ul>` : ""}
      ${d.mensen.length ? `<ul class="feature-list">${d.mensen.map((m) => `<li><button type="button" class="meer-row" data-mens="${esc(m.id)}"><span class="grow">${esc(m.naam)}<small>${esc(m.host)} · ${esc(stand(m))}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>` : kan ? '<p class="muted">Je kent nog niemand in een andere cloud.</p>' : ""}
      ${kan ? `<div class="row-actions"><button type="button" class="primary" data-link>Iemand uitnodigen</button><button type="button" class="ghost" data-heb>Ik heb een link</button>${d.nextcloud ? '<button type="button" class="ghost" data-nextcloud>Iemand met Nextcloud</button>' : ""}</div>` : ""}
      ${d.links.length ? `<h3 data-state="${d.links.length}">Links die nog niet gebruikt zijn</h3><ul class="feature-list">${d.links.map((l) => `<li><span class="grow">Werkt tot ${esc(dag(l.tot))}</span><button type="button" class="ghost danger" data-weg="${esc(l.id)}">Intrekken</button></li>`).join("")}</ul>` : ""}${uitleg}`;
    foldSections(root, fold);
  }
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.mens) return persoon(d.mensen.find((m) => m.id === b.dataset.mens));
    if ("heb" in b.dataset) return hebLink();
    if ("nextcloud" in b.dataset) return metNextcloud();
    b.disabled = true;
    try {
      if ("link" in b.dataset) { klaarLink(await stuur("/api/verbonden/link")); await laad(); }
      else if (b.dataset.weg) { await stuur(`/api/verbonden/link/${b.dataset.weg}`, "DELETE"); await laad(); }
      else if (b.dataset.ja || b.dataset.nee) await antwoord(b.dataset.ja ?? b.dataset.nee, !!b.dataset.ja);
    } catch (err) { b.disabled = false; root.querySelector(".error").textContent = err.message; }
  });
  async function antwoord(id, ja) { await stuur(`/api/sharing/${id}/respond`, "POST", { accept: ja }); if (ja) melding("Aangenomen. Het staat er zo."); await opnieuw(); }

  // ───────── Kennismaken ─────────

  function klaarLink(l) {
    wie = null;
    open(`${kop("De link is klaar")}<p>Stuur deze link zelf aan wie je wilt uitnodigen. Hij werkt één keer, tot ${esc(dag(l.tot))}. De ander opent in de eigen cloud Andere clouds en kiest Ik heb een link.</p><div class="copyline"><input readonly value="${esc(l.url)}" aria-label="Link om kennis te maken"><button type="button" class="ghost" data-kopie>Kopiëren</button></div>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span>${navigator.share ? '<button type="button" class="ghost" data-stuur>Versturen</button>' : ""}<button type="button" class="primary" data-dicht>Klaar</button></div>`);
    kopieer();
    const s = $("[data-stuur]"); if (s) s.onclick = () => navigator.share({ url: l.url }).catch(() => {});
  }
  function kopieer() { const b = $("[data-kopie]"); if (b) b.onclick = async () => { const v = $(".copyline input"); v.select(); try { await navigator.clipboard.writeText(v.value); } catch { document.execCommand("copy"); } b.textContent = "Gekopieerd"; }; }
  function metNextcloud() {
    wie = null;
    open(`${kop("Iemand met Nextcloud")}<form class="form"><label>Nextcloud-adres van de ander<input name="adres" required maxlength="400" placeholder="Bijvoorbeeld anna@cloud.school.nl" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="email"></label><p class="muted">De ander vindt dit in Nextcloud bij de eigen instellingen, onder Delen. Het lijkt op een mailadres.</p><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Toevoegen</button></div></form>`);
    $("form").onsubmit = (e) => { e.preventDefault(); const adres = e.target.elements.adres.value.trim(); doe($("button.primary"), async () => { const r = await stuur("/api/verbonden/nextcloud", "POST", { adres }); wie = r.id; await laad(); }); };
    $("input").focus();
  }
  function hebLink() {
    wie = null;
    open(`${kop("Ik heb een link")}<form class="form"><label>Plak de link die je kreeg<input name="link" required maxlength="2000" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="url"></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Verder</button></div></form>`);
    $("form").onsubmit = (e) => {
      e.preventDefault(); const link = e.target.elements.link.value.trim();
      doe($("button.primary"), async () => {
        const v = await stuur("/api/verbonden/bekijk", "POST", { link });
        open(`${kop("Klopt dit?")}<p>Je maakt kennis met <b>${esc(v.naam)}</b>${v.email ? ` (${esc(v.email)})` : ""} in de cloud <b>${esc(v.host)}</b>. Ga alleen verder als je de link van deze persoon zelf kreeg.</p><p class="muted">De ander ziet je naam, je mailadres en het adres van je cloud. Er wordt nog niets gedeeld.</p>
          <p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-dicht>Annuleren</button><span class="grow"></span><button type="button" class="primary" data-goed>Kennismaken</button></div>`);
        $("[data-goed]").onclick = (k) => doe(k.target, async () => { const r = await stuur("/api/verbonden", "POST", { link }); dialog.close(); melding(`Je kent ${r.naam} nu.`); await laad(); });
      });
    };
    $("input").focus();
  }

  // ───────── Eén persoon ─────────

  function persoon(m) {
    if (!m) return;
    wie = m.id;
    const rij = (x, knoppen) => `<li class="deel-rij${/data-ja|<a /.test(knoppen) ? " cloud-vraag" : ""}"><span class="grow"><b>${esc(x.naam)}</b><small>${esc(recht(x))}${x.open ? " · nog niet aangenomen" : ""}${x.fout ? ` · ${esc(x.fout)}` : ""}</small></span>${knoppen}</li>`;
    const stop = (x) => `<button type="button" class="ghost danger" data-stop="${esc(x.id)}">${x.open ? "Intrekken" : "Stoppen"}</button>`;
    const nc = m.nextcloud ? `<p>Dit is jouw adres voor ${esc(m.naam)}. Geef het alleen aan deze persoon. In Nextcloud kiest die bij een map Delen, en plakt daar dit adres.</p><div class="copyline"><input readonly value="${esc(m.nextcloud)}" aria-label="Jouw adres voor deze persoon"><button type="button" class="ghost" data-kopie>Kopiëren</button></div>` : "";
    open(`${kop(m.naam)}<p class="muted">${esc([m.nextcloud ? "Nextcloud" : "", m.host, m.email].filter(Boolean).join(" · "))}</p>${nc}${m.gestopt ? `<p>${esc(m.naam)} heeft de verbinding verbroken. Wil je weer delen, maak dan opnieuw kennis.</p>` : ""}
      ${m.deelt.length ? `<h4>Jij deelt</h4><ul class="files-acts">${m.deelt.map((x) => rij(x, stop(x))).join("")}</ul>` : ""}
      ${m.krijgt.length ? `<h4>Jij krijgt</h4><ul class="files-acts">${m.krijgt.map((x) => (WAAR[x.soort] && !x.open ? rij(x, `<a class="btn ghost" href="${WAAR[x.soort]}${esc(x.id.slice(6))}" data-dicht>Openen</a>${stop(x)}`) : rij(x, x.open ? `<button type="button" class="ghost" data-nee="${esc(x.id)}">Afwijzen</button><button type="button" class="primary" data-ja="${esc(x.id)}">Aannemen</button>` : stop(x)))).join("")}</ul>` : ""}
      ${m.deelt.length || m.krijgt.length || m.gestopt ? "" : "<p>Jullie delen nog niets.</p>"}
      ${m.gestopt ? "" : `<p class="muted">${m.fout ? `${esc(m.fout)}. Je cloud probeert het vanzelf opnieuw.` : `Laatst contact: ${esc(datumTijd(m.gezien))}`}</p>`}<p class="error" role="alert"></p>
      ${m.gestopt || !d.aan || d.dicht ? "" : '<div class="row"><button type="button" class="ghost" data-nu>Nu bijwerken</button><span class="grow"></span><button type="button" class="primary" data-deel>Iets delen</button></div>'}
      <div class="row"><button type="button" class="ghost danger" data-verbreek>${m.gestopt ? "Weghalen" : "Verbinding verbreken"}</button></div>`);
    kopieer();
    dialog.onclick = (e) => {
      const b = e.target.closest("button"), v = b?.dataset; if (!b || wie !== m.id) return;
      if ("deel" in v) return void doe(b, () => deel(m));
      if ("nu" in v) return void doe(b, async () => { await stuur(`/api/verbonden/${m.id}/nu`); await opnieuw(); });
      if (v.ja || v.nee) return void doe(b, () => antwoord(v.ja ?? v.nee, !!v.ja));
      if (v.stop) return void doe(b, async () => { await stuur(`/api/sharing/${v.stop}`, "DELETE"); await opnieuw(); });
      if ("verbreek" in v && confirm(m.gestopt ? `${m.naam} uit deze lijst halen?` : `Jullie delen dan meteen niets meer met elkaar. Wat van jezelf is, blijft staan. De verbinding met ${m.naam} verbreken?`)) void doe(b, async () => { await stuur(`/api/verbonden/${m.id}`, "DELETE"); dialog.close(); await opnieuw(); });
    };
  }
  /** Een eigen agenda, takenlijst, map of album kiezen die deze persoon nog niet heeft. */
  async function deel(m) {
    const ook = (pad) => (m.nextcloud ? [] : api(pad)); // met Nextcloud alleen mappen en bestanden
    const [agendas, lijsten, mappen, albums] = await Promise.all([ook("/api/calendars"), ook("/api/taken/lijsten"), api("/api/bestanden?mappen=1&aantal=200").catch(() => ({ items: [] })), ook("/api/albums")]), al = new Set(m.deelt.map((x) => `${x.soort}:${x.naam}`));
    const kan = [...agendas.filter((c) => c.role === "owner").map((c) => ["calendar", c.id, c.name]), ...lijsten.filter((l) => l.id !== null && !l.eigenaar).map((l) => ["tasklist", l.id, l.naam]), ...mappen.items.map((f) => ["file", f.id, f.naam]), ...albums.filter((a) => a.role === "owner").map((a) => ["album", a.id, a.name])].filter(([s, , n]) => !al.has(`${s}:${n}`));
    wie = null;
    open(`${kop(`Delen met ${m.naam}`)}${kan.length ? `<form class="form"><label>Wat?<select name="wat">${kan.map(([s, id, n]) => `<option value="${s}:${id}">${s === "file" ? "Map" : SOORT[s]}: ${esc(n)}</option>`).join("")}</select></label><label>Wat mag die persoon?<select name="role"><option value="read">Alleen bekijken</option><option value="write">Samen wijzigen</option></select></label>
      <label>Tot en met (leeg is zonder einde)<input name="tot" type="date" min="${vandaag()}"></label><p class="muted">Een los bestand of een map dieper deel je bij Bestanden, met Delen.</p><p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-terug>Terug</button><span class="grow"></span><button class="primary">Uitnodigen</button></div></form>` : `<p>${m.nextcloud ? `Je hebt geen eigen map die ${esc(m.naam)} nog niet heeft.` : `Je hebt geen eigen agenda, takenlijst, map of album dat ${esc(m.naam)} nog niet heeft.`}</p><p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-terug>Terug</button></div>`}`);
    $("[data-terug]").onclick = (e) => { e.stopPropagation(); persoon(d.mensen.find((x) => x.id === m.id)); };
    const f = $("form"); if (f) f.onsubmit = (e) => {
      e.preventDefault(); const el = f.elements, [kind, id] = el.wat.value.split(":");
      doe($("button.primary"), async () => { await stuur("/api/sharing", "POST", { kind, resourceId: Number(id), member: m.lid, role: el.role.value, ...(el.tot.value ? { tot: eindeVanDag(el.tot.value) } : {}) }); wie = m.id; await opnieuw(); melding(`${m.naam} moet het nog aannemen.`); });
    };
  }

  /** Staat het venster van iemand open, dan gaat dat mee. */
  async function laad() {
    try { d = await api("/api/verbonden"); teken(); if (wie && dialog.open) { const m = d.mensen.find((x) => x.id === wie); if (m) persoon(m); else dialog.close(); } } catch (err) { root.innerHTML = `<h2>Andere clouds</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  houdBij("verbonden", async () => { const was = JSON.stringify(d), n = await api("/api/verbonden"); if (JSON.stringify(n) !== was && !dialog.open) { d = n; teken(); } });
  return { show: (naam) => { if (naam === "verbonden") return laad(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createVerbonden, instellingen: (d, naam) => d.show(naam) };
