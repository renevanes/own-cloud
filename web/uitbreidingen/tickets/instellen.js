import { icoon } from "/shared/iconen.js";
import { keus, vink } from "/shared/deelscherm.js";
import { DAGEN, GEVOLG, HAAST, KORT, SOORT, TEKEN, VOORRANG } from "./woorden.js";

/** Hoe Tickets werkt, in een paar zinnen. */
export const hoeWerktHet = ({ ds }) => ds.venster(`<h3>Zo werkt Tickets</h3><ol class="tk-hoe"><li>Iemand meldt iets of vraagt iets. Dat wordt een ticket met een nummer, en komt bij het loket dat erover gaat.</li>
  <li>Iemand achter dat loket pakt het op. Jullie praten erover in het ticket zelf, met bestanden erbij als dat helpt.</li><li>Hoe meer mensen er last van hebben en hoe meer haast het heeft, hoe hoger de voorrang. Bij elke voorrang hoort een afgesproken tijd. Die telt alleen onder werktijd, en staat stil zolang iemand op een antwoord wacht.</li>
  <li>Is er een storingsdienst, dan krijgt om de beurt iemand een oproep als er iets stukgaat terwijl het loket dicht is.</li><li>Is het opgelost, dan zegt wie het meldde of dat klopt. Zo niet, dan gaat het weer open.</li></ol><p class="muted">Alleen wie het meldde, wie meekijkt en wie achter het loket zit kan een ticket lezen. Zet de eigenaar een loket open voor klanten, dan lezen zij jullie antwoorden en de oplossing op een eigen pagina. Notities zien ze nooit.</p>`);

/** Voor de eigenaar: loketten, waar mensen uit kiezen, afgesproken tijden, en wat er vanzelf gaat. */
export function maakInstellen(ctx) {
  const { st, ds, zet, esc, teken, dlg, melding } = ctx; let s = null; const vouw = { loketten: true, keuzes: false, buiten: false, dienst: false };
  const uur = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, min = (t) => { const [u, m] = t.split(":").map(Number); return u * 60 + m; };
  const regel = (doe, id, ic, naam, klein) => `<li><button type="button" class="meer-row" data-doe="${doe}" data-id="${id}">${icoon(ic)}<span class="grow">${naam}<small>${klein}</small></span>${icoon("rechts", "chev")}</button></li>`;
  const wieZin = (l) => (l.wie.length ? esc(l.wie.slice(0, 3).join(", ")) + (l.wie.length > 3 ? ` en ${l.wie.length - 3} anderen` : "") : "Nog niemand");
  async function html(open) {
    if (!st.stand.eigenaar) throw new Error("Dit kan alleen de eigenaar van de cloud"); let klanten, dienst; [s, klanten, dienst] = await Promise.all([zet("/instellen", "GET"), ctx.buiten.blok(), ctx.dienst.blok()]); if (open in vouw && ctx.vak.innerHTML === "") for (const k in vouw) vouw[k] = k === open; const r = s.regels;
    const blok = (id, titel, teken_, in_) => `<details class="fold" data-nofold data-blok="${id}" data-teken="${teken_}" ${vouw[id] ? "open" : ""}><summary>${titel}</summary>${in_}</details>`;
    setTimeout(() => { for (const d of ctx.vak.querySelectorAll("[data-blok]")) d.ontoggle = () => { vouw[d.dataset.blok] = d.open; }; });
    return `<div class="tk-instel">${blok("loketten", "Loketten", "hulp", `<p class="muted tk-uitleg">Een loket is een groep mensen die ergens over gaat, zoals IT, personeelszaken of het gebouw.</p><ul class="files-acts">${s.loketten.map((l) => regel("loket", l.id, "personen", esc(l.naam), l.open ? `${wieZin(l)} · ${l.open} open` : wieZin(l))).join("")}</ul><button type="button" class="ghost" data-doe="loket">${icoon("plus")}Loket erbij</button>`)}
      ${blok("keuzes", "Waar mensen uit kiezen", "lijst", `<p class="muted tk-uitleg">Kant-en-klare meldingen en aanvragen, met de vragen en stappen die erbij horen.</p><ul class="files-acts">${s.keuzes.map((k) => regel("keuze", k.id, TEKEN[k.soort], esc(k.naam), esc(s.loketten.length > 1 ? `${s.loketten.find((l) => l.id === k.loket)?.naam ?? ""} · ${SOORT[k.soort]}` : SOORT[k.soort]))).join("")}</ul><button type="button" class="ghost" data-doe="keuze">${icoon("plus")}Keuze erbij</button>`)}
      ${blok("buiten", "Voor klanten en anderen", "wereld", klanten)}
      ${blok("dienst", "Storingsdienst", "wekker", dienst)}
      <ul class="files-acts tk-los">${regel("tijden", "", "klok", "Afgesproken tijden", `${dagenZin(r.dagen)}, ${uur(r.van)} tot ${uur(r.tot)}`)}${regel("vanzelf", "", "bliksem", "Wat er vanzelf gaat", r.vanzelf ? "Een storing in je cloud wordt een ticket" : "Je cloud maakt zelf geen tickets")}</ul>
      <p class="tk-links"><button type="button" class="link" data-doe="hoe">Hoe werkt dit?</button><a href="#instellingen/rechten">Wie mag tickets oplossen</a></p></div>`;
  }
  const dagenZin = (d) => (d.length === 7 ? "Elke dag" : [1, 2, 3, 4, 5].every((x) => d.includes(x)) && d.length === 5 ? "Maandag tot en met vrijdag" : d.map((x) => DAGEN[x - 1]).join(", "));
  const weg = (tekst, doe) => { const b = document.createElement("button"); b.type = "button"; b.className = "ghost danger"; b.innerHTML = `${icoon("prullenbak")}${tekst}`; b.onclick = async () => { b.disabled = true; try { await doe(); dlg.close(); await teken(); } catch (e) { b.disabled = false; dlg.querySelector(".error").textContent = e.message; } }; dlg.querySelector(".row").prepend(b); };
  const doe = {
    loket: (d) => {
      const l = s.loketten.find((x) => String(x.id) === d.id);
      ds.venster(`<h3>${l ? "Loket wijzigen" : "Loket erbij"}</h3><label>Naam<input name="naam" maxlength="60" required placeholder="Bijvoorbeeld Personeelszaken" value="${esc(l?.naam ?? "")}"></label><label>Waar mensen er terechtkunnen voor<input name="uitleg" maxlength="200" placeholder="Bijvoorbeeld verlof, contracten en je loonstrook" value="${esc(l?.uitleg ?? "")}"></label>
        ${keus("groep", "Wie zit erachter?", [["", "Jij en wie tickets mag oplossen"], ...s.groepen.map((g) => [g.id, esc(g.naam)])], l?.groep_id ?? "")}<p class="muted">Kies je een groep, dan lezen alleen de mensen in die groep mee. Zit jij daar niet in, dan zie jij alleen de aantallen.</p>`,
      (f) => zet(l ? `/loketten/${l.id}` : "/loketten", l ? "PUT" : "POST", { naam: f.naam.value, uitleg: f.uitleg.value, groep_id: f.groep.value ? Number(f.groep.value) : null }), { daarna: teken });
      if (l && s.loketten.length > 1) weg("Loket sluiten", async () => { await zet(`/loketten/${l.id}`, "DELETE"); melding("Het loket is dicht. De tickets zijn er nog."); });
    },
    keuze: (d) => {
      const k = s.keuzes.find((x) => String(x.id) === d.id), regels = (v) => v.split("\n").map((x) => x.trim()).filter(Boolean);
      ds.venster(`<h3>${k ? "Keuze wijzigen" : "Keuze erbij"}</h3><label>Naam<input name="naam" maxlength="80" required placeholder="Bijvoorbeeld nieuwe laptop" value="${esc(k?.naam ?? "")}"></label><label>Uitleg<input name="uitleg" maxlength="200" placeholder="Bijvoorbeeld als de oude stuk is of te traag" value="${esc(k?.uitleg ?? "")}"></label>
        <div class="tk-twee" data-geen-icoon>${s.loketten.length > 1 ? keus("loket", "Loket", s.loketten.map((l) => [l.id, esc(l.naam)]), k?.loket ?? s.loketten[0].id) : ""}${keus("soort", "Soort", Object.entries(SOORT), k?.soort ?? "vraag")}${keus("akkoord", "Wie geeft eerst akkoord?", [["", "Niemand"], ["leiding", "De leidinggevende"], ["eigenaar", "De eigenaar"]], k?.akkoord ?? "")}</div>
        <details class="fold" data-nofold><summary data-teken="lijst">Vragen, stappen en voorrang</summary><label>Wat je wilt weten, één vraag per regel<textarea name="vragen" rows="3" placeholder="Bijvoorbeeld voor wie is het?">${esc((k?.vragen ?? []).join("\n"))}</textarea></label><label>Wat er moet gebeuren, één stap per regel<textarea name="stappen" rows="3" placeholder="Bijvoorbeeld bestellen">${esc((k?.stappen ?? []).join("\n"))}</textarea></label>
        <div class="tk-twee">${keus("gevolg", "Wie heeft er last van?", Object.entries(GEVOLG).sort((a, b) => b[0] - a[0]), k?.gevolg ?? 3)}${keus("haast", "Hoeveel haast heeft het?", Object.entries(HAAST), k?.haast ?? 2)}</div></details>`,
      (f) => zet(k ? `/keuzes/${k.id}` : "/keuzes", k ? "PUT" : "POST", { loket: f.loket ? Number(f.loket.value) : k?.loket ?? s.loketten[0].id, naam: f.naam.value, uitleg: f.uitleg.value, soort: f.soort.value, akkoord: f.akkoord.value, vragen: regels(f.vragen.value).slice(0, 8), stappen: regels(f.stappen.value).slice(0, 30), gevolg: Number(f.gevolg.value), haast: Number(f.haast.value), volgorde: k?.volgorde ?? s.keuzes.length }), { daarna: teken });
      if (k) weg("Weghalen", () => zet(`/keuzes/${k.id}`, "DELETE"));
    },
    tijden: () => {
      const r = s.regels, duur = (naam, nu) => `<select name="${naam}" aria-label="${naam.startsWith("r") ? "Eerste reactie" : "Klaar"}, ${VOORRANG[Number(naam.slice(1)) + 1]}"><option value="">Geen</option>${s.duren.map((d) => `<option value="${d}" ${d === nu ? "selected" : ""}>${KORT[d]}</option>`).join("")}</select>`;
      const form = ds.venster(`<h3>Afgesproken tijden</h3><table class="tk-tijden"><tr><th>Voorrang</th><th>Eerste reactie</th><th>Klaar</th></tr>${[0, 1, 2, 3].map((i) => `<tr><th>${VOORRANG[i + 1]}</th><td>${duur(`r${i}`, r.reageer[i])}</td><td>${duur(`k${i}`, r.klaar[i])}</td></tr>`).join("")}</table>
        <fieldset class="tk-dagen"><legend data-teken="klok">Wanneer telt de tijd?</legend><div>${DAGEN.map((d, i) => `<label class="check"><input type="checkbox" name="dag" value="${i + 1}" ${r.dagen.includes(i + 1) ? "checked" : ""}> ${d}</label>`).join("")}</div><div class="tk-twee"><label>Van<input type="time" name="van" required value="${uur(r.van)}"></label><label>Tot<input type="time" name="tot" required value="${uur(r.tot === 1440 ? 1439 : r.tot)}"></label></div></fieldset>
        ${vink("nacht", "Bij voorrang Direct telt elk uur, ook 's nachts en in het weekend", r.dagEnNacht)}<p class="muted">Een dag is hier een hele werkdag. Dagen waarop het bedrijf dicht is tellen niet mee; die kies je bij Team. Wat al openstaat rekenen we opnieuw uit.</p>`,
      (f) => { const dagen = [...form.querySelectorAll("[name=dag]:checked")].map((x) => Number(x.value)); if (!dagen.length) throw new Error("Kies minstens één dag"); return zet("/regels", "PUT", { dagen, van: min(f.van.value), tot: min(f.tot.value) === 1439 ? 1440 : min(f.tot.value), dagEnNacht: f.nacht.checked, reageer: [0, 1, 2, 3].map((i) => f[`r${i}`].value || null), klaar: [0, 1, 2, 3].map((i) => f[`k${i}`].value || null) }); }, { daarna: teken });
    },
    vanzelf: () => {
      const r = s.regels;
      ds.venster(`<h3>Wat er vanzelf gaat</h3>${vink("vanzelf", "Maak een ticket als er iets stuk is in mijn cloud", r.vanzelf)}<p class="muted">Bijvoorbeeld als een back-up mislukt of een schijf vol raakt. Is het voorbij voordat iemand het oppakt, dan lost het ticket zichzelf op.</p>${s.loketten.length > 1 ? keus("bij", "Bij welk loket?", s.loketten.map((l) => [l.id, esc(l.naam)]), r.vanzelfLoket ?? s.loketten[0].id) : ""}
        ${keus("sluit", "Sluit een opgelost ticket", [["0", "Alleen als de melder het zegt"], ["3", "Na 3 dagen"], ["7", "Na 7 dagen"], ["14", "Na 14 dagen"], ["30", "Na 30 dagen"], ...([0, 3, 7, 14, 30].includes(r.sluitNa) ? [] : [[String(r.sluitNa), `Na ${r.sluitNa} dagen`]])], r.sluitNa)}<p class="muted">Hoelang gesloten tickets blijven staan kies je bij <a href="#instellingen/regels">Regels</a>.</p>`,
      (f) => zet("/regels", "PUT", { vanzelf: f.vanzelf.checked, sluitNa: Number(f.sluit.value), ...(f.bij ? { vanzelfLoket: Number(f.bij.value) } : {}) }), { daarna: teken });
    },
  };
  return { html, doe };
}
