import { icoon } from "/shared/iconen.js";

/** Verlof en ziekte (src/team/afwezig.ts): aanvragen, beslissen, wie er de komende weken niet is, en hoeveel dagen je hebt. */
export function maakVerlof({ api, esc, vraag, dag, vandaag, stand, knop, opnieuw, dialog }) {
  const STAND = { gevraagd: "Wacht op antwoord", goed: "Goedgekeurd", nee: "Afgewezen" }, PER = 6;
  let jaar = new Date().getFullYear(), kijk = "mijn", items = [];
  const periode = (a) => (a.van === a.tot ? `${dag(a.van)}${a.half ? ", halve dag" : ""}` : `${dag(a.van)} – ${dag(a.tot)}`);
  const dagen = (n) => (n === 1 ? "1 dag" : `${String(n).replace(".", ",")} dagen`);
  const rij = (kop, onder, extra = "") => `<li class="deel-rij"><span class="grow"><b>${kop}</b><small>${onder}</small></span>${extra}</li>`;

  async function teken(vak, sub, nog) {
    kijk = ["komend", "tegoed", "dicht"].includes(sub) ? sub : "mijn"; if (kijk === "tegoed" && !stand().leidt) kijk = "mijn";
    knop(`<button type="button" class="primary" data-vraag>${icoon("plus")}Aanvragen</button>`);
    document.querySelector(".team-knop [data-vraag]").onclick = aanvragen;
    const [r, komend, tegoed, dicht] = await Promise.all([api(`/api/team/verlof?jaar=${jaar}`), kijk === "komend" ? api(`/api/team/afwezig?van=${vandaag()}&tot=${vandaag(56)}`) : null, kijk === "tegoed" ? api(`/api/team/verlof/tegoed?jaar=${jaar}`) : null, kijk === "dicht" ? api(`/api/team/vrij?jaar=${jaar}`) : null]);
    if (!nog()) return; items = r.mijn;
    const chips = `<div class="chips">${[["", "Van mij", "mijn"], ["/komend", "Wie is er weg", "komend"], ...(stand().leidt ? [["/tegoed", "Dagen per persoon", "tegoed"]] : []), ["/dicht", "Wanneer dicht", "dicht"]].map(([u, naam, id]) => `<a href="#deel/team/verlof${u}" ${id === kijk ? 'class="active" aria-current="page"' : ""}>${naam}</a>`).join("")}</div>`;
    const beslis = r.beslissen.length && kijk === "mijn" ? `<h3>Beslis jij over</h3><ul class="team-lijst">${r.beslissen.map((a) => rij(esc(a.wie.naam), `${periode(a)} · ${dagen(a.dagen)}${a.ook.length ? ` · dan ook weg: ${esc(a.ook.slice(0, 3).join(", "))}` : ""}${a.diensten ? ` · ${a.diensten === 1 ? "staat dan één keer ingeroosterd" : `staat dan ${a.diensten} keer ingeroosterd`}` : ""}${a.notitie ? ` · ${esc(a.notitie)}` : ""}`,
      `<button type="button" class="ghost icoonknop" data-nee="${a.id}" aria-label="Afwijzen">${icoon("sluit")}</button><button type="button" class="ghost icoonknop" data-ja="${a.id}" aria-label="Goedkeuren">${icoon("vink")}</button>`)).join("")}</ul>` : "";
    const t = r.tegoed, jaarkeuze = `<div class="team-jaar"><button type="button" class="ghost icoonknop" data-jaar="-1" aria-label="Vorig jaar">${icoon("links")}</button><b>${jaar}</b><button type="button" class="ghost icoonknop" data-jaar="1" aria-label="Volgend jaar">${icoon("rechts")}</button></div>`;
    const van = { mijn: () => `${beslis}${jaarkeuze}<p class="muted">${t.recht === null ? `${dagen(t.op)} opgenomen` : `Nog ${dagen(t.recht - t.op - t.gevraagd)} van de ${String(t.recht).replace(".", ",")}`}${t.gevraagd ? `, ${dagen(t.gevraagd)} aangevraagd` : ""}.</p>
        <ul class="team-lijst">${items.slice(0, PER).map((a) => rij(`${a.soort === "ziek" ? "Ziek" : "Verlof"} · ${periode(a)}`, a.soort === "ziek" ? dagen(a.dagen) : `${STAND[a.stand]}${a.door && !a.wie.ik ? ` door ${esc(a.door)}` : ""}${a.reden ? `: ${esc(a.reden)}` : ""} · ${dagen(a.dagen)}`,
          `${a.soort === "ziek" && a.tot >= vandaag() ? `<button type="button" class="ghost" data-beter="${a.id}">Weer beter</button>` : ""}<button type="button" class="ghost icoonknop" data-weg="${a.id}" aria-label="${a.stand === "gevraagd" ? "Intrekken" : "Verwijderen"}">${icoon("prullenbak")}</button>`)).join("") || `<li class="files-empty muted">Je hebt dit jaar nog niets staan.</li>`}</ul>${items.length > PER ? `<p class="muted">Je ziet de laatste ${PER} van ${items.length}.</p>` : ""}`,
      komend: () => (komend.items.length ? `<ul class="team-lijst">${komend.items.slice(0, 40).map((a) => rij(esc(a.wie.naam), `${periode(a)}${a.soort === "ziek" ? " · ziek" : ""}`)).join("")}</ul>` : `<p class="muted">De komende acht weken is iedereen er.</p>`),
      tegoed: () => `${jaarkeuze}<p class="muted">Tik op iemand om in te vullen hoeveel vrije dagen diegene heeft. Maandag tot en met vrijdag tellen mee, behalve als jullie dicht zijn.</p><ul class="team-lijst">${tegoed.mensen.map((m) => `<li class="deel-rij"><button type="button" class="meer-row" data-recht="${m.id}"><span class="grow"><b>${esc(m.naam)}</b><small>${dagen(m.op)} opgenomen${m.recht === null ? "" : ` van de ${String(m.recht).replace(".", ",")}`}</small></span>${icoon("schrijf")}</button></li>`).join("")}</ul>`,
      dicht: () => { const rijen = [...dicht.feest.filter((f) => f.vrij && ![0, 6].includes(new Date(`${f.dag}T12:00:00`).getDay())), ...dicht.eigen].sort((a, b) => a.dag.localeCompare(b.dag));
        return `${jaarkeuze}<p class="muted">Op deze dagen zijn jullie dicht. Ze gaan niet van je vrije dagen af.</p><ul class="team-lijst">${rijen.map((d) => rij(esc(d.heet ?? d.naam), dag(d.dag))).join("") || `<li class="files-empty muted">Er staan dit jaar geen dagen.</li>`}</ul>${stand().eigenaar ? `<div class="row wrap"><button type="button" class="ghost" data-dag>${icoon("plus")}Eigen dag</button><button type="button" class="ghost" data-feest>${icoon("instellingen")}Aanpassen</button></div>` : ""}`; } };
    vak.innerHTML = chips + van[kijk]();
    vak.onclick = async (e) => {
      const d = e.target.closest("button")?.dataset; if (!d) return;
      try {
        if (d.jaar) jaar += Number(d.jaar);
        else if (d.recht) return recht(tegoed.mensen.find((m) => String(m.id) === d.recht));
        else if (d.dag !== undefined) return eigenDag(dicht);
        else if (d.feest !== undefined) return feestdagen(dicht);
        else if (d.nee) return vraag("Verlof afwijzen", `<label>Waarom niet? <small class="muted">Mag leeg blijven</small><input name="reden" maxlength="500"></label>`, "Afwijzen", (v) => api(`/api/team/verlof/${d.nee}/besluit`, { method: "POST", body: { goed: false, reden: v.reden.value } }));
        else if (d.ja) await api(`/api/team/verlof/${d.ja}/besluit`, { method: "POST", body: { goed: true } });
        else if (d.weg) return vraag("Weghalen?", `<p>${periode(items.find((a) => String(a.id) === d.weg))}</p>`, "Weghalen", () => api(`/api/team/verlof/${d.weg}`, { method: "DELETE" }));
        else if (d.beter) return beter(items.find((a) => String(a.id) === d.beter));
        else return;
        await opnieuw();
      } catch (err) { vak.insertAdjacentHTML("afterbegin", `<p class="error" role="alert">${esc(err.message)}</p>`); }
    };
  }
  function aanvragen() {
    const form = vraag("Vrij of ziek", `<div class="team-soort" role="radiogroup" aria-label="Soort"><label class="check"><input type="radio" name="soort" value="verlof" checked><span>Verlof</span></label><label class="check"><input type="radio" name="soort" value="ziek"><span>Ziek</span></label></div>
      <div class="team-dagen"><label>Eerste dag <input type="date" name="van" value="${vandaag()}" required></label><label>Laatste dag <input type="date" name="tot" value="${vandaag()}" required></label></div>
      <label class="check" data-half><input type="checkbox" name="half"><span>Een halve dag</span></label><label data-notitie>Opmerking <small class="muted">Mag leeg blijven</small><input name="notitie" maxlength="500"></label>
      <p class="muted" data-uitleg></p>`, "Versturen",
    (v) => api("/api/team/verlof", { method: "POST", body: { soort: v.soort.value, van: v.van.value, tot: v.tot.value, half: v.half.checked && v.van.value === v.tot.value, ...(v.soort.value === "ziek" ? {} : { notitie: v.notitie.value }) } }));
    const bij = () => {
      const v = form.elements, ziek = v.soort.value === "ziek"; if (v.tot.value < v.van.value) v.tot.value = v.van.value; v.tot.min = v.van.value;
      form.querySelector("[data-half]").hidden = v.van.value !== v.tot.value; form.querySelector("[data-notitie]").hidden = ziek;
      form.querySelector("[data-uitleg]").textContent = ziek ? "Schrijf niet op wat je hebt; dat hoeft je werkgever niet te weten. Collega's zien alleen dat je er niet bent." : "Collega's zien alleen dat je er niet bent.";
    };
    form.onchange = bij; bij();
  }
  const beter = (a) => vraag("Weer beter", `<label>Laatste dag dat je ziek was <input type="date" name="tot" min="${a.van}" max="${a.tot}" value="${[a.van, vandaag(-1)].sort().at(-1)}" required></label>`, "Opslaan", (v) => api(`/api/team/verlof/${a.id}`, { method: "PATCH", body: { tot: v.tot.value } }));
  const zetDicht = (niet, eigen) => api("/api/team/vrij", { method: "PUT", body: { jaar, niet, eigen } }), nietVrij = (d) => d.feest.filter((f) => !f.vrij).map((f) => f.naam);
  const eigenDag = (d) => vraag("Een dag dicht", `<label>Dag <input type="date" name="dag" min="${jaar}-01-01" max="${jaar}-12-31" required></label><label>Waarom <input name="naam" maxlength="60" placeholder="Bijvoorbeeld brugdag"></label>`, "Toevoegen", (v) => zetDicht(nietVrij(d), [...d.eigen, { dag: v.dag.value, naam: v.naam.value }]));
  const feestdagen = (d) => vraag("Wanneer dicht", `<div class="team-vinkjes">${[...d.feest.map((f) => ["feest", f.naam, f, f.vrij]), ...d.eigen.map((e) => ["eigen", e.dag, e, true])].map(([soort, w, x, aan]) => `<label class="check"><input type="checkbox" name="${soort}" value="${esc(w)}" ${aan ? "checked" : ""}><span>${esc(x.heet ?? x.naam)} <small class="muted">${dag(x.dag)}</small></span></label>`).join("")}</div>`, "Opslaan",
    (_v, form) => { const aan = (n) => new Set([...form.querySelectorAll(`[name=${n}]:checked`)].map((i) => i.value)), f = aan("feest"), e = aan("eigen"); return zetDicht(d.feest.filter((x) => !f.has(x.naam)).map((x) => x.naam), d.eigen.filter((x) => e.has(x.dag))); }, "Een feestdag geldt voor elk jaar, een eigen dag alleen voor dit jaar.");
  const recht = (m) => vraag(esc(m.naam), `<label>${`Vrije dagen in ${jaar}`} <input type="number" name="dagen" min="0" max="366" step="0.5" inputmode="decimal" value="${m.recht ?? ""}"></label>`, "Opslaan",
    (v) => api("/api/team/verlof/tegoed", { method: "PUT", body: { wie: m.id, jaar, dagen: v.dagen.value === "" ? null : Number(v.dagen.value) } }), "Leeg betekent dat we niet meetellen.");
  return { teken };
}
