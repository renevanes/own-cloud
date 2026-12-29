import { icoon } from "/shared/iconen.js";
import { keus } from "/shared/deelscherm.js";

/**
 * Een contract maken of wijzigen (src/tekenen/contract.ts): kies een klant en een voorbeeldtekst, vul in wat jullie afspreken, en de pdf is klaar. Alles
 * wat we al weten staat er vast in. De tekst zelf kun je helemaal aanpassen en als eigen voorbeeld bewaren.
 */
const SOORT = { opdracht: "Eenmalige opdracht", onderhoud: "Onderhoud of abonnement", geheim: "Geheimhouding", verwerker: "Verwerkersovereenkomst" };
const WAT = { opdracht: ["Wat ga je doen?", "Bijvoorbeeld een website maken met vijf pagina's"], onderhoud: ["Wat doe je steeds?", "Bijvoorbeeld de website bijhouden en back-ups maken"], geheim: ["Waar gaat het over?", "Bijvoorbeeld een nieuw product dat we samen bedenken"], verwerker: ["Wat doe je voor je klant, en met welke gegevens?", "Bijvoorbeeld de loonadministratie, met namen en salarissen"] };
/** Hier gaat het niet om geld. */
const GRATIS = ["geheim", "verwerker"];
const OPZEG = { "": "Niet afgesproken", "14d": "14 dagen", "1m": "1 maand", "2m": "2 maanden", "3m": "3 maanden" };
const LET = { opdracht: "Werk je lang of vast voor dezelfde klant? Kijk dan bij de Belastingdienst of het geen loondienst is.", onderhoud: "Is je klant een consument? Dan gelden er strengere regels, zoals opzeggen per maand na het eerste jaar.", verwerker: "Je cloud vulde in hoe je de gegevens beveiligt en welke bedrijven je helpen. Kijk bij Tekst aanpassen of dat klopt." };

export async function contractScherm(ctx, { klant, stuk, begin: eerst }) {
  const { ds, api, zet, esc, melding, vervang, probeer, me } = ctx, el = document.createElement("form"); el.className = "te-contract";
  const klanten = !stuk && me().onderdelen?.includes("werk") ? await api("/api/klanten").then((r) => r.items.filter((k) => k.status !== "archief")).catch(() => []) : [];
  const begin = (v) => zet(`/contract/begin?${new URLSearchParams(Object.fromEntries(Object.entries(v).filter(([, w]) => w)))}`);
  let b = await begin(stuk ? { soort: "opdracht", taal: stuk.taal } : { klant, soort: eerst }), eigen = b.eigen, tekst, soort, taal, zelf = false, titelZelf = !!stuk;
  if (stuk) { const c = stuk.tekst; b = { ...b, ...c, klant_id: stuk.klant?.id ?? null, taal: stuk.taal }; zelf = true; }
  ({ tekst, soort, taal } = b);
  const naamSoort = (s) => SOORT[s] ?? eigen.find((t) => t.id === s)?.naam ?? "Eigen tekst", basis = (s) => (SOORT[s] ? s : eigen.find((t) => t.id === s)?.soort ?? "opdracht");
  const titel = () => (b.klant.naam ? `${naamSoort(soort)} ${b.klant.naam}` : naamSoort(soort)).slice(0, 200), veld = (naam, label, w, extra = "") => `<label>${label}<input name="${naam}" value="${esc(w ?? "")}" autocomplete="off" ${extra}></label>`;
  const soorten = () => [...Object.entries(SOORT), ...eigen.map((t) => [t.id, esc(t.naam)]), ...(SOORT[soort] || eigen.some((t) => t.id === soort) ? [] : [[soort, "Eigen tekst"]])];
  function teken() {
    const v = b.velden, [vraag, voorbeeld] = WAT[basis(soort)] ?? WAT.opdracht;
    el.innerHTML = `${klanten.length ? keus("klant_id", "Voor wie", [["", "Iemand anders"], ...klanten.map((k) => [k.id, esc(k.naam)])], b.klant_id ?? "") : ""}${b.klant_id && !stuk ? "" : veld("knaam", "Naam van de ander", b.klant.naam, 'maxlength="200" placeholder="Bijvoorbeeld Bakkerij Jansen" required')}
      <div class="te-twee">${keus("soort", "Soort contract", soorten(), soort)}${keus("taal", "Taal", [["nl", "Nederlands"], ["en", "Engels"]], taal)}</div>
      <label>${vraag}<textarea name="opdracht" rows="3" required maxlength="4000" placeholder="${voorbeeld}">${esc(v.opdracht)}</textarea></label>
      ${GRATIS.includes(basis(soort)) ? "" : veld("bedrag", "Prijs (mag leeg blijven)", v.bedrag, 'maxlength="200" placeholder="Bijvoorbeeld € 1.200 zonder btw"')}
      <div class="te-twee"><label>Begint op<input type="date" name="begin" value="${v.begin ?? ""}"></label>${basis(soort) === "verwerker" ? "" : `<label>Loopt tot en met<input type="date" name="eind" value="${v.eind ?? ""}"></label>`}</div>
      <details class="fold" data-nofold><summary>Opzeggen, betalen en gegevens</summary>${GRATIS.includes(basis(soort)) ? "" : `<div class="te-twee">${keus("opzeg", "Opzegtermijn", [...Object.entries(OPZEG), ...(OPZEG[v.opzeg] === undefined ? [[v.opzeg, esc(v.opzeg)]] : [])], v.opzeg)}<label>Betalen binnen (dagen)<input type="number" name="betalen" min="1" max="365" inputmode="numeric" value="${v.betalen}"></label></div>`}
        ${veld("titel", "Naam van het contract", titelZelf ? b.titel ?? stuk?.titel : titel(), 'maxlength="200"')}${veld("kadres", "Adres van de ander", b.klant.adres, 'maxlength="300"')}${veld("kkvk", "KVK-nummer van de ander", b.klant.kvk, 'maxlength="40"')}${veld("inaam", "Jouw naam of bedrijf", b.ik.naam, 'maxlength="200"')}${veld("iadres", "Jouw adres", b.ik.adres, 'maxlength="300"')}${veld("ikvk", "Jouw KVK-nummer", b.ik.kvk, 'maxlength="40"')}</details>
      ${LET[basis(soort)] ? `<p class="muted te-klein">${LET[basis(soort)]}</p>` : ""}<p class="error" role="alert"></p>
      <div class="te-knoppen"><button class="primary">${icoon("vink")}${stuk ? "Opslaan" : "Contract maken"}</button><button type="button" class="ghost" data-c="tekst">${icoon("tekst")}Tekst aanpassen</button></div><p class="muted te-klein">De voorbeeldtekst is geen juridisch advies. Lees hem goed na voordat je hem gebruikt.</p>`;
  }
  /** Wat er nu ingevuld staat; ook wat in deze soort niet getoond wordt blijft zo bewaard. */
  function lees() {
    const f = el.elements, w = (n, was) => f[n]?.value ?? was;
    b.klant = { naam: w("knaam", b.klant.naam), adres: w("kadres", b.klant.adres), kvk: w("kkvk", b.klant.kvk) }; b.ik = { naam: w("inaam", b.ik.naam), adres: w("iadres", b.ik.adres), kvk: w("ikvk", b.ik.kvk) };
    b.velden = { opdracht: w("opdracht", ""), bedrag: GRATIS.includes(basis(soort)) ? "" : w("bedrag", b.velden.bedrag), begin: f.begin.value || null, eind: f.eind?.value || null, opzeg: GRATIS.includes(basis(soort)) ? "" : w("opzeg", b.velden.opzeg), betalen: Number(w("betalen", b.velden.betalen)) || 30 };
    if (titelZelf) b.titel = f.titel.value;
  }
  /** Opnieuw tekenen, en verder waar je was: het uitklapblok, het veld en de plek in de tekst. */
  const houd = () => {
    const open = el.querySelector("details").open, hier = el.contains(document.activeElement) ? document.activeElement : null, van = hier?.selectionStart, tot = hier?.selectionEnd;
    teken(); el.querySelector("details").open = open; const veld = hier?.name && el.elements[hier.name]; if (!veld) return; veld.focus(); if (Number.isInteger(van)) veld.setSelectionRange(van, tot);
  };
  el.oninput = (e) => { if (e.target.name === "titel") titelZelf = true; if (e.target.name === "knaam" && !titelZelf) { b.klant.naam = e.target.value; el.elements.titel.value = titel(); } };
  el.onchange = (e) => probeer(async () => {
    const n = e.target.name; if (!["klant_id", "soort", "taal"].includes(n)) return; lees(); const w = e.target.value;
    if (n !== "klant_id" && zelf && !confirm("Je paste de tekst zelf aan. Met een andere soort of taal begint de tekst opnieuw. Doorgaan?")) return houd();
    const r = await begin({ klant: n === "klant_id" ? w : stuk ? "" : b.klant_id, soort: n === "soort" ? w : soort, taal: n === "klant_id" ? "" : n === "taal" ? w : taal });
    lees(); // wat je intussen typte
    if (n === "klant_id") { b.klant_id = r.klant_id; b.klant = r.klant; b.ik = r.ik; b.velden.betalen = r.velden.betalen; if (zelf || r.taal === taal) return houd(); }
    ({ tekst, soort, taal } = r); eigen = r.eigen; zelf = false; houd();
  });
  function tekstVenster() {
    lees(); const mijn = eigen.find((t) => t.id === soort);
    const form = ds.venster(`<h3>Tekst aanpassen</h3><p class="muted te-klein">Tussen accolades vullen we het vanzelf in, zoals {klant} of {bedrag}. Een stuk tussen blokhaken valt weg als er niets is ingevuld.</p><label class="sr" for="teTekst">De tekst</label><textarea id="teTekst" name="tekst" rows="12" maxlength="60000">${esc(tekst)}</textarea>
      <details class="fold" data-nofold><summary>Bewaren als eigen voorbeeld</summary><label>Naam<input name="naam" maxlength="100" autocomplete="off" value="${esc(mijn?.naam ?? "")}" placeholder="Bijvoorbeeld Mijn vaste contract"></label>${mijn ? `<button type="button" class="ghost te-weg">${icoon("prullenbak")}Dit voorbeeld weghalen</button>` : ""}</details>`, async (f) => {
      if (!f.tekst.value.trim()) throw new Error("De tekst is leeg"); const naam = f.naam.value.trim(), anders = f.tekst.value !== tekst; tekst = f.tekst.value; if (anders) zelf = true;
      if (naam && (anders || naam !== mijn?.naam)) { const { id } = await zet("/teksten", "POST", { naam, soort: basis(soort), taal, tekst }); eigen = (await begin({ soort: id })).eigen; soort = id; zelf = false; melding("Bewaard als eigen voorbeeld."); houd(); }
    }, { knop: "Gebruiken" });
    const weg = form.querySelector(".te-weg"); if (weg) weg.onclick = () => probeer(async () => { if (!confirm("Dit voorbeeld verdwijnt. Contracten die je ermee maakte blijven. Doorgaan?")) return; await zet(`/teksten/${mijn.id}`, "DELETE"); soort = basis(soort); eigen = eigen.filter((t) => t !== mijn); zelf = true; ds.dlg.close(); houd(); });
  }
  el.onclick = (e) => { if (e.target.closest("[data-c=tekst]")) tekstVenster(); };
  el.onsubmit = async (e) => {
    e.preventDefault(); lees(); const k = el.querySelector("button.primary"), mis = el.querySelector(".error"); k.disabled = true; mis.textContent = "";
    try {
      const body = { titel: el.elements.titel.value.trim() || titel(), taal, soort, tekst, velden: b.velden, ik: b.ik, klant: b.klant }, r = stuk ? await zet(`/${stuk.id}/contract`, "PUT", body) : await zet("/contract", "POST", { ...body, klant_id: b.klant_id || null });
      melding(r.mist.length ? "De pdf is klaar, maar er staan nog puntjes in. Kijk hem goed na." : "De pdf is klaar. Kijk hem goed na."); if (stuk) { if (history.length > 1) history.back(); else vervang(r.id); } else vervang(r.id);
    } catch (err) { k.disabled = false; mis.textContent = err.message; }
  };
  teken(); return { el };
}
