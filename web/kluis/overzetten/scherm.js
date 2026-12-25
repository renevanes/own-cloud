/** Gegevens overzetten uit René Tools (#stamgegevens/tools): bestand en code, kijken wat erin zit, overzetten, en natellen. */
import { hex, openVerhuis } from "./bestand.js";
import { maakPlan, NAMEN } from "./plan.js";

export function overzetten(k, { kop, terug, klaar }) {
  const { main, $, esc, icoon } = k; let gestopt = false, bezig = false, plan = null;
  const cijfers = (l) => `<ul class="lijst telling">${l.map(([naam, n, extra, goed]) => `<li><span class="tegel">${icoon(goed ? "vink" : "let-op")}</span><span><b>${esc(naam)}</b><small>${esc(extra)}</small></span><b>${n}</b></li>`).join("")}</ul>`;
  function begin(fout = "") {
    main.innerHTML = `${kop("Uit René Tools")}<form class="invul" novalidate><p class="muted">Maak in René Tools bij Stamgegevens een bestand voor Eigen Cloud. Kies dat bestand hier en vul de code in die Tools erbij toont. In Tools verandert er niets.</p>
      <button type="button" id="kies">${icoon("bestand")}<span>Bestand kiezen</span></button><label>Code<input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="60"></label><p class="fout" role="alert">${esc(fout)}</p><div class="onder"><button class="primary">Bekijken</button></div></form>`;
    let bestand = null; $("#terug").onclick = terug; $("#kies").onclick = async () => { const [f] = await k.kiesBestand(); if (f && $("#kies")) { bestand = f; $("#kies span").textContent = f.name; } };
    k.formulier($("form"), async (e) => {
      if (!bestand) throw new Error("Kies eerst het bestand uit René Tools"); if (!e.code.value.trim()) throw new Error("Vul de code in"); if (bestand.size > 100 * 1024 ** 2) throw new Error("Dit bestand is te groot");
      const j = await openVerhuis(new Uint8Array(await bestand.arrayBuffer()), e.code.value); if (gestopt) return; plan = maakPlan(j, k.items(), k.inPrullenbak()); vooraf();
    });
  }
  const problemen = () => (plan.problemen.length ? `<details class="muted"><summary>${plan.problemen.length === 1 ? "1 gegeven klopt niet en gaat niet mee" : `${plan.problemen.length} gegevens kloppen niet en gaan niet mee`}</summary><ul>${plan.problemen.slice(0, 20).map((p) => `<li>${esc([p.bij, p.veld, p.tekst].filter(Boolean).join(" · "))}</li>`).join("")}</ul></details>` : "");
  const rest = () => (plan.onbekend ? `<p class="bezig let-op">${icoon("let-op")}${plan.onbekend === 1 ? "1 onderdeel herkent Eigen Cloud niet. Dat gaat niet mee." : `${plan.onbekend} onderdelen herkent Eigen Cloud niet. Die gaan niet mee.`}</p>` : "") + (plan.mist.length ? `<p class="bezig let-op">${icoon("let-op")}Het bestand is niet compleet. Maak in Tools een nieuw bestand.</p>` : "");
  function vooraf() {
    const l = Object.entries(NAMEN).filter(([s]) => plan.tel[s]).map(([s, n]) => [n, plan.tel[s].bestand, plan.tel[s].stond ? `${plan.tel[s].nieuw} nieuw, ${plan.tel[s].stond} staan hier al` : "Allemaal nieuw", true]);
    main.innerHTML = `${kop("Dit zit erin")}${l.length ? cijfers(l) : `<p class="muted">Er staan geen stamgegevens in dit bestand.</p>`}${rest()}${problemen()}<p class="fout" role="status" id="zeg"></p><div class="onder"><button type="button" class="primary" id="ga" ${l.length ? "" : "disabled"}>Overzetten</button></div>`;
    $("#terug").onclick = () => { if (!bezig) begin(); }; $("#ga").onclick = zet;
  }
  async function zet() {
    if (bezig) return; bezig = true; $("#ga").disabled = true; const zeg = (t) => { if (!gestopt && $("#zeg")) $("#zeg").textContent = t; }, totaal = plan.schrijf.length + plan.fotos.length; let n = 0; const fotos = [];
    try {
      for (const s of plan.schrijf) { if (gestopt) return; zeg(`Bezig: ${++n} van ${totaal}`); k.actief(); const { id, versie, delen, weg, ...oud } = s.oud ?? {}; await k.schrijf(s.oud, { ...oud, ...s.inhoud }, s.id); }
      for (const f of plan.fotos) { if (gestopt) return; zeg(`Bezig: ${++n} van ${totaal}`); k.actief(); fotos.push([await k.bewaarBestand(new Blob([f.data], { type: f.type }), `${k.titel(k.item(f.doc))}.jpg`, { bij: f.doc, kant: f.kant }), f.sha256]); }
      zeg("Natellen…"); let goed = 0; for (const [i, som] of fotos) { if (gestopt) return; k.actief(); if ((await hex(new Uint8Array(await (await k.haal(i)).arrayBuffer()))) === som) goed++; }
      if (!gestopt) uitslag(fotos.length - goed);
    } catch (err) { zeg(`${err.message} Wat al over is, blijft staan. Tik nog eens op Overzetten om verder te gaan.`); if (!gestopt && $("#ga")) { plan = maakPlan(plan.bron, k.items(), k.inPrullenbak()); $("#ga").disabled = false; } }
    finally { bezig = false; }
  }
  /** Opnieuw tellen in de kluis zelf, niet in wat we dachten te hebben gedaan. */
  function uitslag(stuk) {
    const nu = maakPlan(plan.bron, k.items(), k.inPrullenbak()), l = Object.entries(NAMEN).filter(([s]) => nu.tel[s]).map(([s, naam]) => { const t = nu.tel[s], ok = t.stond === t.bestand && !(s === "foto" && stuk); return [naam, `${t.stond - (s === "foto" ? stuk : 0)}/${t.bestand}`, ok ? "Alles is over" : "Niet alles is over", ok]; }), alles = l.every((x) => x[3]) && !nu.mist.length;
    main.innerHTML = `${kop(alles ? "Alles is over" : "Niet alles is over")}${cijfers(l)}${rest()}${problemen()}<p class="muted">${alles ? "Kijk een paar gegevens na. Gooi het bestand uit Tools daarna weg; in Tools zelf staat alles er nog." : "Probeer het nog eens. Er komt niets dubbel in je kluis."}</p><div class="onder"><button type="button" class="primary" id="af">Klaar</button></div>`;
    $("#terug").onclick = $("#af").onclick = klaar;
  }
  begin(); return { stop: () => { gestopt = true; plan = null; } };
}
