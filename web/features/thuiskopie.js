import { cloudAdres } from "/shared/cloudadres.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";

/** Per merk waar je het vindt. Nagekeken op 25-12-2026: alle drie halen WebDAV op in één richting; de momentopnamen op 30-12-2026. */
const NAS = {
  synology: { naam: "Synology", stappen: ["Installeer Cloud Sync uit het Package Center en kies WebDAV.", "Vul het adres, de naam en het wachtwoord hieronder in.", "Kies een lege map op je NAS en als richting: alleen downloaden.", "Zet aan dat bestanden op de NAS blijven als ze in de cloud verdwijnen.", "Zet met Snapshot Replication elke dag een momentopname van die gedeelde map aan. Dat kan op een Btrfs-volume."] },
  qnap: { naam: "QNAP", stappen: ["Open HBS 3 en voeg bij Opslagruimte een WebDAV-account toe.", "Vul het adres, de naam en het wachtwoord hieronder in.", "Maak een eenrichtingstaak van de cloud naar een lege map op je NAS.", "Kies als actie Kopiëren, niet Spiegelen, en laat hem elke nacht lopen.", "Zet bij Storage & Snapshots elke dag een momentopname aan van het volume met die map."] },
  truenas: { naam: "TrueNAS", stappen: ["Voeg bij Cloud Credentials een WebDAV-account toe.", "Vul het adres, de naam en het wachtwoord hieronder in.", "Maak een Cloud Sync Task met richting PULL en modus COPY.", "Kies een lege map en laat hem elke nacht lopen.", "Maak bij Data Protection een Periodic Snapshot Task voor de dataset met die map."] },
  anders: { naam: "Anders", stappen: ["Elk programma dat WebDAV kan ophalen werkt, zoals rclone op een computer of Raspberry Pi.", "Vul het adres, de naam en het wachtwoord hieronder in.", "Kies kopiëren in plaats van spiegelen, zodat oude back-ups blijven staan.", "Laat het elke nacht vanzelf lopen.", "Maak als het kan elke dag een momentopname (snapshot) van die map."] },
};
const dag = (t) => new Date(t).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
const groot = (b) => (b < 1e9 ? `${Math.max(1, Math.round(b / 1e6))} MB` : `${(b / 1e9).toLocaleString("nl-NL", { maximumFractionDigits: 1 })} GB`);

/**
 * Kopie thuis: je NAS haalt zelf een versleutelde kopie op (src/zekerheid/thuiskopie.ts). Het wachtwoord zie je één keer. Daaronder de telefoons met een
 * kopie (telefoonkopie.js); aanzetten gaat in de app zelf, weghalen kan ook hier.
 */
export function createThuiskopie({ api, esc, section, houdBij }) {
  const root = section("thuiskopie", "Kopie thuis"), fold = {};

  const stand = (s) => (!s.aan ? "" : s.verlopen ? `<p class="error" role="alert">Je NAS kan er niet meer bij. Maak hieronder een nieuw wachtwoord en vul dat in op je NAS.</p>`
    : `<ul class="sv-lijst"><li><div><span class="sv-naam"><b>${s.heel ? `Compleet tot ${dag(s.heel)}` : s.gezien ? "De eerste keer ophalen loopt nog" : "Klaar voor je NAS"}</b><small>${s.gezien ? `Je NAS was hier voor het laatst op ${dag(s.gezien)}.` : "Je NAS is hier nog niet geweest."}</small></span></div></li>
      ${s.bestanden ? `<li><div><span class="sv-naam"><b>${groot(s.bytes ?? 0)} opgehaald</b><small>In je back-up staan nu ${(s.totaal ?? 0).toLocaleString("nl-NL")} bestanden.</small></span></div></li>` : ""}</ul>`);

  /** Op welke telefoons een kopie staat. */
  function telefoons(l) {
    const rij = (t) => `<li data-teken="telefoon"><div><span class="sv-naam"><b>${esc(t.naam)}</b><small>${t.heel ? `Bijgewerkt tot ${dag(t.heel)}, ${groot(t.bytes ?? 0)}.` : "De eerste keer ophalen loopt nog."}${t.rest ? " Niet alles paste; het nieuwste staat erop." : ""}${t.reden === "vol" ? " Er is te weinig ruimte." : ""}</small></span></div>
      <button type="button" class="ghost" data-telefoon="${esc(t.id)}" aria-label="Weghalen: ${esc(t.naam)}">Weghalen</button></li>`;
    return `<h3 data-state="${l.length ? "Aan" : "Uit"}">Op je telefoon</h3>${l.length ? `<ul class="sv-lijst">${l.map(rij).join("")}</ul>`
      : `<p>De app op Android kan ook een versleutelde kopie bijhouden. Je kiest zelf wat erin gaat en hoeveel ruimte die mag nemen. Dat kost niets extra.</p>`}
      <p><a href="#instellingen/telefoon">${window.EigenPhone ? "Naar de kopie op deze telefoon" : "Aanzetten doe je in de app, bij Instellingen, Telefoon"}</a></p>`;
  }

  function teken(s, l) {
    root.innerHTML = `<h2>Kopie thuis</h2>
      <p>Je NAS of je telefoon haalt zelf een kopie van je cloud op. Ook als alle clouds wegvallen, heb jij dan je gegevens nog.</p>
      ${!s.kan ? `<p class="muted">Deze cloud heeft nog geen back-up buiten de server. Regel dat eerst; daarna kun je hier een kopie thuis instellen.</p>` : `${stand(s)}
      <h3>${s.aan ? "Nieuw wachtwoord voor je NAS" : "Instellen"}</h3>
      <form class="form narrow-form"><label>Je eigen wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label>
        <label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label><p class="error" role="alert"></p>
        <button class="primary">${s.aan ? "Nieuw wachtwoord maken" : "Wachtwoord voor je NAS maken"}</button></form>
      <h3>Is dat veilig?</h3>
      <ul><li>De kopie is versleuteld. Wie je NAS steelt, kan er niets mee zonder je herstelsleutel.</li><li>Je NAS haalt, je cloud brengt niets. Je hoeft thuis niets open te zetten.</li><li>Bewaar je herstelsleutel ergens anders dan bij je NAS, bijvoorbeeld op papier bij familie.</li></ul>
      <h3>Op een kastje</h3><p>Heb je geen NAS? Een oude computer kan het ook. Bij <a href="#instellingen/kastjes">Kastjes thuis</a> lees je hoe.</p>
      <h3>Terughalen</h3>
      <p>In de map op je NAS staat LEESMIJ.txt, met twee opdrachten om je cloud thuis te openen. Het programma zit in de kopie, dus dat werkt ook als er geen enkele cloud meer is. Je kiest zelf van welke dag, bijvoorbeeld van vlak voor een inbraak. Probeer het één keer per jaar.</p>
      ${s.aan ? `<h3>Stoppen</h3><p>Je NAS kan er dan niet meer bij. Wat er al op staat, blijft staan.</p><p><button type="button" class="ghost danger" data-stop>Stoppen met de kopie thuis</button></p>` : ""}${telefoons(l)}`}`;
    foldSections(root, fold);
    for (const b of root.querySelectorAll("[data-telefoon]")) b.onclick = async () => {
      const t = l.find((x) => x.id === b.dataset.telefoon);
      if (!confirm(`${t.naam} weghalen?\n\nJe cloud werkt die kopie dan niet meer bij. Wat er al op de telefoon staat, haal je weg in de app. Ben je de telefoon kwijt, sluit hem dan af bij Toestellen.`)) return;
      try { await api(`/api/telefoonkopie/${encodeURIComponent(t.id)}`, { method: "DELETE" }); melding("Weggehaald."); await render(); } catch (err) { melding(err.message); }
    };
    const form = root.querySelector("form"); if (!form) return;
    form.onsubmit = async (e) => {
      e.preventDefault(); const f = form.elements;
      try { const r = await api("/api/security/thuiskopie", { method: "POST", body: { password: f.password.value, code: f.code.value } }); form.reset(); toon(r); } catch (err) { form.querySelector(".error").textContent = err.message; }
    };
    const stop = root.querySelector("[data-stop]");
    if (stop) stop.onclick = async () => {
      if (!confirm("Stoppen met de kopie thuis?")) return;
      try { await api("/api/security/thuiskopie", { method: "DELETE" }); melding("De kopie thuis staat uit."); await render(); } catch (err) { melding(err.message); }
    };
  }

  /** Het wachtwoord en de stappen, één keer. */
  function toon(r) {
    const d = document.createElement("dialog"); d.className = "dlg files-dlg"; document.body.append(d); d.onclose = () => { d.remove(); void render(); };
    const veld = (naam, waarde) => `<label>${naam}<span class="kopie"><input readonly value="${esc(waarde)}"><button type="button" class="ghost" data-kopie>Kopiëren</button></span></label>`;
    const zet = (merk) => {
      d.innerHTML = `<h3>Koppel je NAS</h3><div class="files-soort" role="group" aria-label="Soort NAS">${Object.entries(NAS).map(([id, n]) => `<button type="button" class="ghost" data-soort="${id}" aria-pressed="${id === merk}">${n.naam}</button>`).join("")}</div>
        <ol class="files-stappen">${NAS[merk].stappen.map((s) => `<li>${s}</li>`).join("")}</ol>${veld("Adres", `${cloudAdres()}/dav/thuis/`)}${veld("Naam", r.gebruiker)}${veld("Wachtwoord", r.wachtwoord)}
        <p class="muted">Met momentopnamen blijft ook staan wat later wordt overschreven, bijvoorbeeld door een inbreker.</p><p class="muted">Dit wachtwoord zie je maar één keer. Als je later je eigen wachtwoord wijzigt, heeft je NAS een nieuw wachtwoord nodig.</p><div class="row"><span class="grow"></span><button type="button" class="primary" data-dicht>Klaar</button></div>`;
      for (const b of d.querySelectorAll("[data-soort]")) b.onclick = () => zet(b.dataset.soort);
      d.querySelector("[data-dicht]").onclick = () => d.close();
      for (const b of d.querySelectorAll("[data-kopie]")) b.onclick = async () => { const i = b.previousElementSibling; i.select(); try { await navigator.clipboard.writeText(i.value); } catch { document.execCommand("copy"); } b.textContent = "Gekopieerd"; };
    };
    zet("synology"); d.showModal();
  }

  async function render() {
    try { const [s, t] = await Promise.all([api("/api/thuiskopie"), api("/api/telefoonkopie")]); teken(s, t.telefoons); } catch (e) { root.innerHTML = `<h2>Kopie thuis</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  houdBij("thuiskopie", (knop) => (knop ? render() : false));
  return { show: (naam) => (naam === "thuiskopie" ? render() : undefined) };
}

export const onderdeel = { maak: createThuiskopie, instellingen: (deel, naam) => deel.show(naam) };
