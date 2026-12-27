/** De weergaven van Foto's, van groot naar klein; de keuzes voor hoe het verder werkt staan in fotogedrag.js. `groep` = de kopjes die erbij passen. */
export const WEERGAVEN = {
  groot: { naam: "Groot", uitleg: "Twee naast elkaar, per dag", icoon: "groot", groep: "dag" }, dagen: { naam: "Dagen", uitleg: "Met een kopje per dag", icoon: "agenda", groep: "dag" },
  maanden: { naam: "Maanden", uitleg: "Met een kopje per maand", icoon: "tegels", groep: "maand" }, jaren: { naam: "Jaren", uitleg: "Heel klein, om snel iets terug te vinden", icoon: "tabel", groep: "jaar" },
  heel: { naam: "Hele foto's", uitleg: "Niets eraf gesneden", icoon: "heel", groep: "maand" },
};
/** Wat je met twee vingers uit elkaar of naar elkaar toe doorloopt. */
const TRAP = ["jaren", "maanden", "dagen", "groot"];

const namen = new Map(), NU = new Date().getFullYear();
const SCHRIJF = {
  dag: (d) => d.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() === NU ? {} : { year: "numeric" }) }),
  maand: (d) => d.toLocaleDateString("nl-NL", { month: "long", year: "numeric" }), jaar: (d) => String(d.getFullYear()),
};
/** De kop waar een foto onder hoort. Per kop één keer maken: dat is traag, en er staan er zo duizenden in het raster. */
export function kopVan(ms, groep) {
  if (groep === "geen") return "";
  const d = new Date(ms), k = `${groep} ${d.getFullYear()} ${groep === "jaar" ? "" : d.getMonth()} ${groep === "dag" ? d.getDate() : ""}`;
  return namen.get(k) ?? namen.set(k, SCHRIJF[groep](d)).get(k);
}

/** Met twee vingers groter of kleiner. `stap(1)` = groter, `stap(-1)` = kleiner. */
export function knijpen(raster, stap) {
  let begin = 0; const ver = (e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  raster.addEventListener("touchstart", (e) => { begin = e.touches.length === 2 ? ver(e) : 0; }, { passive: true });
  raster.addEventListener("touchmove", (e) => { if (!begin || e.touches.length !== 2) return; const keer = ver(e) / begin; if (keer < 1.35 && keer > 0.74) return; begin = 0; stap(keer > 1 ? 1 : -1); }, { passive: true });
}
/** De weergave ernaast; null = groter of kleiner kan niet. Van hele foto's ga je naar groot of naar maanden. */
export const ernaast = (nu, stap) => (nu === "heel" ? (stap > 0 ? "groot" : "maanden") : TRAP[TRAP.indexOf(nu) + stap] ?? null);
