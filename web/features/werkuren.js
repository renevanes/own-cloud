import { icoon } from "/shared/iconen.js";
import { euro, leesDuur, leesEuro, uurTekst } from "/shared/werkgetallen.js";
import { zonderToetsenbord } from "./ruimte.js";
import { dagTekst, dagVan } from "./taken.js";

export const UREN_SOORT = { werk: "Werk", reis: "Reistijd", admin: "Administratie", werving: "Nieuwe klanten zoeken" };
const vandaag = () => dagVan(new Date());

/** Bij de uren van Werk: een hele week invullen, vaste afspraken per klant en urenbriefjes (src/werk/afspraken.ts en briefje.ts). */
export function createWerkuren({ api, esc, st, naam, zeg, rij, venster, dlg, klantKeuze, ga, teken, probeer, verder, facturen }, delen) {
  const $ = (s, el = document) => el.querySelector(s);
  let afspraken = [];

  // ───────── Weekstaat ─────────
  const sleutel = (u) => JSON.stringify([u.klant, u.project, u.soort, u.tekst]);
  async function haalWeek(van) {
    const { items } = await api(`/api/uren?van=${van}&tot=${verder(van, 6)}&aantal=500`), rijen = new Map();
    for (const u of [...items].reverse().filter((x) => !x.door)) { const s = sleutel(u), r = rijen.get(s) ?? { klant: u.klant, project: u.project, soort: u.soort, tekst: u.tekst, dagen: {} }; (r.dagen[u.dag] ??= []).push(u); rijen.set(s, r); }
    return [...rijen.values()];
  }
  async function weekstaat(van) {
    const [rijen, vorige] = await Promise.all([haalWeek(van), haalWeek(verder(van, -7))]), dagen = Array.from({ length: 7 }, (_, i) => verder(van, i)), kort = (d) => new Date(`${d}T12:00:00`).toLocaleDateString("nl-NL", { weekday: "short" });
    const samenNaam = (r) => { const p = r.klant ? null : st.samen?.find((x) => x.id === r.project); return p ? `${p.klant}, ${p.naam}` : ""; };
    const project = (id) => st.projecten.find((p) => p.id === id)?.naam ?? "";
    const vak = (r, i, d) => { const u = r.dagen[d] ?? [], vast = u.length > 1 || u.some((x) => x.gefactureerd || x.samen?.stand === "goed"), m = u.reduce((n, x) => n + x.minuten, 0); return `<td><input inputmode="decimal" autocomplete="off" aria-label="${esc(naam(r.klant) || r.tekst || UREN_SOORT[r.soort])}, ${dagTekst(d)}" data-rij="${i}" data-dag="${d}" value="${m ? uurTekst(m) : ""}" ${vast ? "disabled" : ""}></td>`; };
    const rijHtml = (r, i) => `<tbody><tr><th colspan="7" scope="colgroup">${esc(naam(r.klant) || samenNaam(r)) || UREN_SOORT[r.soort]}<small>${[project(r.project) && esc(project(r.project)), esc(r.tekst), r.klant && r.soort !== "werk" ? UREN_SOORT[r.soort] : ""].filter(Boolean).join(" · ")}</small></th></tr><tr>${dagen.map((d) => vak(r, i, d)).join("")}</tr></tbody>`;
    const form = venster(`<h3>Hele week invullen</h3><p class="muted">${dagTekst(van)} tot en met ${dagTekst(dagen[6])}. Bijvoorbeeld 1:30 of 1,5.</p><div><table class="weekstaat"><thead><tr>${dagen.map((d) => `<th scope="col">${kort(d)}<small>${Number(d.slice(8))}</small></th>`).join("")}</tr></thead>${rijen.map(rijHtml).join("")}<tfoot><tr>${dagen.map((d) => `<td data-som="${d}"></td>`).join("")}</tr></tfoot></table></div>
      <div class="row weekstaat-bij"><label>Regel erbij<select data-bij>${klantKeuze("", "Kies een klant")}<option value="admin">${UREN_SOORT.admin}</option><option value="werving">${UREN_SOORT.werving}</option></select></label>${vorige.length ? '<button type="button" class="ghost" data-vorige>Vorige week overnemen</button>' : ""}</div>`, {
      vol: true, bewaar: async () => {
        const items = [];
        for (const el of form.querySelectorAll("[data-rij]:not(:disabled)")) {
          const r = rijen[el.dataset.rij], d = el.dataset.dag, u = r.dagen[d]?.[0], t = el.value.trim(), minuten = t && t !== "0" ? leesDuur(t) : 0; if (minuten === (u?.minuten ?? 0)) continue;
          items.push(u ? { id: u.id, dag: d, minuten } : { dag: d, minuten, klant: r.klant, project: r.project, soort: r.soort, tekst: r.tekst });
        }
        if (items.length) await api("/api/uren/week", { method: "PUT", body: { items } });
      },
    });
    const tabel = $("table", form), foot = $("tfoot", form);
    const som = () => { for (const d of dagen) $(`[data-som="${d}"]`, form).textContent = (() => { let n = 0; for (const el of form.querySelectorAll(`[data-dag="${d}"]`)) try { if (el.value.trim() && el.value.trim() !== "0") n += leesDuur(el.value); } catch { /* nog niet af */ } return n ? uurTekst(n) : ""; })(); };
    const erbij = (r) => { rijen.push(r); foot.insertAdjacentHTML("beforebegin", rijHtml(r, rijen.length - 1)); return tabel.querySelectorAll(`[data-rij="${rijen.length - 1}"]`); };
    form.addEventListener("input", som); som();
    $("[data-bij]", form).onchange = (e) => { const v = e.target.value; e.target.value = ""; if (!v) return; const eigen = v === "admin" || v === "werving"; erbij({ klant: eigen ? null : v, project: null, soort: eigen ? v : "werk", tekst: "", dagen: {} })[0].focus(); };
    if ($("[data-vorige]", form)) $("[data-vorige]", form).onclick = (e) => {
      e.target.disabled = true;
      for (const v of vorige) {
        let i = rijen.findIndex((r) => sleutel(r) === sleutel(v)); if (i < 0) { erbij({ ...v, dagen: {} }); i = rijen.length - 1; }
        dagen.forEach((d) => { const m = (v.dagen[verder(d, -7)] ?? []).reduce((n, x) => n + x.minuten, 0), el = $(`[data-rij="${i}"][data-dag="${d}"]`, form); if (m && !el.disabled && !el.value) el.value = uurTekst(m); });
      }
      som();
    };
    zonderToetsenbord(dlg);
  }

  // ───────── Vaste afspraken ─────────
  const over = (a) => {
    if (a.eind && a.eind < vandaag()) return `Gestopt op ${dagTekst(a.eind)}`;
    if (a.minuten === null) return `Deze maand ${uurTekst(a.gebruikt)} uur, alles inbegrepen`;
    const rest = a.minuten - a.gebruikt; if (rest < 0) return `Op, ${uurTekst(-rest)} uur te veel gebruikt`; if (!rest) return "Op";
    return a.soort === "kaart" ? `Nog ${uurTekst(rest)} van ${uurTekst(a.minuten)} uur` : `Deze maand nog ${uurTekst(rest)} van ${uurTekst(a.minuten)} uur`;
  };
  async function afsprakenHtml(k) { afspraken = (await api(`/api/klanten/${k.id}/afspraken?dag=${vandaag()}`)).items; return afspraken.map((a, i) => rij(`data-vast="${i}"`, esc(a.naam), over(a), euro(a.bedrag), a.soort === "kaart" ? "kaartje" : "herhaal")).join(""); }
  function afspraakVenster(a) {
    const klant = st.klant, projecten = st.projecten.filter((p) => p.klant === klant), kaart = a ? a.soort === "kaart" : true;
    if (a) {
      venster(`<h3>${esc(a.naam)}</h3><p>${over(a)}</p><label>Naam<input name="naam" required maxlength="200" value="${esc(a.naam)}"></label><div class="row taak-rij"><label>${kaart ? "Uren op de kaart" : "Uren per maand"}<input name="minuten" inputmode="decimal" ${kaart ? "required" : 'placeholder="Alles"'} value="${a.minuten ? uurTekst(a.minuten) : ""}"></label><label>Stopt op<input type="date" name="eind" value="${a.eind ?? ""}"></label></div>`, {
        weg: async () => { if (!confirm("Deze afspraak verwijderen? De uren die erbij hoorden, kunnen dan weer op een factuur.")) return false; await api(`/api/afspraken/${a.id}`, { method: "DELETE" }); },
        bewaar: async (f) => { await api(`/api/afspraken/${a.id}`, { method: "PATCH", body: { naam: f.naam.value, minuten: f.minuten.value.trim() ? leesDuur(f.minuten.value) : null, eind: f.eind.value || null } }); },
      });
      return zonderToetsenbord(dlg);
    }
    const form = venster(`<h3>Vaste afspraak</h3><div class="seg"><label><input type="radio" name="soort" value="kaart" checked>Strippenkaart</label><label><input type="radio" name="soort" value="maand">Bedrag per maand</label></div>
      <label>Naam<input name="naam" required maxlength="200" value="Strippenkaart"></label><div class="row taak-rij"><label><span data-uren></span><input name="minuten" inputmode="decimal"></label><label>Bedrag zonder btw<input name="bedrag" inputmode="decimal" required></label></div>
      <div class="row taak-rij"><label>Vanaf<input type="date" name="begin" required value="${vandaag()}"></label>${projecten.length ? `<label>Project<select name="project"><option value="">Alles voor deze klant</option>${projecten.map((p) => `<option value="${p.id}">${esc(p.naam)}</option>`).join("")}</select></label>` : ""}</div>
      <label class="check"><input type="checkbox" name="factuur" checked><span data-factuur-tekst></span></label><p class="muted">Uren die hieronder vallen, komen niet meer los op een factuur.</p>`, {
      bewaar: async (f) => {
        const r = await api(`/api/klanten/${klant}/afspraken`, { method: "POST", body: { soort: f.soort.value, naam: f.naam.value, minuten: f.minuten.value.trim() ? leesDuur(f.minuten.value) : null, bedrag: leesEuro(f.bedrag.value), begin: f.begin.value, project: f.project?.value || null, factuur: f.factuur.checked } });
        if (r.factuur) return () => ga(`factuur/${r.factuur}`);
      },
    });
    const bij = () => { const k = form.elements.soort.value === "kaart", n = form.elements.naam; $("[data-uren]", form).textContent = k ? "Uren op de kaart" : "Uren per maand"; form.elements.minuten.required = k; form.elements.minuten.placeholder = k ? "10" : "Alles"; $("[data-factuur-tekst]", form).textContent = k ? "Meteen op een factuur zetten" : "Elke maand een factuur klaarzetten"; if (["Strippenkaart", "Vast bedrag"].includes(n.value)) n.value = k ? "Strippenkaart" : "Vast bedrag"; };
    for (const el of form.querySelectorAll("[name=soort]")) el.onchange = bij; bij();
  }

  // ───────── Urenbriefjes ─────────
  const STAND = { open: "Nog geen antwoord", akkoord: "Akkoord", nee: "Niet akkoord" };
  async function briefjes(klant) {
    const { items } = await api(`/api/klanten/${klant}/briefjes`), [j, m] = vandaag().split("-").map(Number), nu = new Date(), begin = dagVan(new Date(j, m - 1 - (nu.getDate() < 15 ? 1 : 0), 1, 12)), eind = dagVan(new Date(j, m - (nu.getDate() < 15 ? 1 : 0), 0, 12));
    const form = venster(`<h3>Urenbriefjes</h3><p class="muted">Je klant ziet wat je deed en kan akkoord geven.</p>${items.length ? `<ul class="file-list">${items.slice(0, 5).map((b, i) => rij(`data-brief="${i}"`, `${dagTekst(b.van)} tot en met ${dagTekst(b.tot)}`, STAND[b.status] + (b.door ? `, ${esc(b.door)}` : ""), uurTekst(b.minuten), b.status === "akkoord" ? "vink" : "")).join("")}</ul>` : ""}<div class="row taak-rij"><label>Van<input type="date" name="van" required value="${begin}"></label><label>Tot en met<input type="date" name="tot" required value="${eind}"></label></div>`, { knop: "Briefje maken", bewaar: async (f) => { const b = await api(`/api/klanten/${klant}/briefjes`, { method: "POST", body: { van: f.van.value, tot: f.tot.value } }); return () => briefje(b); } });
    zonderToetsenbord(dlg); const lijst = $("ul", form); if (lijst) lijst.onclick = (e) => { const b = e.target.closest("[data-brief]"); if (b) briefje(items[b.dataset.brief]); };
  }
  function briefje(b) {
    const periode = `${dagTekst(b.van)} tot en met ${dagTekst(b.tot)}`, pdf = `/api/briefjes/${b.id}/pdf`;
    venster(`<h3>Urenbriefje</h3><p>${periode}<br><b>${uurTekst(b.minuten)} uur</b><br>${STAND[b.status]}${b.door ? `, ${esc(b.door)}` : ""}</p>${b.bericht ? `<p class="note">${esc(b.bericht)}</p>` : ""}<div class="row-actions"><button type="button" class="ghost" data-b="bekijk">Bekijken</button><button type="button" class="ghost" data-b="mail">Mailen</button>${b.link && b.status === "open" ? '<button type="button" class="ghost" data-b="link">Link kopiëren</button>' : ""}</div>`, { weg: async () => { await api(`/api/briefjes/${b.id}`, { method: "DELETE" }); } });
    $(".row-actions", dlg).onclick = (e) => {
      const d = e.target.closest("[data-b]")?.dataset.b; if (!d) return;
      if (d === "link") return probeer(async () => { await navigator.clipboard.writeText(b.link); dlg.close(); zeg("De link is gekopieerd."); });
      dlg.close(); probeer(() => (d === "bekijk" ? facturen.bekijk(pdf, `uren-${b.van}.pdf`) : facturen.mailMet({ aan: b.mail, onderwerp: `Uren van ${periode}`, tekst: b.link && b.status === "open" ? `In de bijlage staan mijn uren van ${periode}. Akkoord geven kan hier: ${b.link}` : `In de bijlage staan mijn uren van ${periode}. Laat je me weten of het klopt?` }, `uren-${b.van}`, pdf)));
    };
  }
  return { weekstaat, afsprakenHtml, afspraakVenster, briefjes, tik(d) { if (!d.vast) return false; afspraakVenster(afspraken[d.vast]); return true; } };
}
