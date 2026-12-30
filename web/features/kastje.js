import { icoon } from "/shared/iconen.js";
import { bytes } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";

/**
 * Je kastje (src/kastje/routes.ts): alleen bij een cloud die thuis op een kastje draait. Waar je het vindt, de schijf voor je back-up, je herstelsleutel,
 * en opnieuw starten of uitzetten.
 */
const dag = (t) => new Date(t).toLocaleString("nl-NL", { weekday: "long", hour: "2-digit", minute: "2-digit" });

function maak({ api, esc, section, me, houdBij }) {
  const root = section("kastje", "Je kastje"), fold = {};
  let d = null, bezig = false;

  function back() {
    if (!d.backups.length) return `<div class="meer-status warn"><i></i><span class="grow">Nog geen back-up<small>Alles staat nu alleen op je kastje. Steek een USB-schijf in je kastje en kies hem hieronder.</small></span></div>`;
    return d.backups.map((b) => {
      const zin = !b.aan ? ["warn", "De schijf zit er niet aan", "Je back-up staat stil. Steek de schijf er weer in, dan gaat hij vanzelf verder."]
        : b.stil ? ["warn", "De schijf neemt nu niets aan", "Je cloud blijft het proberen. Duurt het lang, haal de schijf er dan uit en steek hem er opnieuw in."]
        : b.achter === null || b.achter > 200 || b.wacht ? ["", "Je back-up loopt", "Laat de schijf eraan zitten tot dit klaar is."]
        : ["ok", "Je back-up is bij", d.laatste ? `De laatste volledige back-up: ${dag(d.laatste)}. Elke wijziging gaat meteen mee.` : "Elke wijziging gaat meteen mee."];
      return `<div class="meer-status ${zin[0]}"><i></i><span class="grow">${zin[1]}<small>${zin[2]}</small></span></div>
        <ul class="meer-group kastje-schijven"><li><div class="meer-row">${icoon("opslag")}<span class="grow">${esc(b.naam ?? "Schijf voor je back-up")}<small>${b.vrij === null ? "" : `${bytes(b.vrij)} vrij van ${bytes(b.bytes)}`}</small></span><button type="button" class="ghost" data-los="${esc(b.id ?? "")}" ${b.aan ? "" : "data-weg"}>${b.aan ? "Loskoppelen" : "Weghalen"}</button></div></li></ul>`;
    }).join("");
  }
  const schijven = () => (!d.schijven.length ? (d.backups.length ? "" : `<p class="muted">Er zit nu geen schijf aan je kastje. Steek je er een in, dan staat hij hier binnen een halve minuut. Een gewone USB-schijf vanaf 256 GB is genoeg voor de meeste mensen.</p>`)
    : `<ul class="meer-group kastje-schijven">${d.schijven.map((s) => `<li><div class="meer-row">${icoon("opslag")}<span class="grow">${esc(s.naam)}<small>${bytes(s.bytes)}. ${!s.kan ? "Je kastje kan deze schijf niet lezen. Deel hem op een computer eerst opnieuw in, als exFAT." : s.oud ? "Hier past geen bestand van meer dan 4 GB op, dus een lange film gaat niet mee." : "Wat er al op staat, blijft staan."}</small></span>${s.kan ? `<button type="button" class="primary" data-kies="${esc(s.id)}" aria-label="Gebruiken: ${esc(s.naam)}">${icoon("goed")} Gebruiken</button>` : ""}</div></li>`).join("")}</ul>`);

  function teken() {
    if (!d.kastje) { root.innerHTML = `<h2>Je kastje</h2><p class="muted">Deze cloud draait niet op een kastje thuis.</p>`; return; }
    root.innerHTML = `<h2>Je kastje</h2>
      <h3 data-nofold>Back-up op een schijf</h3><div data-nofold>${back()}${schijven()}</div>
      <h3>Zo vind je je kastje</h3>
      <ul class="sv-lijst">${d.adressen.map((a) => `<li><div><span class="sv-naam"><b>https://${esc(a)}</b><small>Op je eigen netwerk</small></span></div></li>`).join("")}<li><div><span class="sv-naam"><b>https://${esc(d.naam)}</b><small>Werkt op de meeste computers, ook als het adres hierboven verandert</small></span></div></li></ul>
      <p>Controlecode: <b class="kastje-code">${esc(d.code)}</b>. Vraagt de app hierom, dan hoort daar precies dit te staan.</p>
      <p class="muted">Je kastje werkt bij jou thuis. Onderweg kun je er nog niet bij, en een link die je deelt werkt ook alleen op je eigen netwerk. In een browser op je computer zie je de eerste keer een waarschuwing, omdat je kastje zijn eigen slotje maakt.</p>
      <h3>Herstelsleutel</h3>
      <p>Hiermee open je de back-up op je schijf als je kastje stuk is of kwijt. Schrijf hem op papier en leg dat ergens anders dan het kastje.</p>
      ${d.sleutel ? `<form class="form narrow-form"><label>Je wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label>
        <label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label><p class="error" role="alert"></p><button class="ghost">Herstelsleutel laten zien</button></form>` : `<p class="muted">Die staat op het herstelblad dat je eerder maakte. Je kastje kent hem niet.</p>`}
      <h3>Opnieuw starten of uitzetten</h3>
      <p>Trek de stekker er niet zomaar uit. Zet je kastje eerst hier uit en wacht tot het lampje niet meer knippert.</p>
      <div class="row wrap"><button type="button" class="ghost" data-doe="herstart">Opnieuw starten</button><button type="button" class="ghost danger" data-doe="uit">Uitzetten</button></div>
      ${d.apparaat ? `<p class="muted">Je kastje is een ${esc(d.apparaat)}.</p>` : ""}`;
    foldSections(root, fold);
    for (const b of root.querySelectorAll("[data-kies]")) b.onclick = () => regel(b, "/api/kastje/schijf", { id: b.dataset.kies }, "Je back-up gaat voortaan naar deze schijf.");
    for (const b of root.querySelectorAll("[data-los]")) b.onclick = () => {
      if (confirm("weg" in b.dataset ? "Deze schijf niet meer gebruiken?\n\nWat erop staat blijft staan. Tot je een andere kiest, heb je geen back-up." : "Deze schijf loskoppelen?\n\nWat erop staat blijft staan. Tot je een schijf kiest, heb je geen nieuwe back-up. Wacht op het bericht voordat je hem eruit haalt."))
        void regel(b, "/api/kastje/los", b.dataset.los ? { id: b.dataset.los } : {}, "weg" in b.dataset ? "Deze schijf wordt niet meer gebruikt." : "Klaar. Je kunt de schijf eruit halen.");
    };
    for (const b of root.querySelectorAll("[data-doe]")) b.onclick = () => {
      const uit = b.dataset.doe === "uit";
      if (confirm(uit ? "Je kastje uitzetten?\n\nJe cloud is dan voor niemand meer te bereiken. Aanzetten doe je met de knop op het kastje, of door de stekker er even uit te halen." : "Je kastje opnieuw starten?\n\nJe cloud is dan een paar minuten weg.")) void regel(b, "/api/kastje/doe", { doe: b.dataset.doe }, uit ? "Je kastje gaat uit. Wacht tot het lampje niet meer knippert." : "Je kastje start opnieuw. Over een paar minuten is alles er weer.");
    };
    const form = root.querySelector("form");
    if (form) form.onsubmit = async (e) => {
      e.preventDefault(); const f = form.elements;
      try { sleutel((await api("/api/security/kastje-sleutel", { method: "POST", body: { password: f.password.value, code: f.code.value } })).sleutel); form.reset(); } catch (err) { form.querySelector(".error").textContent = err.message; }
    };
  }
  async function regel(knop, pad, body, klaar) {
    if (bezig) return; bezig = true; knop.disabled = true;
    try { await api(pad, { method: "POST", body }); melding(klaar); if (!body.doe) await laad(); } catch (err) { melding(err.message); knop.disabled = false; }
    bezig = false;
  }
  function sleutel(s) {
    const g = document.createElement("dialog"); g.className = "dlg"; document.body.append(g); g.onclose = () => g.remove();
    g.innerHTML = `<h3>Je herstelsleutel</h3><p>Schrijf deze acht groepen over. Wie dit papier heeft, kan je back-up lezen.</p>
      <ol class="kastje-sleutel">${s.toUpperCase().match(/.{8}/g).map((x) => `<li>${x.slice(0, 4)} ${x.slice(4)}</li>`).join("")}</ol><div class="row"><span class="grow"></span><button type="button" class="primary">Klaar</button></div>`;
    g.querySelector("button").onclick = () => g.close(); g.showModal();
  }

  const typt = () => root.contains(document.activeElement) && document.activeElement.matches("input");
  const kijkMee = houdBij("kastje", async (knop) => {
    if (!me()?.kastje) return false;
    const was = JSON.stringify(d); d = await api("/api/kastje");
    if (!typt() && !bezig && (knop || JSON.stringify(d) !== was)) teken();
    return d.backups.some((b) => b.wacht || b.achter);
  });
  async function laad() { d = await api("/api/kastje"); teken(); kijkMee(); }
  async function show() {
    if (!me()?.kastje) { d = { kastje: false }; return teken(); }
    if (!d) root.innerHTML = `<h2>Je kastje</h2><p class="muted">Bezig met laden…</p>`;
    try { await laad(); } catch (err) { root.innerHTML = `<h2>Je kastje</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  return { show };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "kastje") return d.show(); } };
