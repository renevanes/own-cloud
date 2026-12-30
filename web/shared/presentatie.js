import { Zip } from "./zip.js";

/** Bewerk alleen de tekst van bestaande dia’s. Lees de volgorde uit het presentatiebestand.
 * Afbeeldingen, animaties en notities blijven in de zip. Volg nooit externe relaties. */
export async function presentatie(mijn, inhoud, vuil) {
  const zip = Zip.lees(inhoud), doc = await zip.xml("ppt/presentation.xml"), rel = await zip.xml("ppt/_rels/presentation.xml.rels");
  const fout = () => { throw new Error("De dia’s konden niet worden gelezen."); };
  if (!doc || !rel) fout();
  const relaties = new Map();
  for (const r of rel.documentElement.children) {
    const pad = (r.getAttribute("Target") || "").replace(/^\/ppt\//, "");
    if (r.getAttribute("TargetMode") !== "External" && /^slides\/[^/]+\.xml$/i.test(pad)) relaties.set(r.getAttribute("Id"), "ppt/" + pad);
  }
  const volgorde = doc.getElementsByTagNameNS("*", "sldIdLst")[0];
  const paden = [...(volgorde?.children ?? [])].map((s) => relaties.get([...s.attributes].find((a) => a.localName === "id" && a.namespaceURI)?.value));
  if (!paden.length || paden.some((p) => !p || !zip.heeft(p))) fout();
  const gewijzigd = new Map(), { box } = mijn;
  box.innerHTML = `<div class="dia-lezer"><div class="row"><button type="button" class="ghost" data-vorige>Vorige</button><b class="grow" aria-live="polite"></b><button type="button" class="ghost" data-volgende>Volgende</button></div><p class="note">Tekstweergave. Beelden en opmaak blijven bewaard.</p><div data-tekst></div></div>`;
  const [terug, verder] = box.querySelectorAll("button"), tekst = box.querySelector("[data-tekst]"), kop = box.querySelector("b");
  let index = 0;
  async function toon(i) {
    const pad = paden[i];
    terug.disabled = verder.disabled = true;
    try {
      const dia = gewijzigd.get(pad) ?? await zip.xml(pad);
      if (!dia) fout();
      const velden = document.createDocumentFragment();
      for (const t of dia.getElementsByTagNameNS("*", "t")) {
        if (!t.namespaceURI?.endsWith("/drawingml/2006/main") && !t.namespaceURI?.endsWith("/drawingml/main")) continue;
        if (t.parentElement.localName !== "r") continue;
        const veld = document.createElement("textarea");
        veld.value = t.textContent; veld.rows = Math.max(1, Math.min(6, Math.ceil(veld.value.length / 45)));
        veld.readOnly = !mijn.bezig;
        veld.setAttribute("aria-label", `Tekstvak ${velden.childElementCount + 1}`);
        veld.oninput = () => { t.textContent = veld.value; gewijzigd.set(pad, dia); vuil(); };
        velden.append(veld);
      }
      index = i; kop.textContent = `Dia ${i + 1} van ${paden.length}`;
      tekst.replaceChildren(velden.childElementCount ? velden : "Geen bewerkbare tekst op deze dia.");
    } finally { terug.disabled = index === 0; verder.disabled = index === paden.length - 1; }
  }
  const stap = (i) => toon(i).catch((e) => { kop.textContent = e.message; });
  terug.onclick = () => stap(index - 1); verder.onclick = () => stap(index + 1);
  mijn.begin = () => { for (const t of tekst.children) t.readOnly = false; };
  mijn.blob = async () => {
    for (const [pad, dia] of gewijzigd) await zip.zet(pad, dia);
    return zip.blob("application/vnd.openxmlformats-officedocument.presentationml.presentation");
  };
  await toon(0);
}
