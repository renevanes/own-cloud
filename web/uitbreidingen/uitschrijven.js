import { icoon } from "/shared/iconen.js";
import { bytes, datumTijd } from "/shared/weergave.js";
import { dagKort, kopieer, lokaal, maakBasis } from "/shared/persoonlijk.js";
import { naarGeluid, neemOp } from "./uitschrijven/opname.js";

const API = "/api/uitschrijven", STUK = 4 * 1024 ** 2, TALEN = { nl: "Nederlands", en: "Engels", de: "Duits", fr: "Frans", auto: "Zelf herkennen" };
/** Wat de modellen uit spraak/modellen.json voor je betekenen. */
const MODEL = {
  klein: ["Snel", "Voor een kleine server. Maakt vaker fouten."],
  midden: ["Nauwkeurig", "Beter Nederlands, en ongeveer drie keer zo langzaam."],
  groot: ["Zeer nauwkeurig", "Weinig fouten, maar traag. Voor een server met veel geheugen."],
};
const klok = (ms) => { const s = Math.floor(ms / 1000), u = Math.floor(s / 3600); return `${u ? `${u}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}` : Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** Gesprekken uitschrijven (src/persoonlijk/uitschrijven): opnemen of een opname kiezen, en de tekst teruglezen terwijl je luistert. */
function maakUitschrijven({ root, api, esc, melding, delen }) {
  const b = maakBasis({ root, esc }); let st = null, open = null, mic = null, bezig = null, volgt, zoek = "", zichtbaar = false, beurt = 0;

  // ───────── De lijst ─────────

  const status = (x) => bezig?.id === x.id ? esc(bezig.tekst) : x.stand === "klaar" ? esc(x.begin || "Geen spraak gehoord") : x.stand === "mis" ? esc(x.fout) : x.stand === "sturen" ? "Nog niet uitgeschreven"
    : x.deel === undefined ? "In de rij" : `Uitschrijven, ${Math.floor(x.deel * 100)}%`;
  const rij = (x) => b.rij({ id: x.id, icoon: x.stand === "mis" ? "let-op" : x.stand === "klaar" ? "tekst" : "klok", titel: x.naam, sub: `${esc([dagKort(x.op), x.duur ? klok(x.duur) : ""].filter(Boolean).join(", "))} · ${status(x)}` });
  function model() {
    if (!st.kan) return `<section class="ps-kaart"><p>Uitschrijven werkt niet op dit soort server.</p></section>`;
    if (st.stand === "ophalen") return `<section class="ps-kaart"><p role="status">Je cloud haalt het spraakmodel op, ${Math.floor((st.deel ?? 0) * 100)}%.</p></section>`;
    if (st.stand === "fout") return `<section class="ps-kaart"><p class="error" role="alert">${esc(st.fout)}</p></section>`;
    const m = st.modellen.find((x) => x.id === st.aanrader);
    return `<section class="ps-kaart"><p>${st.eigenaar ? m ? `Je cloud haalt eerst één keer een spraakmodel op (${bytes(m.grootte)}). Daarna gaat er geen geluid of tekst naar buiten.` : "Deze server heeft hier te weinig geheugen voor." : "De eigenaar van deze cloud kan dit aanzetten."}</p>${st.eigenaar && m ? `<div class="row-actions">${b.knop({ doe: "zetaan", icoon: "ophalen", tekst: "Spraakmodel ophalen", vol: true })}</div>` : ""}</section>`;
  }
  function lijst() {
    if (mic) return b.teken(`${b.kop("Opnemen")}<section class="ps-kaart ps-bezig" role="status"><span class="ps-puls">${icoon("geluid")}</span><b class="ps-groot" data-klok>${klok(Date.now() - mic.begin)}</b><span class="muted">Laat het scherm aan tot je klaar bent.</span><div class="row-actions">${b.knop({ doe: "weg", tekst: "Weggooien" })}${b.knop({ doe: "stop", icoon: "stop", tekst: "Klaar", vol: true })}</div></section>`, { stop: () => klaarMetOpnemen(true), weg: () => klaarMetOpnemen(false) });
    const kan = st.stand === "klaar", veld = b.vak.querySelector("input[type=search]"), actief = veld && document.activeElement === veld;
    b.teken(`${b.kop("Gesprekken uitschrijven", { doe: "instellen", icoon: "instellingen", naam: "Instellingen" })}
      ${kan ? `<div class="row-actions">${b.knop({ doe: "opnemen", icoon: "geluid", tekst: "Opnemen", vol: true, uit: !!bezig })}${b.knop({ doe: "kies", icoon: "map", tekst: "Opname kiezen", uit: !!bezig })}</div>` : model()}
      ${st.items.length || zoek ? `<input type="search" placeholder="Zoeken in de tekst" aria-label="Zoeken in de tekst" value="${esc(zoek)}">${b.bladen(st.items, rij, { bij: zoek, leeg: b.leeg("zoek", "Niets gevonden."), boven: 330 })}` : kan ? `<ul class="file-list">${b.leeg("tekst", "Neem een gesprek op of kies een opname. De opname komt in Bestanden, in de map Opnames.")}</ul>` : ""}`,
    { zetaan: () => zet(st.aanrader), instellen, opnemen, kies, open: (id) => { location.hash = `#deel/uitschrijven/${id}`; }, _opnieuw: lijst });
    const nieuw = b.vak.querySelector("input[type=search]"); if (!nieuw) return;
    if (actief) { nieuw.focus(); nieuw.setSelectionRange(zoek.length, zoek.length); }
    let wacht; nieuw.oninput = () => { clearTimeout(wacht); wacht = setTimeout(() => { zoek = nieuw.value.trim(); laad().catch((e) => melding(e.message)); }, 300); };
  }
  async function laad() {
    const mijn = ++beurt, s = await api(API + (zoek ? `?q=${encodeURIComponent(zoek)}` : "")); if (mijn !== beurt) return;
    st = s; if (!open) lijst(); volg();
  }
  /** Zolang er iets loopt, kijken we elke paar seconden hoe ver het is. */
  function volg() {
    clearTimeout(volgt); if (!zichtbaar || mic) return;
    if (st.stand === "ophalen" || st.items.some((x) => x.stand === "wacht") || open?.stand === "wacht") volgt = setTimeout(() => (open ? toon(open.id) : laad()).catch(() => volg()), 4000);
  }
  const zet = async (id) => { try { await api(`${API}/model`, { method: "PUT", body: { model: id } }); await laad(); } catch (e) { melding(e.message); } };

  function instellen() {
    b.venster({ titel: "Instellingen", html: `<label>Taal van het gesprek<select name="taal">${Object.entries(TALEN).map(([id, n]) => `<option value="${id}"${id === st.taal ? " selected" : ""}>${n}</option>`).join("")}</select></label>
      ${st.eigenaar && st.kan ? `<label>Spraakmodel<select name="model"><option value="">Geen, uitschrijven staat uit</option>${st.modellen.map((m) => `<option value="${m.id}"${m.id === st.model ? " selected" : ""}${m.past ? "" : " disabled"}>${MODEL[m.id][0]} (${bytes(m.grootte)})</option>`).join("")}</select></label>${st.modellen.map((m) => `<p class="muted"><b>${MODEL[m.id][0]}</b>: ${MODEL[m.id][1]}${m.past ? "" : " Past niet op deze server."}</p>`).join("")}` : ""}`,
    bewaar: async (f) => {
      if (f.taal.value !== st.taal) await api(`${API}/taal`, { method: "PUT", body: { taal: f.taal.value } });
      if (f.model && f.model.value !== (st.model ?? "")) await api(`${API}/model`, { method: "PUT", body: { model: f.model.value || null } });
      await laad();
    } });
  }

  // ───────── Opnemen en sturen ─────────

  async function opnemen() {
    try { mic = await neemOp(); } catch (e) { return melding(e.message); }
    mic.tik = setInterval(() => { const k = b.vak.querySelector("[data-klok]"); if (k) k.textContent = klok(Date.now() - mic.begin); }, 1000); lijst();
  }
  async function klaarMetOpnemen(bewaren) {
    const m = mic; if (!m) return; clearInterval(m.tik); const blob = await m.stop(); mic = null;
    if (!bewaren) return lijst();
    const op = lokaal(m.begin).replace("T", " ").replace(":", "."), ext = /mp4/.test(blob.type) ? "m4a" : "webm";
    await verwerk(new File([blob], `Gesprek ${op}.${ext}`, { type: blob.type }));
  }
  function kies() {
    const v = b.venster({ titel: "Opname kiezen", vol: false, html: `<div class="row-actions">${b.knop({ doe: "toestel", icoon: "upload", tekst: "Van dit apparaat" })}${b.knop({ doe: "cloud", icoon: "map", tekst: "Uit Bestanden" })}</div><input type="file" accept="audio/*,video/*" hidden>`, doen: {
      toestel: () => v.form.querySelector("input[type=file]").click(),
      cloud: () => { v.dicht(); delen.bijlagen.uitBestanden("Opname kiezen", async ([f]) => { await uitCloud(f.id, f.naam); }); },
    } });
    v.form.querySelector("input[type=file]").onchange = (e) => { const f = e.target.files[0]; v.dicht(); if (f) verwerk(f); };
  }
  const vraag = async (adres, opties) => { const r = await fetch(adres, opties); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Dit lukte niet. Probeer het opnieuw."); return r; };
  /** Eerst bewaren in Bestanden, dan pas uitschrijven: zo is een opname nooit kwijt. */
  async function verwerk(bestand) {
    const o = bezig = { id: null, tekst: "" }; lijst(); melding("Even bewaren in Bestanden…");
    try {
      const map = await api("/api/bestanden/map", { method: "POST", body: { naam: "Opnames", hergebruik: true } }), f = new FormData(); f.append("file", bestand, bestand.name);
      const [r] = await (await vraag(`/api/bestanden/upload?map=${map.id}`, { method: "POST", body: f })).json(); if (r?.fout || !r?.id) throw new Error(r?.fout || "Uploaden lukte niet");
      bezig = null; await stuur(await api(API, { method: "POST", body: { bestand: r.id } }), bestand);
    } catch (e) { if (bezig === o) bezig = null; melding(e.message); await laad().catch(() => {}); }
  }
  async function uitCloud(id, naam) {
    try { await stuur(await api(API, { method: "POST", body: { bestand: id } }), await (await vraag(`/api/bestanden/${id}/inhoud/${encodeURIComponent(naam)}`)).blob()); }
    catch (e) { melding(e.message); await laad().catch(() => {}); }
  }
  /** Het toestel maakt er kaal geluid van en stuurt dat in stukken. */
  async function stuur(gesprek, blob) {
    const o = bezig = { id: gesprek.id, tekst: "Geluid klaarmaken…" }; await laad();
    try {
      const geluid = await naarGeluid(blob);
      for (let p = 0; p < geluid.byteLength; p += STUK) {
        o.tekst = `Versturen, ${Math.floor((p / geluid.byteLength) * 100)}%`; if (!open) lijst();
        await vraag([API, gesprek.id, "geluid"].join("/") + "?" + new URLSearchParams({ vanaf: p, klaar: p + STUK >= geluid.byteLength ? 1 : 0 }), { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: geluid.slice(p, p + STUK) });
      }
      bezig = null; melding("Je cloud schrijft het gesprek uit. Je krijgt een melding als het klaar is.");
    } finally { if (bezig === o) bezig = null; await laad().catch(() => {}); }
  }

  // ───────── Eén gesprek ─────────

  async function toon(id) {
    const x = await api(`${API}/${id}`); if (open?.id !== id) return;
    // Alleen opnieuw tekenen als er iets veranderde: anders stopt het afspelen.
    const oud = open; open = x; if (oud.stand === x.stand && oud.naam === x.naam && x.stand === "klaar" && b.vak.querySelector("[data-tekst]")) return;
    const klaar = x.stand === "klaar", tekst = () => open.zinnen.map((z) => z[1]).join("\n"), opnieuw = x.opname && x.stand !== "wacht";
    b.teken(`${b.kop(esc(x.naam), klaar && x.zinnen.length && { doe: "samenvat", icoon: "samenvatten", naam: "Samenvatten" }, klaar && x.zinnen.length && { doe: "kopieer", icoon: "kopieer", naam: "Tekst kopiëren" }, { doe: "meer", icoon: "puntjes", naam: "Meer" })}
      <p class="muted">${esc([datumTijd(x.op), x.duur ? klok(x.duur) : ""].filter(Boolean).join(" · "))}</p>
      ${x.opname ? `<audio controls preload="metadata" src="${esc(x.opname)}"></audio>` : `<p class="muted">De opname staat niet meer in Bestanden.</p>`}
      ${klaar && x.zinnen.length ? `<ol class="us-tekst" data-tekst data-geen-icoon>${x.zinnen.map(([van, t], i) => `<li><button type="button" data-doe="spring" data-id="${i}"><time>${klok(van)}</time><span>${esc(t)}</span></button></li>`).join("")}</ol>`
        : `<section class="ps-kaart" data-tekst><p role="status">${klaar ? "Er is geen spraak gehoord. Luister of de stemmen te horen zijn, of kies een andere taal bij Instellingen." : status(x)}</p></section>`}
      ${opnieuw && !klaar ? `<div class="row-actions">${b.knop({ doe: "opnieuw", icoon: "herhaal", tekst: "Uitschrijven", vol: true, uit: st?.stand !== "klaar" })}</div>` : ""}`,
    {
      samenvat: () => delen.samenvatten.vat("gesprek", open.id),
      kopieer: async () => melding((await kopieer(tekst())) ? "Tekst gekopieerd." : "Kopiëren lukte niet."),
      spring: (i) => { const a = b.vak.querySelector("audio"); if (a) { a.currentTime = open.zinnen[i][0] / 1000; a.play().catch(() => {}); } },
      opnieuw: () => herhaal(x), meer: () => meer(x, tekst, opnieuw && klaar),
    });
    const a = b.vak.querySelector("audio"), regels = b.vak.querySelectorAll(".us-tekst li"); let nu = -1;
    if (a) a.ontimeupdate = () => {
      const i = open?.zinnen.findLastIndex((z) => z[0] <= a.currentTime * 1000 + 50) ?? -1; if (i === nu) return;
      regels[nu]?.removeAttribute("aria-current"); nu = i; regels[i]?.setAttribute("aria-current", "true"); if (!a.paused) regels[i]?.scrollIntoView({ block: "nearest" });
    };
    volg();
  }
  async function herhaal(x) {
    try { const blob = await (await vraag(x.opname)).blob(); bezig = null; location.hash = "#deel/uitschrijven"; await stuur(x, blob); } catch (e) { melding(e.message); }
  }
  function meer(x, tekst, opnieuw) {
    const v = b.venster({ titel: "Gesprek", vol: false, html: `<label>Naam<input name="naam" required maxlength="200" value="${esc(x.naam)}"></label><div class="row-actions">${x.zinnen.length ? b.knop({ doe: "notitie", icoon: "notitie", tekst: "Naar Notities" }) : ""}${opnieuw ? b.knop({ doe: "opnieuw", icoon: "herhaal", tekst: "Opnieuw uitschrijven" }) : ""}</div><p class="muted">Verwijder je dit gesprek, dan blijft de opname in Bestanden staan.</p>`,
      bewaar: async (f) => { await api(`${API}/${x.id}`, { method: "PATCH", body: { naam: f.naam.value } }); await toon(x.id); },
      weg: async () => { await api(`${API}/${x.id}`, { method: "DELETE" }); location.hash = "#deel/uitschrijven"; },
      doen: {
        notitie: async () => { await api("/api/notities", { method: "POST", body: { titel: x.naam, tekst: tekst().slice(0, 200_000) } }); v.dicht(); melding("Staat in Notities."); },
        opnieuw: () => { v.dicht(); herhaal(x); },
      } });
  }

  return {
    show: async (sub) => {
      zichtbaar = true; open = sub ? { id: sub } : null; if (sub) b.teken("", {});
      try { if (sub) { if (!st) await laad(); await toon(sub); } else await laad(); } catch (e) { b.fout("Gesprekken uitschrijven", e); }
    },
    leave: () => { zichtbaar = false; clearTimeout(volgt); b.vak.querySelector("audio")?.pause(); },
    ververs: () => (open ? toon(open.id) : laad()),
  };
}
export const onderdeel = { maak: maakUitschrijven, stijl: true };
