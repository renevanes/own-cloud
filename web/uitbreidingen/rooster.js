import { icoon } from "/shared/iconen.js";
import { deelScherm, keus, leeg, smal } from "/shared/deelscherm.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { dagNaam, dagstrook, maandag, netto, plus, raster, uren, van, weekbalk } from "./rooster/blad.js";
import { hoeWerktHet, instellen, nietVenster } from "./rooster/instellen.js";
import { maakPlannen } from "./rooster/plannen.js";

export const onderdeel = { maak: createRooster, stijl: true };
const DAG = /^\d{4}-\d{2}-\d{2}$/;

/** Rooster (src/rooster). Adressen: #deel/rooster (mijn diensten), #deel/rooster/team, #deel/rooster/plan en #deel/rooster/uren, met zo nodig een dag erachter. */
export function createRooster(kit) {
  const { root, api, esc, melding, delen, me } = kit, TABS = [["", "Van mij"], ["team", "Team"], ["plan", "Plannen"]], ds = deelScherm(kit, { id: "rooster", titel: "Rooster", delen: TABS, tandwiel: () => probeer(async () => { st.basis ??= await zet("", "GET"); await instellen(ctx); }) }), { $, vak, ga } = ds;
  const zet = (url, method, body) => api(`/api/rooster${url}`, { method, body }), st = { sub: "", basis: null, week: "", dag: "", rooster: null, maand: "" }; let beurt = 0;
  const probeer = async (doe) => { try { await doe(); } catch (e) { melding(e.message); } };
  const ctx = { ...ds, ds, zet, esc, melding, delen, st, ga, teken: () => teken() }, plannen = maakPlannen(ctx), $dlg = ds.dlg;

  // ───────── Van mij ─────────
  function mijn() {
    const b = st.basis, vrij = b.vrij, team = me()?.onderdelen?.includes("team");
    const knoppen = `<div class="ro-knoppen"><button type="button" class="ghost" data-doe="niet">${icoon("klok")}Wanneer kan ik niet?</button>${team ? `<a class="btn ghost" href="#deel/team/verlof">${icoon("zon")}Verlof</a>` : ""}</div>`;
    const open = vrij.length ? `<h3 class="ro-kopje">Wie kan er?</h3><ul class="file-list">${vrij.slice(0, 3).map((d) => `<li><div class="file-row"><span class="grow"><b>${dagNaam(d.dag)}, ${van(d)}</b><small>${[d.van ? `Van ${esc(d.van)}` : "Open dienst", esc(d.taak), d.past ? "" : "je werkt dan al"].filter(Boolean).join(" · ")}</small></span>${d.gevraagd ? `<button type="button" class="ghost" data-tochniet="${d.id}">${icoon("sluit")}Toch niet</button>` : `<button type="button" class="ghost" data-neem="${d.id}" ${d.past ? "" : "disabled"}>${icoon("vink")}Ik kan</button>`}</div></li>`).join("")}</ul>${vrij.length > 3 ? `<p class="muted ro-regel">${`En nog ${vrij.length - 3}, later.`}</p>` : ""}` : "";
    if (!b.mijn.length) return `${leeg("agenda", b.maak.length ? "Je hebt zelf geen diensten. Bij Plannen maak je het rooster voor het team." : "Je hebt nog geen diensten. Zodra het rooster klaar is, zie je ze hier en in je agenda.", `${b.maak.length ? `<a class="btn primary" href="#deel/rooster/plan">${icoon("agenda")}Rooster maken</a>` : ""}<button type="button" class="link" data-doe="hoe">Hoe werkt dit?</button>`)}${open}${knoppen}`;
    const p = ds.bladen(b.mijn, ds.past(66, 330 + (vrij.length ? 60 + Math.min(3, vrij.length) * 66 : 0)));
    return `<p class="muted ro-regel">${`Deze week ${uren(b.uren.deze)}, volgende week ${uren(b.uren.volgende)}.`}</p><ul class="file-list">${p.deze.map((d) => `<li><button type="button" class="file-row" data-mijn="${d.id}"><span class="ro-datum"><small>${dagNaam(d.dag, { weekday: "short" })}</small><b>${Number(d.dag.slice(8))}</b></span><span class="grow"><b>${van(d)}</b><small>${[d.dag === b.vandaag ? "Vandaag" : d.dag === plus(b.vandaag, 1) ? "Morgen" : dagNaam(d.dag, { day: "numeric", month: "long" }), esc(d.taak)].filter(Boolean).join(" · ")}</small></span>${d.wil.length ? `<span class="ro-merk">${`${esc(d.wil[0])} wil`}</span>` : d.zoekt ? `<span class="ro-merk">Je zoekt iemand</span>` : ""}</button></li>`).join("")}</ul>${p.knoppen}${open}${knoppen}`;
  }
  /** Eén dienst van jezelf: wat erbij staat, en vragen of een ander hem doet. */
  function eigenDienst(d) {
    const b = st.basis, mag = b.regels.ruilen !== "uit", wie = b.collegas.filter((c) => c.roosters.includes(d.rooster));
    const feiten = [["Tijd", van(d)], ["Pauze", d.pauze ? `${d.pauze} minuten` : ""], ["Werktijd", uren(netto(d))], ["Taak", esc(d.taak)], ["Notitie", esc(d.notitie)]].filter((x) => x[1]).map(([n, w]) => `<dt>${n}</dt><dd>${w}</dd>`).join("");
    const kop = `<h3>${dagNaam(d.dag, { weekday: "long", day: "numeric", month: "long" })}</h3><dl class="ro-feiten">${feiten}</dl>`;
    if (!mag || (!d.zoekt && !wie.length)) return ds.venster(kop);
    if (d.zoekt) return ds.venster(`${kop}<p>${d.wil.length ? `${esc(d.wil.join(" en "))} wil de dienst overnemen. Wie het rooster maakt beslist.` : d.zoekt.aan ? `Je vroeg of ${esc(d.zoekt.aan)} de dienst overneemt.` : "Je vroeg of iemand de dienst overneemt."} Tot dan staat hij op jouw naam.</p>`, async () => { await zet(`/diensten/${d.id}/zoekt`, "DELETE"); }, { daarna: teken, knop: "Ik doe hem toch zelf" });
    ds.venster(`${kop}${keus("aan", "Kun je niet? Vraag of een ander de dienst overneemt", [["", "Iedereen in het team"], ...wie.map((c) => [c.id, esc(c.naam)])], "")}<p class="muted">${b.regels.ruilen === "vrij" ? "Zodra iemand ja zegt, is de dienst van diegene." : "Zegt iemand ja, dan beslist wie het rooster maakt."} Tot dan staat hij op jouw naam.</p>`,
      async (f) => { await zet(`/diensten/${d.id}/zoekt`, "POST", { aan: f.aan.value ? Number(f.aan.value) : null }); melding("Gevraagd. Je krijgt bericht als het geregeld is."); }, { daarna: teken, knop: "Vragen" });
  }

  // ───────── Het team ─────────
  async function team() {
    const r = await zet(`/week?week=${st.week}`, "GET"), naam = new Map(r.mensen.map((m) => [m.id, m.naam])), welk = st.toon !== undefined && r.roosters.some((x) => x.id === st.toon) ? st.toon : null; if (welk !== null) r.diensten = r.diensten.filter((d) => d.rooster === welk);
    const kies = r.roosters.length > 1 ? `<div class="ds-chips" data-geen-icoon role="group" aria-label="Rooster">${[{ id: "", naam: "Alles" }, ...r.roosters].map((x) => `<button type="button" data-toon="${x.id}" aria-pressed="${String(welk ?? "") === String(x.id)}">${x.id === 0 ? "Iedereen" : esc(x.naam)}</button>`).join("")}</div>` : "";
    if (!smal()) { const werkt = r.mensen.filter((m) => r.diensten.some((d) => d.wie === m.id) || r.weg.some((w) => w.wie === m.id)); return `<div class="ro-balk">${weekbalk(st.week)}${kies}</div>${r.diensten.length ? raster({ r, mensen: werkt, esc, vandaag: st.basis.vandaag }) : leeg("agenda", "Voor deze week is nog geen rooster gedeeld.")}`; }
    const l = r.diensten.filter((d) => d.dag === st.dag), weg = r.weg.filter((w) => w.van <= st.dag && w.tot >= st.dag), dicht = r.dagen.find((d) => d.dag === st.dag)?.dicht, p = ds.bladen(l, ds.past(62, 380 + (weg.length ? 40 : 0) + (kies ? 44 : 0)));
    return `${weekbalk(st.week)}${kies}${dagstrook(r, st.dag)}${dicht ? `<p class="muted ro-regel">${`Dicht: ${esc(dicht)}`}</p>` : ""}${weg.length ? `<p class="muted ro-regel">${`Afwezig: ${weg.map((w) => esc(naam.get(w.wie) ?? "")).join(", ")}`}</p>` : ""}
      ${l.length ? `<ul class="file-list">${p.deze.map((d) => `<li><div class="file-row${d.wie === me()?.id ? " ro-ik" : ""}"><span class="ro-tijd">${van(d)}</span><span class="grow"><b>${d.wie === null ? "Open dienst" : esc(naam.get(d.wie) ?? "")}</b>${d.taak ? `<small>${esc(d.taak)}</small>` : ""}</span></div></li>`).join("")}</ul>${p.knoppen}` : `<p class="muted ro-regel">${r.diensten.length ? "Op deze dag werkt niemand." : "Voor deze week is nog geen rooster gedeeld."}</p>`}`;
  }

  // ───────── Uren ─────────
  async function urenBlad() {
    const maak = st.basis.maak; if (!maak.some((m) => m.id === st.rooster)) st.rooster = st.basis.laatst;
    const lijsten = maak.length ? [await zet(`/uren?${new URLSearchParams({ maand: st.maand, rooster: st.rooster })}`, "GET")] : [await zet(`/uren?${new URLSearchParams({ maand: st.maand, rooster: 0 })}`, "GET"), ...await Promise.all([...new Set(st.basis.collegas.flatMap((c) => c.roosters).filter(Boolean))].map((id) => zet(`/uren?${new URLSearchParams({ maand: st.maand, rooster: id })}`, "GET")))];
    const l = maak.length ? lijsten[0].mensen : Object.values(lijsten.flatMap((x) => x.mensen).reduce((o, m) => ({ ...o, [m.id]: o[m.id] ? { ...m, uren: m.uren + o[m.id].uren, diensten: m.diensten + o[m.id].diensten } : m }), {})), p = ds.bladen(l, ds.past(62, 330));
    const dagen = (n, een, meer) => (n ? (n === 1 ? een : meer) : "");
    return `<div class="ro-balk"><div class="ro-week"><button type="button" class="ghost icoonknop" data-maand="-1" aria-label="Vorige maand">${icoon("links")}</button><b class="ro-nummer">${dagNaam(`${st.maand}-01`, { month: "long", year: "numeric" })}</b><button type="button" class="ghost icoonknop" data-maand="1" aria-label="Volgende maand">${icoon("rechts")}</button></div>${maak.length > 1 ? `<div class="ro-welk">${keus("rooster", "Rooster", maak.map((m) => [m.id, m.id ? esc(m.naam) : "Iedereen"]), st.rooster)}</div>` : ""}</div>
      ${l.length ? `<ul class="file-list ro-uren">${p.deze.map((m) => `<li><div class="file-row"><span class="grow"><b>${esc(m.naam)}</b><small>${[m.diensten === 1 ? "1 dienst" : `${m.diensten} diensten`, dagen(m.verlof, "1 dag verlof", `${String(m.verlof).replace(".", ",")} dagen verlof`), dagen(m.ziek, "1 dag ziek", `${String(m.ziek).replace(".", ",")} dagen ziek`)].filter(Boolean).join(" · ")}</small></span><b class="ro-som">${uren(m.uren)}</b></div></li>`).join("")}</ul>${p.knoppen}` : leeg("klok", "In deze maand staat nog niets.")}
      ${maak.length ? `<div class="ro-knoppen"><button type="button" class="ghost" data-doe="csv">${icoon("download")}Downloaden voor de salarissen</button></div>` : ""}<p class="muted ro-regel">Dit is wat er in het gedeelde rooster staat, zonder de pauzes.</p>`;
  }

  // ───────── Tekenen ─────────
  async function teken() {
    const mij = ++beurt, [deel, ding] = st.sub.split("/"); let html, mis = false;
    try {
      const b = await zet("", "GET"); if (mij !== beurt) return; st.basis = b; if (DAG.test(ding ?? "") && st.zet !== ding) { st.zet = ding; st.dag = ding; st.week = maandag(ding); } st.dag ||= b.vandaag; st.week ||= maandag(b.vandaag); st.maand ||= b.vandaag.slice(0, 7);
      html = deel === "team" ? await team() : deel === "plan" && b.maak.length ? await plannen.html() : deel === "uren" ? await urenBlad() : mijn();
    } catch (e) { mis = true; html = leeg("fout", esc(navigator.onLine ? e.message : "Geen verbinding. Je diensten staan ook in je agenda.")); }
    if (mij !== beurt) return; ds.kop(deel, deel === "uren" ? "Uren" : "Rooster", deel === "uren");
    if (!mis && deel !== "uren") for (const a of root.querySelectorAll(".ds-delen a")) { const id = a.dataset.deel, n = id === "plan" ? st.basis.beslis.length + st.basis.botst.length : 0; a.hidden = (id === "plan" && !st.basis.maak.length) || (id === "team" && st.basis.regels.zien === "eigen" && !st.basis.maak.length); a.innerHTML = `${TABS.find((t) => t[0] === id)[1]}${n ? `<b class="ro-tel">${n}</b>` : ""}`; }
    vak.innerHTML = html;
  }
  const doe = { ...plannen.doe, niet: () => nietVenster(ctx), hoe: () => hoeWerktHet(ctx), csv: () => { const a = document.createElement("a"); a.href = `/api/rooster/uren.csv?${new URLSearchParams({ maand: st.maand, rooster: st.rooster })}`; a.download = ""; a.click(); } };
  const naarWeek = (n) => { if (n === "nu") { st.dag = st.basis.vandaag; st.week = maandag(st.dag); } else { st.week = plus(st.week, Number(n)); st.dag = plus(st.dag, Number(n)); } };
  vak.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
    if (d.blad) ds.blad += Number(d.blad); else if (d.week) naarWeek(d.week); else if (d.dag) { st.dag = d.dag; ds.blad = 0; } else if (d.toon !== undefined) st.toon = d.toon === "" ? undefined : Number(d.toon); else if (d.maand) { const x = new Date(`${st.maand}-15T12:00:00`); x.setMonth(x.getMonth() + Number(d.maand)); st.maand = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`; }
    else if (d.mijn) return eigenDienst(st.basis.mijn.find((x) => x.id === d.mijn)); else if (d.doe) return void probeer(async () => doe[d.doe]());
    else if (d.neem || d.tochniet) { b.disabled = true; return void probeer(async () => { if (d.neem) { const r = await zet(`/diensten/${d.neem}/neem`, "POST", {}); melding(r.klaar ? "De dienst is voor jou." : "Doorgegeven. Je krijgt bericht."); } else await zet(`/diensten/${d.tochniet}/zoekt`, "DELETE"); await teken(); }).finally(() => { b.disabled = false; }); }
    else if (d.dienst || d.mens || d.op) return plannen.klik(b); else return;
    probeer(teken);
  });
  vak.addEventListener("change", (e) => { if (e.target.name === "rooster") { st.rooster = Number(e.target.value); ds.blad = 0; teken(); } });
  async function show(sub = "") { if (sub.split("/")[0] !== st.sub.split("/")[0]) { ds.blad = 0; vak.innerHTML = ""; } st.sub = sub; st.zet = null; await teken(); }
  let hoog = schermHoogte(), breed = smal(); addEventListener("resize", () => { if (st.zichtbaar && (Math.abs(schermHoogte() - hoog) > 40 || smal() !== breed)) { hoog = schermHoogte(); breed = smal(); teken(); } });
  return { show: (sub) => { st.zichtbaar = true; return show(sub); }, leave: () => { st.zichtbaar = false; if ($dlg.open) $dlg.close(); }, ververs: () => teken() };
}
