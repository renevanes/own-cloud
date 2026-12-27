import { weekBegin } from "/shared/agendaweergave.js";
import { weeknummer } from "./agendalijst.js";

const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n), sleutel = (d) => d.toDateString();

/** De dagen van dit jaar waarop iets staat. Een afspraak van meer dagen telt op elke dag. */
export function dagenMetIets(events, bounds, jaar) {
  const uit = new Set(), eind = new Date(jaar + 1, 0, 1).getTime(), begin = new Date(jaar, 0, 1).getTime();
  for (const e of events) {
    const [a, b] = bounds(e), tot = Math.min(Math.max(b, a + 1), eind), van = new Date(Math.max(a, begin));
    for (let d = plus(van, 0); d.getTime() < tot; d = plus(d, 1)) uit.add(sleutel(d));
  }
  return uit;
}

/** Een heel jaar op één scherm: twaalf kleine maanden. Tik op een maand om hem te openen; met de muis ook op een dag. */
export function jaarHtml({ jaar, week, iets, namen, weeknummers, nu = new Date() }) {
  const vandaag = sleutel(nu), dezeWeek = sleutel(weekBegin(nu, week));
  return Array.from({ length: 12 }, (_, m) => {
    const eerste = new Date(jaar, m, 1), aantal = new Date(jaar, m + 1, 0).getDate(), begin = weekBegin(eerste, week); let cel = "", bezet = 0;
    for (let r = plus(begin, 0); r.getMonth() === m || r < eerste; r = plus(r, 7)) {
      if (weeknummers) cel += `<i class="wk${sleutel(r) === dezeWeek ? " nu" : ""}">${weeknummer(plus(r, 3))}</i>`;
      for (let i = 0; i < 7; i++) {
        const d = plus(r, i); if (d.getMonth() !== m) { cel += "<span></span>"; continue; }
        const vol = iets.has(sleutel(d)); if (vol) bezet++;
        cel += `<span data-dag="${d.getTime()}" class="${vol ? "iets" : ""}${sleutel(d) === vandaag ? " today" : ""}">${d.getDate()}</span>`;
      }
    }
    const naam = eerste.toLocaleDateString("nl-NL", { month: "long" });
    const uitleg = bezet === 0 ? `${naam}, niets gepland` : bezet === 1 ? `${naam}, op 1 dag staat iets` : `${naam}, op ${bezet} van de ${aantal} dagen staat iets`;
    return `<section class="jaar-maand${nu.getFullYear() === jaar && nu.getMonth() === m ? " nu" : ""}" data-maand="${eerste.getTime()}"><button type="button" class="link" data-geen-icoon aria-label="${uitleg}">${naam}</button>
      <div class="jaar-dagen${weeknummers ? " met-wk" : ""}" aria-hidden="true">${weeknummers ? "<i></i>" : ""}${namen.map((n) => `<b>${n.slice(0, 1)}</b>`).join("")}${cel}</div></section>`;
  }).join("");
}
