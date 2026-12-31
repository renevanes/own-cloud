// De proef op de beginpagina: zet een cloud uit en zie wat er gebeurt. Zonder bibliotheken en zonder iets te bewaren.
const proef = document.getElementById("proef");
if (proef) {
  const aan = [true, true, true];
  let leider = 0, gewisseld = false;
  const wolken = [...proef.querySelectorAll(".wolk")];
  const uitslag = () => {
    const [a, b, c] = aan, n = aan.filter(Boolean).length;
    if (n === 3) return [true, "Alles draait. Wat je opslaat staat op twee servers en in twee back-ups."];
    if (n === 2 && !c) return [true, "Je merkt niets. De twee servers met je gegevens draaien door."];
    if (n === 2) return [true, gewisseld ? "De reserve heeft het overgenomen. Dat duurt meestal minder dan een minuut." : "Je merkt niets. De hoofdserver werkt door, met de scheidsrechter erbij."];
    if (n === 0) return [false, "Alles staat uit. Komen er twee terug, dan gaat je cloud vanzelf verder. Heb je thuis een kopie op je eigen NAS, dan heb je die nog."];
    if (!a && !b) return [false, "Beide servers en beide back-ups zijn even onbereikbaar. Er is niets gewist, maar je moet wachten tot er één terug is."];
    return [false, "Eén server alleen stopt met opslaan, zodat er nooit twee versies ontstaan. Komt er een cloud terug, dan gaat hij verder. Anders bouw je hem elders op met je herstelsleutel."];
  };
  const teken = () => {
    if (!aan[leider] && aan[1 - leider] && aan[2]) { leider = 1 - leider; gewisseld = true; }
    if (aan[0] && aan[1]) gewisseld = false;
    const [werkt, tekst] = uitslag();
    wolken.forEach((w, i) => {
      w.classList.toggle("uit", !aan[i]);
      w.querySelector("button").setAttribute("aria-checked", String(aan[i]));
      const naam = w.querySelector("[data-naam]");
      if (naam) naam.textContent = !aan[i] ? "Uitgevallen" : i === leider ? "Hoofdserver" : "Reserve";
      w.classList.toggle("leidt", werkt && i === leider);
    });
    proef.classList.toggle("stil", !werkt);
    document.getElementById("appstand").textContent = werkt ? "werkt gewoon" : "wacht op je cloud";
    document.getElementById("uitslag").textContent = tekst;
  };
  wolken.forEach((w, i) => { w.querySelector("button").onclick = () => { aan[i] = !aan[i]; teken(); }; });
  teken();
}

// De hulp: zoeken in alle uitleg, op dit apparaat. Wat je typt gaat nergens heen.
const zoek = document.getElementById("zoek");
if (zoek) {
  const veld = document.getElementById("zoekveld"), vak = document.getElementById("gevonden"), onderwerpen = document.querySelector(".onderwerpen"), MEEST = 12;
  const plat = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase(), woorden = (s) => plat(s).replace(/['’]s\b/g, "").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
  const LOS = new Set("hoe_doe_ik_dat_een_het_de_mijn_je_me_kan_wat_waar_is_in_op_van_naar_en_of_met_voor_bij_aan_te_wil_how_do_can_my_the_to_of_in_on_for_with_and_or_is_what_where_want".split("_"));
  let lijst, zelfde;
  const haal = () => (lijst ??= fetch("zoek.json").then((r) => r.json()).then((d) => { zelfde = d.zelfde; return d.regels.map((r) => ({ ...r, titel: woorden(r.t), extra: woorden(`${r.w ?? ""} ${r.b ?? ""}`), uitleg: woorden(r.u) })); }));
  const raak = (l, w) => l.some((x) => x.startsWith(w) || (w.length > 4 && x.length > 3 && w.startsWith(x))), midden = (l, w) => w.length > 3 && l.some((x) => x.includes(w));
  // Elk woord moet ergens staan, of een woord dat hetzelfde betekent. In de titel telt het zwaarst.
  const punten = (r, w) => { const ook = zelfde.filter((g) => g.includes(w)).flat(); return raak(r.titel, w) ? 8 : raak(r.extra, w) ? 5 : ook.some((o) => r.titel.includes(o)) ? 4 : midden(r.titel, w) ? 3 : raak(r.uitleg, w) ? 2 : ook.some((o) => r.extra.includes(o) || r.uitleg.includes(o)) ? 1 : 0; };
  const toon = async () => {
    const vraag = veld.value, alle = woorden(vraag), nuttig = alle.filter((w) => !LOS.has(w)), w = nuttig.length ? nuttig : alle;
    vak.hidden = !w.length; onderwerpen.hidden = !!w.length; if (!w.length) return;
    const regels = await haal(); if (veld.value !== vraag) return;
    const tel = (genoeg) => regels.map((r) => { const p = w.map((x) => punten(r, x)); return { r, som: p.filter(Boolean).length >= genoeg ? p.reduce((a, b) => a + b, 0) + (r.p.includes("#") ? 0 : 1) : 0 }; }).filter((x) => x.som).sort((a, b) => b.som - a.som).slice(0, MEEST);
    const gevonden = tel(w.length), beste = gevonden.length || w.length < 2 ? gevonden : tel(w.length - 1);
    vak.replaceChildren(...(beste.length ? beste.map(({ r }) => {
      const a = document.createElement("a"), t = document.createElement("b"), u = document.createElement("span"); a.href = r.p; t.textContent = r.t; u.textContent = r.u; a.append(t, u);
      if (r.b) { const s = document.createElement("small"); s.textContent = r.b; t.append(" ", s); } return a;
    }) : [Object.assign(document.createElement("p"), { textContent: vak.dataset.niets })]));
    history.replaceState(null, "", `?zoek=${encodeURIComponent(vraag)}`);
  };
  zoek.hidden = false; veld.oninput = toon; veld.onfocus = haal; zoek.onsubmit = (e) => { e.preventDefault(); vak.querySelector("a")?.focus(); };
  veld.value = new URLSearchParams(location.search).get("zoek") ?? ""; if (veld.value) toon();
}

// Een link naar één vraag klapt die open.
const open = () => { const d = document.getElementById(decodeURIComponent(location.hash.slice(1))); if (d?.matches("details")) { d.open = true; d.scrollIntoView({ block: "center" }); } };
addEventListener("hashchange", open); open();
// Een geopende vraag krijgt zijn eigen adres, om door te sturen.
for (const d of document.querySelectorAll(".vragen details")) d.addEventListener("toggle", () => { if (d.open) history.replaceState(null, "", `#${d.id}`); });

// Een filmpje: de stap die je hoort is aangewezen, en een tik op een stap springt erheen.
for (const f of document.querySelectorAll(".filmpje")) {
  const film = f.querySelector("video"), stappen = [...f.querySelectorAll("[data-naar]")];
  film.ontimeupdate = () => { const nu = film.paused && !film.currentTime ? -1 : stappen.findLastIndex((s) => Number(s.dataset.naar) <= film.currentTime + 0.1); stappen.forEach((s, i) => (i === nu ? s.setAttribute("aria-current", "step") : s.removeAttribute("aria-current"))); };
  for (const s of stappen) s.onclick = () => { film.currentTime = Number(s.dataset.naar); film.play(); };
}

// Het kastje thuis: wie de code van zijn kastje scant komt hier. Het adres en de vingerafdruk staan achter het hekje, dus die krijgt niemand te zien.
const koppel = document.getElementById("koppel");
if (koppel) {
  const wat = new URLSearchParams(location.hash.slice(1)), adres = wat.get("a") ?? "", vinger = (wat.get("v") ?? "").toLowerCase(), stuk = adres.split(".").map(Number);
  // Alleen een adres in huis. Een link naar een ander adres is geen kastje.
  const thuis = /^\d{1,3}(\.\d{1,3}){3}$/.test(adres) && stuk.every((n) => n < 256) && (stuk[0] === 10 || (stuk[0] === 192 && stuk[1] === 168) || (stuk[0] === 172 && stuk[1] >= 16 && stuk[1] < 32));
  if (thuis && /^[0-9a-f]{64}$/.test(vinger)) {
    const zet = (naam, doe) => koppel.querySelectorAll(`[data-${naam}]`).forEach(doe), android = /android/i.test(navigator.userAgent);
    // Dezelfde acht tekens als op het scherm van het kastje: de eerste veertig bits van de vingerafdruk.
    let n = BigInt(`0x${vinger.slice(0, 10)}`), code = ""; for (let i = 0; i < 8; i++) { code = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[Number(n & 31n)] + code; n >>= 5n; }
    zet("adres", (e) => { e.textContent = adres; }); zet("code", (e) => { e.textContent = `${code.slice(0, 4)} ${code.slice(4)}`; });
    zet("app", (e) => { e.href = `eigencloud://kastje?a=${adres}&v=${vinger}`; e.hidden = !android; }); zet("bij-app", (e) => { e.hidden = !android; });
    zet("web", (e) => { e.href = `https://${adres}/`; e.hidden = android; }); zet("bij-web", (e) => { e.hidden = android; });
    koppel.hidden = false;
  }
}

// Elke stap blijft op het toestel. Wisselen van voorbeeld begint een nieuwe oefening.
const tuin = document.getElementById("proberen");
if (tuin) {
  const verhalen = [
    ["Foto terughalen", "De foto Strand.jpg ontbreekt in je album. Kijk eerst in de prullenbak.", "Prullenbak openen", "Strand.jpg is gisteren verwijderd. De foto kan terug naar het album Zomer.", "Foto terugzetten", "Strand.jpg staat weer in Zomer. Het album telt weer 24 foto’s."],
    ["Overstappen van Google Drive", "Er staan 36 gezinsdocumenten in Google Drive. Je wilt ze ook in je eigen cloud.", "Bestanden kopiëren", "35 van de 36 bestanden zijn gekopieerd. Eén gedeeld bestand kun je alleen bekijken.", "Resultaat controleren", "Laat de oude dienst nog aan. Vraag de eigenaar om een kopie van het ontbrekende bestand."],
    ["Een map delen", "De kascommissie heeft twee leden. Alleen zij mogen het jaarverslag lezen.", "Kascommissie kiezen", "Je deelt de map Jaarverslag met twee mensen. Ze mogen de bestanden bekijken.", "Alleen lezen toestaan", "De twee leden hebben toegang. Andere leden zien de map niet."],
    ["Een betaling herkennen", "Factuur 104 van € 420 staat nog open. Op je afschrift staat een bijschrijving.", "Bedragen vergelijken", "Het bedrag, de klant en het factuurnummer komen overeen. Controleer de voorgestelde koppeling.", "Als betaald markeren", "Factuur 104 is voldaan. Er staat geen herinnering meer klaar."],
    ["Service-uren bijhouden", "Van de tien afgesproken uren zijn er acht gebruikt. Er komen drie werkregels van een uur bij.", "Werkregels controleren", "Twee uur vallen binnen de afspraak. Eén uur komt erbij voor € 95.", "Uren boeken", "De maandstaat toont elf uur gewerkt en € 95 aan meerwerk. Er is nog geen factuur verstuurd."],
  ];
  const keuzes = [...tuin.querySelectorAll(".proefkeuze button")], kaart = tuin.querySelector(".proefkaart");
  const actie = kaart.querySelector("[data-stap]"), reset = kaart.querySelector("[data-reset]");
  let keuze = 0, stap = 0;
  function toon() {
    const v = verhalen[keuze];
    keuzes.forEach((b, i) => b.setAttribute("aria-pressed", String(i === keuze)));
    kaart.querySelector("small").textContent = keuzes[keuze].textContent;
    kaart.querySelector("h3").textContent = v[0];
    kaart.querySelector("p").textContent = v[stap * 2 + 1];
    kaart.querySelector("progress").value = stap;
    actie.textContent = stap === 2 ? "Volgend voorbeeld" : v[stap * 2 + 2];
    reset.disabled = stap === 0;
  }
  keuzes.forEach((b, i) => { b.onclick = () => { keuze = i; stap = 0; toon(); }; });
  actie.onclick = () => { if (stap === 2) { keuze = (keuze + 1) % keuzes.length; stap = 0; } else stap++; toon(); };
  reset.onclick = () => { stap = 0; toon(); actie.focus(); };
  toon(); tuin.hidden = false;
}
