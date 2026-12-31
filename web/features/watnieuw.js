import { icoon } from "/shared/iconen.js";
import { plat } from "/shared/plat.js";
import { nieuwer } from "/shared/versie.js";
import { foldSections } from "./fold.js";
import { moment } from "./voortgang.js";

/**
 * Wat is er nieuw (src/watnieuw): elke versie met de dag waarop hij uitkwam en wat er veranderde, de nieuwste eerst. De eigenaar ziet er ook bij wanneer
 * zijn cloud een versie kreeg, en of dat lukte. Een knop met data-watnieuw="1.360" data-tot="1.368" laat op elk scherm alles tussen die twee versies zien;
 * data-wie="app" zegt dat het om de app gaat en niet om de cloud. De app op je telefoon heeft zelf ook een lijst (phone.versies): die vult aan wat je
 * cloud nog niet kent, en is er als je cloud niet antwoordt.
 */
const PER_BLAD = 8, PER_KEER = 15, OPHALEN = 60;
const nf = (n) => Number(n).toLocaleString("nl-NL");
const datum = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" }) : "Datum niet bekend");
const gelijk = (a, b) => !!a && !!b && !nieuwer(a, b) && !nieuwer(b, a);

function maak({ api, esc, section }, delen) {
  const phone = window.EigenPhone ?? null, root = section("watnieuw", "Wat is er nieuw"), $ = (w) => root.querySelector(w);
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "watnieuwDlg"; document.body.append(dialog);
  /** lijst: wat de cloud al gaf, aaneengesloten vanaf de nieuwste. weg: waarom de cloud niets gaf. */
  let d = null, lijst = [], weg = null, blad = 0, zoek = "", gevonden = null, beurt = 0, straks = 0, venster = 0;

  // ───────── Wat we weten ─────────
  /** Wat de app zelf weet: zijn versie, wat er klaarstaat, en het log dat erin zit. Een oudere app geeft alleen de versies. */
  function app() {
    if (!phone) return null;
    const lees = (f) => { try { return JSON.parse(f() ?? "null"); } catch { return null; } }, i = lees(() => phone.info()), v = typeof phone.versies === "function" ? lees(() => phone.versies()) : null;
    const klaar = i?.updates?.status?.available, log = new Map([...(v?.straks ?? []), ...(v?.app ?? [])].map((x) => [x.version, { versie: x.version, datum: x.date ?? null, regels: x.changes ?? [], ...(Array.isArray(x.plek) ? { plek: x.plek } : {}) }]));
    return i?.version ? { versie: i.version, klaar: nieuwer(klaar, i.version) ? klaar : null, log: [...log.values()].sort((a, b) => (nieuwer(a.versie, b.versie) ? -1 : 1)) } : null;
  }
  async function haal(voor) {
    const r = await api(`/api/watnieuw?${new URLSearchParams({ aantal: OPHALEN, ...(voor ? { voor } : {}) })}`);
    if (!voor) { d = r; lijst = r.lijst; } else if (lijst.at(-1)?.versie === voor) { lijst = lijst.concat(r.lijst); d.meer = r.meer; } // het scherm en het venster kunnen tegelijk ophalen
    weg = null;
  }
  async function begin() {
    try { await haal(); } catch (e) { if (e.status && e.status < 500) throw e; weg = e; }
  }
  /** De app kan verder zijn dan je cloud. Antwoordt de cloud niet, dan is er alleen wat de app weet. */
  const erbij = (a) => (a?.log ?? []).filter((v) => !lijst.length || nieuwer(v.versie, lijst[0].versie));
  const alles = (a) => [...erbij(a), ...lijst, ...(d?.kwijt ? a.log.filter((v) => nieuwer(lijst.at(-1).versie, v.versie)) : [])];
  /** Haal net zo lang op tot `genoeg` klopt of er niets meer is. Valt de verbinding onderweg weg, dan gaat de lijst verder met wat de app weet. */
  async function zorg(genoeg) {
    while (d?.meer && !d.kwijt && !genoeg()) {
      try { await haal(lijst.at(-1).versie); } catch (e) { if (!app()?.log.length || (e.status && e.status < 500)) throw e; d.kwijt = true; }
    }
  }

  // ───────── Eén versie ─────────
  const regels = (v) => (v.regels.length ? `<ul lang="nl">${v.regels.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : "<p>Van deze versie is niet opgeschreven wat er veranderde.</p>");
  /** Wanneer je cloud deze versie kreeg, voor de eigenaar. */
  function opCloud(v) {
    const c = v.cloud; if (!c || nieuwer(v.versie, d.cloud)) return c?.mis ? mislukt(c.mis) : "";
    const kwam = c.met ? `Kwam ${esc(moment(c.sinds))} op je cloud, samen met versie ${esc(c.met)}.` : c.sinds ? `Kwam ${esc(moment(c.sinds))} op je cloud.`
      : c.al ? `Je cloud had deze versie al toen het bijhouden begon, ${esc(moment(c.al))}.` : "Wanneer je cloud deze versie kreeg, is niet bijgehouden.";
    return `${c.mis ? mislukt(c.mis) : ""}<p class="wn-cloud">${icoon("wolk")}<span>${kwam}${c.terug ? ` Je cloud ging hier ${esc(moment(c.terug))} naar terug.` : ""}</span></p>`;
  }
  const mislukt = (m) => `<p class="wn-cloud mis">${icoon("let-op")}<span>Bijwerken naar deze versie lukte ${esc(moment(m.op))} niet. ${m.teruggezet ? "De vorige versie is teruggezet." : m.teruggezet === false ? "Er hoefde geen server terug naar de vorige versie." : "Of de vorige versie is teruggezet, is niet bijgehouden."}</span></p>`;
  function merken(v, a) {
    const uit = [], servers = d?.servers ?? [], hier = servers.filter((s) => gelijk(s.versie, v.versie)).length, cloud = gelijk(d?.cloud, v.versie), opApp = gelijk(a?.versie, v.versie), merk = (soort, tekst) => uit.push(`<span class="sv-merk ${soort}">${tekst}</span>`);
    if (gelijk(d?.klaar?.versie, v.versie) || gelijk(a?.klaar, v.versie)) merk("", "Staat klaar");
    if (hier && hier < servers.length) merk("goed", `${hier} van de ${servers.length} servers`);
    else if (cloud) merk("goed", "Je cloud");
    if (opApp) merk("goed", "App");
    if (v.cloud?.mis && !v.cloud.sinds) merk("slecht", "Lukte niet");
    return uit.join("");
  }
  const rij = (v, a) => `<li><details data-versie="${esc(v.versie)}"><summary class="meer-row"><span class="grow">Versie ${esc(v.versie)}<small>${esc(datum(v.datum))} · ${v.regels.length === 1 ? "1 verandering" : `${nf(v.regels.length)} veranderingen`}</small></span><span class="wn-merken">${merken(v, a)}</span>${icoon("rechts", "chev")}</summary><div class="wn-tekst">${opCloud(v)}${regels(v)}</div></details></li>`;

  // ───────── Het scherm ─────────
  root.innerHTML = `<h2>Wat is er nieuw</h2><div data-wn="nu"><p class="muted">Bezig met laden…</p></div>
    <div data-wn="opnieuw"></div>
    <label class="check"><input type="checkbox" data-wn="wijzen" checked> Nieuwe dingen aanwijzen</label>
    <p class="form-msg" data-wn="fout" role="alert" hidden></p>
    <input type="search" data-wn="zoek" maxlength="100" placeholder="Bijv. agenda of 1.300" aria-label="Zoeken in alle versies" hidden><div data-wn="lijst"></div><h3 data-teken="hulp">Wat je hier ziet</h3><div data-wn="uitleg"></div>`;
  const vak = Object.fromEntries(["nu", "zoek", "lijst", "uitleg", "opnieuw", "wijzen", "fout"].map((n) => [n, $(`[data-wn="${n}"]`)]));
  foldSections(root);

  const knop = (van, tot, wie, tekst, soort = "ghost") => `<button type="button" class="${soort}" ${soort === "linkknop" ? "data-geen-icoon" : ""} data-watnieuw="${esc(van)}" data-tot="${esc(tot)}" data-wie="${wie}">${tekst}</button>`;
  function nu(a) {
    const servers = d?.servers ?? [], los = servers.some((s) => s.versie && !gelijk(s.versie, d.cloud)), k = d?.klaar, regel = (naam, versie, erbij = "") => `<li><span class="grow">${naam}${erbij ? `<small>${erbij}</small>` : ""}</span><b>${versie}</b></li>`;
    const sinds = lijst.find((v) => gelijk(v.versie, d?.cloud))?.cloud, dan = sinds?.terug > (sinds?.sinds ?? 0) ? sinds.terug : sinds?.sinds;
    const klaar = k ? `<a class="meer-status warn" href="#instellingen/voortgang"><i></i><span class="grow"><b>${k.bezig ? `Je cloud gaat nu naar versie ${esc(k.versie)}` : `Versie ${esc(k.versie)} staat klaar voor je cloud`}</b><small>${k.uitleg ? "Tik om bij te werken of te zien hoe ver hij is." : "Wat er verandert is nog niet opgehaald. Je cloud probeert het vanzelf opnieuw."}</small></span>${icoon("rechts", "chev")}</a>` : "";
    vak.nu.innerHTML = `${weg ? `<p class="meer-status warn" role="status"><i></i><span class="grow"><b>Je cloud antwoordt nu niet</b><small>${d || a?.log.length ? "Je ziet wat hier al bekend was. De rest komt zodra hij weer antwoordt." : esc(weg.message)}</small></span></p>` : ""}${klaar}
      <ul class="wn-nu">${los ? servers.map((s) => regel(esc(s.naam), s.versie ? esc(s.versie) : "Onbekend", { scheidsrechter: "Scheidsrechter", hoofdserver: "Hoofdserver", reserve: "Reserve" }[s.rol])).join("")
        : d ? regel(servers.length > 1 ? `Je cloud, alle ${servers.length} servers` : "Je cloud", esc(d.cloud), dan ? `Sinds ${esc(moment(dan))}` : "") : ""}
      ${a ? regel("App op deze telefoon", esc(a.versie), a.klaar ? `Versie ${esc(a.klaar)} staat klaar` : "") : ""}</ul>
      ${k?.uitleg && k.van || a?.klaar ? `<div class="row-actions">${k?.uitleg && k.van ? knop(k.van, k.versie, "cloud", "Wat verandert er in je cloud") : ""}${a?.klaar ? knop(a.versie, a.klaar, "app", "Wat verandert er in de app") : ""}</div>` : ""}`;
  }
  function uitleg() {
    const eigenaar = !!d?.servers;
    vak.uitleg.innerHTML = `<p>Hier staan alle versies van Eigen Cloud, met de dag waarop ze uitkwamen. Je cloud en de app hebben dezelfde nummers, maar ze kunnen even verschillen: ze werken zich los van elkaar bij.</p>
      ${eigenaar ? `<p>${d.bijgehouden ? `Je cloud houdt sinds ${esc(moment(d.bijgehouden))} bij wanneer hij een versie kreeg. Van daarvoor is dat niet bekend.` : "Er is nog geen update van je cloud bijgehouden. Vanaf de volgende zie je hier wanneer hij kwam en of het lukte."}</p>
      <p>Bij <a href="#instellingen/voortgang">Updates</a> zie je elke server en telefoon, en hoe eerdere updates gingen.</p>` : ""}
      ${document.documentElement.lang === "nl" ? "" : "<p>Wat er per versie veranderde, staat er alleen in het Nederlands.</p>"}`;
  }
  /** Eerst ophalen wat voor dit blad nodig is, dan tekenen. */
  async function bladen() {
    const nr = ++beurt, a = app(), tot = (blad + 1) * PER_BLAD;
    if (!gevonden && d) await zorg(() => alles(a).length >= tot);
    if (nr !== beurt) return;
    const l = gevonden ?? alles(a), aantal = gevonden || d?.kwijt ? l.length : d ? d.aantal + erbij(a).length : l.length, n = Math.max(1, Math.ceil(aantal / PER_BLAD)); blad = Math.min(blad, n - 1);
    const deel = l.slice(blad * PER_BLAD, (blad + 1) * PER_BLAD);
    vak.zoek.hidden = !aantal && !zoek;
    vak.lijst.innerHTML = `${zoek && aantal ? `<p class="muted" role="status">${aantal === 1 ? "1 versie gevonden" : `${nf(aantal)} versies gevonden`}</p>` : ""}${deel.length ? `<ul class="meer-group wn-lijst">${deel.map((v) => rij(v, a)).join("")}</ul>` : `<p>${zoek ? "Niets gevonden." : "Er zijn nu geen versies om te laten zien."}</p>`}
      ${n > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${blad ? "" : "disabled"}>Vorige</button><span class="muted">${blad + 1} van ${n}</span><button type="button" class="ghost" data-blad="1" ${blad < n - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}`;
  }
  const mis = (e) => { vak.lijst.innerHTML = `<p class="error" role="alert">${esc(e.message)}</p>`; };

  async function zoeken() {
    const nr = ++beurt, a = app(), woorden = plat(zoek).split(/\s+/).filter(Boolean), past = (v) => { const t = plat([v.versie, ...v.regels].join(" ")); return woorden.every((w) => t.includes(w)); };
    blad = 0; if (!woorden.length) { gevonden = null; return bladen(); }
    let l = [];
    if (d && !weg) for (let r = null; !r || r.meer;) { r = await api(`/api/watnieuw?${new URLSearchParams({ aantal: OPHALEN, zoek, ...(l.length ? { voor: l.at(-1).versie } : {}) })}`); if (nr !== beurt) return; l = l.concat(r.lijst); }
    gevonden = d && !weg ? [...erbij(a).filter(past), ...l] : alles(a).filter(past); return bladen();
  }
  vak.zoek.addEventListener("input", () => { clearTimeout(straks); straks = setTimeout(() => { zoek = vak.zoek.value.trim(); zoeken().catch(mis); }, 250); });
  // Eén tegelijk open, met de hand: met een `name` op de blokken laat de browser ze nooit samen open, en dat heeft test/helpers/kaders.ts nodig.
  vak.lijst.addEventListener("toggle", (e) => {
    if (!e.target.open) return;
    for (const d of vak.lijst.querySelectorAll("details[open]")) if (d !== e.target) d.open = false;
    e.target.scrollIntoView({ block: "nearest" });
  }, true);
  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-blad]"); if (!b) return;
    const stap = Number(b.dataset.blad); blad += stap; b.disabled = true;
    bladen().catch((err) => { blad -= stap; b.disabled = false; vak.lijst.querySelector(".error")?.remove(); vak.lijst.insertAdjacentHTML("beforeend", `<p class="error" role="alert">${esc(err.message)}</p>`); });
  });
  async function opnieuw() {
    await delen.watisnieuw.kijk();
    vak.opnieuw.innerHTML = delen.watisnieuw.opnieuw();
    vak.wijzen.checked = delen.watisnieuw.wijzen();
  }
  vak.wijzen.addEventListener("change", async () => {
    vak.fout.hidden = true;
    try { await delen.watisnieuw.zetWijzen(vak.wijzen.checked); vak.opnieuw.innerHTML = delen.watisnieuw.opnieuw(); }
    catch (e) { vak.wijzen.checked = !vak.wijzen.checked; vak.fout.hidden = false; vak.fout.textContent = e.message; }
  });
  async function laad() {
    blad = 0; zoek = vak.zoek.value = ""; gevonden = null;
    try { await begin(); const a = app(); nu(a); uitleg(); await opnieuw(); await bladen(); } catch (e) { vak.nu.innerHTML = ""; mis(e); }
  }

  // ───────── Alles tussen twee versies, in een venster ─────────
  async function open({ van, tot, wie = "cloud", toon = PER_KEER }) {
    const nr = ++venster, a = app(), kop = van && !gelijk(van, tot) ? `Van versie ${esc(van)} naar ${esc(tot)}` : `Versie ${esc(tot)}`;
    const teken = (inhoud) => {
      dialog.innerHTML = `<h3>Wat is er nieuw</h3><p class="muted">${wie === "app" ? "De app op deze telefoon" : "Je cloud"}. ${kop}.</p><div class="wn-venster">${inhoud}</div>
        <div class="row"><a href="#instellingen/watnieuw" data-close>Alle versies</a><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button></div>`;
    };
    if (!dialog.open) { teken(`<p>Bezig met laden…</p>`); dialog.showModal(); }
    const in_ = (v) => !nieuwer(v.versie, tot) && (van && !gelijk(van, tot) ? nieuwer(v.versie, van) : gelijk(v.versie, tot));
    try {
      await begin(); await zorg(() => !nieuwer(lijst.at(-1).versie, van || tot));
      if (nr !== venster || !dialog.open) return;
      const l = alles(a).filter(in_), bekend = l.some((v) => gelijk(v.versie, tot));
      teken(`${bekend ? "" : `<p role="status">${weg ? "Je cloud antwoordt nu niet." : `Wat er in versie ${esc(tot)} verandert, is hier nog niet bekend.`} Bijwerken kan gewoon. Probeer het later nog eens.</p>`}
        ${l.length > 1 ? `<p><b>${nf(l.length)} versies</b>, de nieuwste eerst.</p>` : ""}${l.slice(0, toon).map((v) => `<section><h4>Versie ${esc(v.versie)}</h4><small class="muted">${esc(datum(v.datum))}</small>${regels(v)}</section>`).join("")}
        ${l.length > toon ? `<button type="button" class="ghost" data-meer>Meer laten zien</button>` : ""}`);
      const meer = dialog.querySelector("[data-meer]");
      if (meer) meer.onclick = async () => { const waar = dialog.querySelector(".wn-venster").scrollTop; await open({ van, tot, wie, toon: toon + PER_KEER }); dialog.querySelector(".wn-venster").scrollTop = waar; };
    } catch (e) { if (nr === venster) teken(`<p class="error" role="alert">${esc(e.message)}</p>`); }
  }
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });
  document.addEventListener("click", (e) => { const b = e.target.closest?.("[data-watnieuw]"); if (b) void open({ van: b.dataset.watnieuw || null, tot: b.dataset.tot, wie: b.dataset.wie }); });

  return { show: laad, open, knop };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "watnieuw") return d.show(); } };
