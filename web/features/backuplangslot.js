import { vlag } from "/shared/soevereiniteit.js";
import { dag } from "./backupdoelen.js";

/** Elke maand een back-up op slot die niemand kan openen (src/cluster/langslot.ts): de keuze, en hoe het er per opslagplaats voor staat. */
const DUUR = { 0: "Uit", 3: "Drie maanden", 6: "Een half jaar" };
export const langKop = (l) => (l.maanden ? DUUR[l.maanden] : "Uit");

function stand(p) {
  if (!p.kan) return "Kan hier niet: deze opslag kent zo'n slot niet.";
  if (!p.tot) return p.fout ? "Lukt nog niet, je cloud probeert het opnieuw." : p.bezig ? "Wordt gemaakt." : p.moment ? "Staat er, maar de opslag bevestigt het slot niet." : "Nog niets op slot.";
  const zin = `De back-up van ${dag(p.moment)} staat vast tot ${dag(p.tot)}.`;
  if (p.bestanden === "klaar") return `${zin} Alle bestanden ook.`;
  if (p.bestanden === "nee") return `${zin} De bestanden niet: dat mag de sleutel van je cloud hier niet.`;
  if (p.bestanden === "deels") return `${zin} ${p.wacht === 1 ? "Nog 1 bestand volgt zodra zijn eerste slot eraf is." : `Nog ${p.wacht.toLocaleString("nl-NL")} bestanden volgen zodra hun eerste slot eraf is.`}`;
  return `${zin} De bestanden volgen nu.`;
}
export function langslotBlok(l, esc) {
  if (!l.plekken.length) return `<p class="muted">Je cloud heeft nog geen opslagplaats voor back-ups.</p>`;
  const kan = l.plekken.some((p) => p.kan), er = l.maanden || l.plekken.some((p) => p.tot);
  // Staat er iets vast, dan zegt de lijst het al; zo blijft het scherm kort.
  return `${er ? "" : `<p class="muted">Elke maand zet je cloud één back-up met alle bestanden vast. Niemand kan hem dan weghalen of veranderen, ook jij en de aanbieder niet.</p>`}
    <label>Zo lang op slot<select data-langslot ${kan || l.maanden ? "" : "disabled"}>${l.keuzes.map((m) => `<option value="${m}" ${m === l.maanden ? "selected" : ""}>${DUUR[m]}</option>`).join("")}</select></label>
    ${er || !kan ? `<ul class="feature-list">${l.plekken.map((p) => `<li><span class="grow"><b>${vlag(p.land)} ${esc(p.naam)}</b><small>${stand(p)}</small></span></li>`).join("")}</ul>` : ""}`;
}
/** Vooraf zeggen dat het niet terug kan. */
export const langslotVraag = (maanden, was) => confirm(maanden
  ? `Elke maand een back-up op slot?\n\nWat eenmaal vaststaat, kan ${DUUR[maanden].toLowerCase()} lang niemand weghalen. Ook jij niet, en ook niet als je bij de aanbieder weg wilt of je opslag wilt opzeggen. Zo lang betaal je die opslag dus door.\n\nEr komt elke maand een kopie van de database bij. Foto's, mail en andere bestanden staan er al. Bij AWS, Azure en Google kost vastzetten ook een klein bedrag per duizend bestanden.`
  : `Geen nieuwe back-ups meer op slot zetten?\n\n${was ? "Wat al vaststaat, blijft staan tot zijn einddatum. " : ""}Je gewone back-ups gaan gewoon door.`);
