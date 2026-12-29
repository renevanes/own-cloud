import { icoon } from "/shared/iconen.js";
import { bladTekst, namenIn, vind, vlakken } from "/shared/zwartzoeken.js";
import { plat } from "/shared/plat.js";

/**
 * Zoeken wat zwart moet, op alle bladzijden tegelijk. Je ziet eerst wat er gevonden is; wat aangevinkt blijft wordt een zwart vlak, dat je daarna bij Schrijven
 * nog kunt slepen of weghalen. Het opslaan (pdf.js, `bouw`) haalt de tekst eronder echt weg. Wat je zoekt en vindt blijft op dit toestel en wordt niet bewaard.
 */
const KIEZEN = [["bsn", "Burgerservicenummers"], ["iban", "Rekeningnummers"], ["aanhef", "Namen achter mevrouw, de heer of Naam:"], ["adres", "Adressen"], ["telefoon", "Telefoonnummers"], ["mail", "Mailadressen"], ["geboren", "Geboortedatums"], ["datum", "Alle andere datums"]];
const KOP = { woord: "Je eigen woorden", ...Object.fromEntries(KIEZEN), aanhef: "Namen", datum: "Datums" };

export function maakZoekzwart({ esc }) {
  const dlg = document.createElement("dialog"); dlg.id = "pdfZwartDlg"; dlg.className = "dlg pb-meer"; document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s); let beurt = 0, keus = { woorden: "", soorten: KIEZEN.map(([k]) => k).filter((k) => k !== "datum") };
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); });
  dlg.addEventListener("close", () => { beurt++; dlg.innerHTML = ""; });
  const venster = (inhoud) => { dlg.innerHTML = `<div class="row"><h3 class="grow">Zoeken en zwart maken</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>${inhoud}`; if (!dlg.open) dlg.showModal(); };

  const pen = document.createElement("canvas").getContext("2d");
  /** Alle tekst van een blad, zoals je het nu ziet: ook wat in invulvelden en opmerkingen staat. Die hebben geen plek per teken, dus daar gaat het hele vak op zwart. */
  async function lees(blad, { beeld }) {
    const p = await beeld.getPage(blad.n + 1), kijk = p.getViewport({ scale: 1, rotation: (p.rotate + blad.draai * 90 + 360) % 360 }), { items, styles } = await p.getTextContent(), vakken = [];
    for (const a of await p.getAnnotations()) {
      const tekst = [a.fieldValue, a.contentsObj?.str, a.titleObj?.str].flat().filter((x) => typeof x === "string" && x.trim()).join("\n"); if (!tekst || !a.rect) continue;
      const [x0, y0] = kijk.convertToViewportPoint(a.rect[0], a.rect[1]), [x1, y1] = kijk.convertToViewportPoint(a.rect[2], a.rect[3]);
      vakken.push({ tekst, vlak: { x: Math.min(x0, x1) / kijk.width, y: Math.min(y0, y1) / kijk.height, b: Math.abs(x1 - x0) / kijk.width, h: Math.abs(y1 - y0) / kijk.height, k: 0 } });
    }
    p.cleanup(); const meet = (s, letter) => { pen.font = `100px ${styles[letter]?.fontFamily ?? "sans-serif"}`; return pen.measureText(s).width; };
    return { ...bladTekst(items), items, kijk, meet, vakken };
  }
  const ligtOnder = (v, dicht = []) => dicht.some((d) => d.x <= v.x + .001 && d.y <= v.y + .001 && d.x + d.b >= v.x + v.b - .001 && d.y + d.h >= v.y + v.h - .001);

  /** Alles wat gevonden is, per tekst: { soort, tekst, bladen, plekken: [{ blad, vlak }] }. `leeg` zijn bladzijden zonder leesbare tekst. */
  async function zoek(bladen, bronnen, wil, mijn) {
    const gelezen = [], leeg = [], groepen = new Map();
    for (const [i, b] of bladen.entries()) {
      $(".pb-uitleg").textContent = `Bladzijde ${i + 1} van ${bladen.length} lezen…`; const l = await lees(b, bronnen[b.bron]); if (mijn !== beurt) return null;
      gelezen.push(l); if (l.tekst.trim().length < 3 && !l.vakken.length) leeg.push(i + 1);
    }
    const namen = wil.soorten.includes("aanhef") ? [...new Set(gelezen.flatMap((l) => [l.tekst, ...l.vakken.map((v) => v.tekst)]).flatMap(namenIn))] : [], zo = { ...wil, namen };
    gelezen.forEach((l, i) => {
      const erbij = (h, lijst) => {
        const nieuw = lijst.filter((v) => !ligtOnder(v, bladen[i].dicht)); if (!nieuw.length) return;
        const sleutel = `${h.soort}:${plat(h.tekst)}`, g = groepen.get(sleutel) ?? { soort: h.soort, tekst: h.tekst, keer: 0, bladen: new Set(), plekken: [] }; groepen.set(sleutel, g); g.keer++; g.bladen.add(i + 1); g.plekken.push(...nieuw.map((vlak) => ({ blad: i, vlak })));
      };
      for (const h of vind(l.tekst, zo)) erbij(h, vlakken(h, l, l.kijk, l.meet));
      for (const v of l.vakken) for (const h of vind(v.tekst, zo)) erbij(h, [v.vlak]);
    });
    return { groepen: [...groepen.values()], leeg };
  }

  function begin(o, fout = "") {
    venster(`<form class="form"><p class="muted">Vul in wat weg moet, of laat je toestel zoeken. Je ziet eerst wat er gevonden is.</p>
      <label>Namen of woorden, elk op een eigen regel<textarea name="woorden" rows="3" maxlength="4000" autocomplete="off" placeholder="Bijvoorbeeld Jan Jansen">${esc(keus.woorden)}</textarea></label>
      <fieldset class="vink-keuze een"><legend>Vanzelf zoeken naar</legend>${KIEZEN.map(([k, naam]) => `<label class="check"><input type="checkbox" name="soort" value="${k}" ${keus.soorten.includes(k) ? "checked" : ""}> ${naam}</label>`).join("")}</fieldset>
      <p class="pb-uitleg muted" role="status"></p><p class="error" role="alert">${esc(fout)}</p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Zoeken</button></div></form>`);
    const mijn = beurt, form = $("form");
    form.onsubmit = async (e) => {
      e.preventDefault(); keus = { woorden: form.elements.woorden.value, soorten: [...dlg.querySelectorAll("[name=soort]:checked")].map((x) => x.value) };
      const wil = { soorten: keus.soorten, woorden: keus.woorden.split("\n").map((w) => w.trim()).filter((w) => w.length > 1) }; if (!wil.soorten.length && !wil.woorden.length) { $(".error").textContent = "Vul een woord in, of kies iets om naar te zoeken."; return; }
      $(".error").textContent = ""; $(".primary").disabled = true;
      try { const uit = await zoek(o.bladen, o.bronnen, wil, mijn); if (uit) toon(o, uit); } catch { if (mijn === beurt) begin(o, "Deze pdf kan hier niet worden doorzocht. Maak hem zelf zwart bij Schrijven."); }
    };
  }

  const waar = (g) => { const b = [...g.bladen], lijst = b.length > 6 ? `${b.slice(0, 6).join(", ")}…` : b.join(", "); return g.keer === 1 ? `1 keer, op bladzijde ${lijst}` : b.length === 1 ? `${g.keer} keer, op bladzijde ${lijst}` : `${g.keer} keer, op bladzijden ${lijst}`; };
  function toon(o, { groepen, leeg }) {
    const scan = !leeg.length ? "" : `<p class="pb-let-op">${leeg.length === 1 ? `Op bladzijde ${leeg[0]} staat geen tekst die te lezen is, bijvoorbeeld een foto of een scan. Kijk die zelf na.` : `Op ${leeg.length} bladzijden staat geen tekst die te lezen is, bijvoorbeeld foto's of scans. Kijk die zelf na: ${leeg.slice(0, 12).join(", ")}${leeg.length > 12 ? "…" : ""}.`}</p>`;
    if (!groepen.length) {
      venster(`<p role="status">Er is niets gevonden om zwart te maken.</p>${scan}<div class="row"><span class="grow"></span><button type="button" class="ghost" data-anders>Anders zoeken</button><button type="button" class="primary" data-close>Sluiten</button></div>`);
      $("[data-anders]").onclick = () => begin(o); return;
    }
    const per = Object.keys(KOP).map((s) => [s, groepen.map((g, i) => [g, i]).filter(([g]) => g.soort === s)]).filter(([, l]) => l.length);
    venster(`<form class="form"><div class="pb-gevonden">${per.map(([s, l]) => `<fieldset class="vink-keuze een"><legend>${KOP[s]}</legend>${l.map(([g, i]) => `<label class="check"><input type="checkbox" value="${i}" checked> <span>${esc(g.tekst)}<small>${waar(g)}</small></span></label>`).join("")}</fieldset>`).join("")}</div>
      ${scan}<p class="muted">Wat in een foto of handtekening staat, vindt je toestel niet. Blader straks zelf nog alles door.</p>
      <p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-anders>Anders zoeken</button><span class="grow"></span><button class="primary"></button></div></form>`);
    const form = $("form"), gekozen = () => [...dlg.querySelectorAll(".pb-gevonden input:checked")].map((x) => groepen[x.value]), tel = () => { const n = gekozen().reduce((s, g) => s + g.keer, 0), k = $(".primary"); k.disabled = !n; k.textContent = n === 1 ? "Maak 1 plek zwart" : `Maak ${n} plekken zwart`; };
    form.onchange = tel; tel(); $("[data-anders]").onclick = () => begin(o);
    form.onsubmit = (e) => {
      e.preventDefault(); const g = gekozen(), per = new Map(), n = g.reduce((s, x) => s + x.keer, 0);
      for (const { tekst, plekken } of g) for (const { blad, vlak } of plekken) { const b = per.get(blad) ?? { dicht: [], weg: [] }; per.set(blad, b); if (!ligtOnder(vlak, b.dicht)) b.dicht.push(vlak); if (!b.weg.includes(tekst)) b.weg.push(tekst); }
      dlg.close(); o.klaar(o.bladen.map((b, i) => (per.has(i) ? { ...b, dicht: [...(b.dicht ?? []), ...per.get(i).dicht], weg: [...(b.weg ?? []), ...per.get(i).weg] } : b)), n);
    };
  }
  return { open: (o) => begin(o), dicht: () => { if (dlg.open) dlg.close(); } };
}
