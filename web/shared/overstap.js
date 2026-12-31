// Eén overzicht van de laatste bekende standen. Een bron die niet antwoordt krijgt nooit een vinkje.
import { haal, zet } from "./lade.js";

export function controleerBronnen({ drive, onedrive, mail, agenda, archief, bedrijf }) {
  const uit = [];
  const rij = (naam, naar, stand, status, tijd) => uit.push({ naam, naar, stand, status, tijd: tijd || null });
  const onbekend = (naam, naar) => rij(naam, naar, "Niet te controleren", "onbekend");
  for (const [bron, naam, naar] of [[drive, "Google Drive", "googledrive"], [onedrive, "OneDrive", "onedrive"]]) {
    if (!bron) { onbekend(naam, naar); continue; }
    for (const b of bron.bronnen) {
      const extern = b.wijze === "laten", verschil = b.aantal !== b.binnen;
      const afwijking = b.fout || b.mapWeg || Object.values(b.lijsten).some(Boolean);
      const status = extern || afwijking ? "kijk" : b.lezen || b.bezig || verschil || !b.gekeken || !b.aan || b.stil ? "wacht" : "bij";
      const stand = extern ? "De bestanden staan nog bij de andere dienst" : `${b.binnen} van ${b.aantal} gekozen bestanden hier`;
      rij(`${naam} · ${b.naam}`, naar, stand, status, b.gekeken);
    }
  }
  if (!mail) onbekend("Mail", "mailkopie");
  for (const s of mail?.sources ?? []) {
    const t = s.status, p = t.progress;
    rij(s.address, "mailkopie", `${t.imported} gekopieerd · ${t.failed ?? 0} mislukt`, t.error || t.loginAgain || t.failed ? "kijk" :
      t.finished || (s.on && t.lastOk && p && p.done >= p.total) ? "bij" : "wacht", t.lastOk);
  }
  if (!agenda) onbekend("Agenda en contacten", "bijhouden");
  for (const b of agenda?.bronnen ?? []) {
    const aan = b.plekken.filter((p) => p.aan);
    if (!aan.length) rij(b.naam, "bijhouden", "Nog niets gekozen", "kijk");
    for (const p of aan) rij(`${b.naam} · ${p.naam}`, "bijhouden", `${p.aantal} hier`, b.fout || p.fout || p.mis || p.weg || p.hierWeg || p.dubbel ? "kijk" :
      p.wacht || b.stil || !p.gelukt ? "wacht" : "bij", p.gelukt);
  }
  if (!archief) onbekend("Import", "importeren");
  const p = archief?.progress;
  if (p) {
    const n = [p.mail, p.photos, p.files, p.contacts, p.calendar, p.notes, p.tasks].reduce((t, v) => t + (v?.added ?? 0), 0);
    rij("Laatste import", "importeren", `${n} toegevoegd`, archief.error || p.mislukt?.length || ["cancelled","paused"].includes(archief.status) ? "kijk" :
      archief.running || archief.wachtTot || archief.stil ? "wacht" : "bij");
  }
  if (bedrijf === null) onbekend("Microsoft 365", "bedrijfover");
  const s = bedrijf?.stand;
  if (s) rij(s.naam || "Microsoft 365", "bedrijfover", `${s.mail.hier} mails · ${s.bestanden.hier} bestanden`,
    s.uitzonderingen || s.fout || s.stand === "gestopt" || s.mail.mis || s.bestanden.mis ? "kijk" :
    s.mail.nog || s.bestanden.nog || !(s.binnen || s.klaar) ? "wacht" : "bij", s.klaar || s.binnen);
  return uit;
}

export function overstap({ api, esc, metTerugknop }, dlg, eigenaar) {
  const taken = ["Ik heb de gekozen mappen, datums en aantallen met de bron vergeleken.", "Ik heb enkele bestanden, oude mail en foto’s geopend.", "Nieuwe mail en foto’s komen ook hier binnen.", "Ik heb agenda’s, gedeelde links en accounts die nog van de oude dienst afhangen gecontroleerd.", "Ik heb een back-up getest en mijn herstelgegevens apart bewaard."];
  const labels = { bij: "Bij", wacht: "Bezig of stil", kijk: "Nakijken", onbekend: "Onbekend" };
  const opslaan = (r) => {
    const a = document.createElement("a");
    a.download = "overstapverslag.json"; a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: "application/json" }));
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  async function laad() {
    const vraag = (pad) => api(pad).catch(() => null);
    const [drive, onedrive, mail, agenda, archief, bedrijf] = await Promise.all([
      vraag("/api/gdrive?dienst=google-drive"), vraag("/api/gdrive?dienst=onedrive"), vraag("/api/mail-kopie"),
      vraag("/api/bijhouden"), vraag("/api/import/status"), eigenaar ? vraag("/api/bedrijfover") : undefined,
    ]);
    const rijen = controleerBronnen({ drive, onedrive, mail, agenda, archief, bedrijf }), op = Date.now();
    const controle = await haal("overstap-controle", {}), sleutel = JSON.stringify(rijen.map(({naam, stand, status}) => [naam, stand, status]));
    const eigen = controle.sleutel === sleutel ? controle.vink : {};
    if (!dlg.open || !dlg.querySelector("[data-overstap-laden]")) return;
    dlg.innerHTML = `<div class="row"><h3 class="grow" data-teken="wissel">Overstapcentrum</h3><button class="ghost" data-dicht>Sluiten</button></div>
      <p role="status" data-advies></p><p class="muted">Bij betekent dat de gekozen gegevens zijn verwerkt. Controleer ook wat buiten je selectie viel. Laat beide diensten voorlopig naast elkaar werken.</p>
      <ul class="meer-group">${rijen.map((r) => `<li><a class="meer-row" href="#instellingen/${r.naar}"><span class="grow">${esc(r.naam)}<small>${esc(r.stand)}${r.tijd ? " · " + esc(new Date(r.tijd).toLocaleString("nl-NL")) : ""}</small></span><strong>${labels[r.status]}</strong></a></li>`).join("")}</ul>
      <details><summary data-teken="vink">Zelf controleren</summary>${taken.map((t, i) => `<label class="check"><input type="checkbox" data-vink="${i}" ${eigen[i] ? "checked" : ""}>${t}</label>`).join("")}</details>
      <div class="row-actions"><button class="ghost" data-nieuw>Opnieuw controleren</button><button class="ghost" data-bewaar>Verslag downloaden</button></div>`;
    const toon = () => {
      const open = rijen.filter((r) => r.status !== "bij").length, nog = taken.filter((_,i) => !eigen[i]).length;
      dlg.querySelector("[data-advies]").textContent = !rijen.length ? "Er zijn nog geen bronnen om te controleren." : open || nog ?
        `Nog te controleren · ${open} bronnen en ${nog} eigen stappen.` : "Alle controles zijn afgevinkt. Beoordeel zelf of je de oude dienst kunt missen.";
    };
    toon();
    dlg.querySelector("[data-dicht]").onclick = () => dlg.close();
    dlg.querySelectorAll("a").forEach((a) => { a.onclick = (e) => {
      e.preventDefault(); addEventListener("popstate", () => { location.hash = a.hash; }, { once: true }); dlg.close();
    }; });
    dlg.querySelectorAll("[data-vink]").forEach((el) => { el.onchange = () => {
      eigen[el.dataset.vink] = el.checked; void zet("overstap-controle", { sleutel, vink: eigen }); toon();
    }; });
    dlg.querySelector("[data-nieuw]").onclick = open;
    dlg.querySelector("[data-bewaar]").onclick = () => opslaan({ op, bronnen: rijen, controle: taken.map((stap,i) => ({ stap, gedaan: !!eigen[i] })) });
  }
  function open() {
    dlg.innerHTML = '<p role="status" data-overstap-laden>Bezig met controleren…</p><button class="ghost">Sluiten</button>';
    dlg.querySelector("button").onclick = () => dlg.close();
    if (!dlg.open) { dlg.showModal(); metTerugknop(dlg); }
    laad().catch((e) => { const p = dlg.querySelector("[data-overstap-laden]"); if (p) p.textContent = e.message; });
  }
  open();
}
