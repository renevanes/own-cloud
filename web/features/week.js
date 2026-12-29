/** De agenda per uur: uren naar beneden, één tot zeven dagen naast elkaar. Het vak schuift zelf, de pagina niet. */
const HOUR = 44;
const minutes = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };

/** Afspraken die elkaar overlappen komen naast elkaar te staan. */
export function columns(items) {
  const sorted = [...items].sort((a, b) => a.from - b.from || b.to - a.to);
  let group = [], until = -1;
  const close = () => { const n = Math.max(0, ...group.map((x) => x.col + 1)); for (const x of group) x.of = n; group = []; };
  for (const x of sorted) {
    if (x.from >= until) { close(); until = -1; }
    const taken = new Set(group.filter((g) => g.to > x.from).map((g) => g.col));
    x.col = 0; while (taken.has(x.col)) x.col++;
    group.push(x); until = Math.max(until, x.to);
  }
  close();
  return sorted;
}

/** `strook` = de dagen die erboven staan als dat er meer zijn dan je ziet (bij één dag de hele week); `weken` = de weeknummers in de hoek. */
export function drawWeek(root, { days, strook = null, events, bounds, tasksOn, color, esc, tijd, weken = [], begin = 7 }) {
  const today = new Date().toDateString(), keep = root.querySelector(".week-uren")?.scrollTop;
  const per = days.map((d) => {
    const start = d.getTime(), next = new Date(d); next.setDate(d.getDate() + 1); const end = next.getTime();
    const here = events.map((e, i) => ({ e, i, b: bounds(e) })).filter(({ b }) => b[0] < end && b[1] > start);
    const timed = here.filter(({ e }) => !e.all_day).map(({ e, i, b }) => { const from = b[0] <= start ? 0 : minutes(b[0]); return { e, i, from, to: b[1] >= end ? 1440 : Math.max(from + 25, minutes(b[1])) }; });
    return { d, start, all: here.filter(({ e }) => e.all_day), timed: columns(timed), tasks: tasksOn(d) };
  });
  const ruim = days.length <= 3, kop = strook ?? days, dag = (d) => `<button type="button" data-geen-icoon data-dag="${d.getTime()}" class="${d.toDateString() === today ? "today" : ""}${strook && d.getTime() === days[0].getTime() ? " sel" : ""}" ${strook && d.getTime() === days[0].getTime() ? 'aria-current="date"' : ""} aria-label="${d.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" })}"><small>${d.toLocaleDateString("nl-NL", { weekday: "short" })}</small><span class="num">${d.getDate()}</span></button>`;
  /** Zijn er weinig dagen, dan is er plek voor de tijd en de plaats. */
  const erbij = (e) => (ruim ? `<small>${tijd(e.occurrence_start)} – ${tijd(e.occurrence_end)}${e.location ? ` · ${esc(e.location)}` : ""}</small>` : "");
  root.style.setProperty("--dagen", days.length); root.classList.toggle("ruim", ruim);
  root.innerHTML = `<div class="week-kop" style="--dagen:${kop.length}">${weken.length ? `<span class="week-nr" title="Weeknummer"><small>wk</small>${weken.map((w) => `<b>${w}</b>`).join("")}</span>` : "<span></span>"}${kop.map(dag).join("")}</div>
    ${per.some((p) => p.all.length || p.tasks) ? `<div class="week-dag"><span></span>${per.map((p) => `<div>${p.all.map(({ e, i }) => `<button type="button" class="week-ev" data-geen-icoon data-i="${i}" style="--k:${color(e.calendar_id)};background:${color(e.calendar_id)}">${esc(e.title)}</button>`).join("")}${p.tasks ? `<a href="#taken" class="week-taak">${p.tasks} ${p.tasks === 1 ? "taak" : "taken"}</a>` : ""}</div>`).join("")}</div>` : ""}
    <div class="week-uren" tabindex="0" aria-label="Afspraken per uur"><div class="week-vlak" style="height:${24 * HOUR}px"><div class="week-tijd">${Array.from({ length: 23 }, (_, h) => `<small style="top:${(h + 1) * HOUR}px">${h + 1}</small>`).join("")}</div>
      ${per.map((p) => `<div class="week-kolom" data-ms="${p.start}">${p.timed.map((x) => `<button type="button" class="week-ev${x.to - x.from < 50 ? " laag" : ""}" data-geen-icoon data-i="${x.i}" style="--k:${color(x.e.calendar_id)};background:${color(x.e.calendar_id)};top:${x.from / 60 * HOUR}px;height:${(x.to - x.from) / 60 * HOUR - 2}px;left:${x.col / x.of * 100}%;width:${100 / x.of}%"><b>${esc(x.e.title)}</b>${erbij(x.e)}</button>`).join("")}${p.d.toDateString() === today ? `<i class="week-nu" style="top:${minutes(Date.now()) / 60 * HOUR}px"></i>` : ""}</div>`).join("")}</div></div>`;
  root.querySelector(".week-uren").scrollTop = keep ?? begin * HOUR;
}
/** Hoeveel minuten een sleep van `minuten` echt opschuift: het begin (of eind) komt op een kwartier, binnen de dag. Een klein beetje is niets. */
export const opKwartier = (was, minuten, min = 0, max = 1425) => (Math.abs(minuten) < 8 ? 0 : Math.max(min, Math.min(max, Math.round((was + minuten) / 15) * 15)) - was);
/** Een tijdstip zoveel dagen en minuten later op de klok aan de muur: 9 uur blijft 9 uur, ook over de zomertijd heen. */
export function verschuif(ms, dagen, min = 0) { const d = new Date(ms); d.setDate(d.getDate() + dagen); d.setMinutes(d.getMinutes() + min); return d.getTime(); }
/** Het tijdstip waar je in een kolom tikte, afgerond op een half uur. */
export function timeAt(column, clientY) {
  const half = Math.max(0, Math.min(47, Math.floor((clientY - column.getBoundingClientRect().top) / HOUR * 2))), d = new Date(Number(column.dataset.ms));
  d.setHours(Math.floor(half / 2), half % 2 * 30, 0, 0); return d.getTime();
}
