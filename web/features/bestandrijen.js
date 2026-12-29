import { icoon } from "/shared/iconen.js";
import { bytes, weergave } from "/shared/weergave.js";

/** Wat voor bestand het is: het icoon, de tint (niets = grijs) en hoe je het noemt. De eerste regel die past telt. */
const SOORTEN = [
  [/\.(jpe?g|png|webp|avif|bmp|gif|tiff?|heic|heif|svg|dng)$/i, "foto", 285, "Foto"], [/\.(mp4|mov|m4v|avi|mkv|webm|3gp)$/i, "film", 325, "Video"], [/\.(mp3|m4a|wav|flac|ogg|opus|aac)$/i, "geluid", 260, "Geluid"],
  [/\.pdf$/i, "tekst", 6, "Pdf"], [/\.(docx?|odt|rtf|pages)$/i, "tekst", 215, "Document"], [/\.(xlsx?|xlsm|ods|csv|tsv|numbers)$/i, "rekenblad", 140, "Rekenblad"], [/\.(pptx?|odp|key)$/i, "presentatie", 28, "Presentatie"],
  [/\.(txt|md|log)$/i, "tekst", null, "Tekst"], [/\.(epub|mobi|azw3?)$/i, "boek", 45, "Boek"], [/\.(eml|msg)$/i, "mail", 190, "E-mail"], [/\.(zip|rar|7z|tar|t?gz)$/i, "archief", 60, "Zipbestand"],
];
const MAP = ["map", null, "Map"], KLUISMAP = ["slot", null, "Kluismap"], IETS = ["bestand", null, "Bestand"];
export function soortVan(f) {
  if (f.isMap) return f.kluis ? KLUISMAP : MAP;
  const s = SOORTEN.find(([naam]) => naam.test(f.naam)); if (s) return s.slice(1);
  return /^image/.test(f.soort) ? SOORTEN[0].slice(1) : /^video/.test(f.soort) ? SOORTEN[1].slice(1) : /^audio/.test(f.soort) ? SOORTEN[2].slice(1) : IETS;
}
/** Waar het bewaard wordt, als dat iets bijzonders is (src/opslag/archief/merk.ts): het icoontje, wat het betekent, en het woord eronder. */
export const plekVan = (o) => (!o ? null : o.komt ? ["klok", "Wordt teruggehaald uit het diepe archief", "wordt teruggehaald"] : o.wijze === "diep" ? ["koud", o.ver ? "Diep archief. Eerst terughalen, dat kan een dag duren" : "Diep archief", "diep archief"]
  : o.wijze ? ["archief", o.ver ? "Archief. Opent iets later" : "Archief", "archief"] : ["wolk", "Niet op je server, wel in je opslag. Opent iets later", ""]);
/** Hiervan maakt je cloud een klein voorbeeld (src/bestanden/plaatjes.ts). */
const BEELD = /\.(jpe?g|png|webp|avif|bmp|gif|tiff?|heic|heif)$/i;
export const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
const moment = (ms) => `${dag(ms)}<span class="tijd">, ${new Date(ms).toLocaleTimeString("nl-NL", { timeStyle: "short", hour12: weergave().klok === "12" })}</span>`;
export const maat = (n) => (n < 1000 ? `${n} byte${n === 1 ? "" : "s"}` : bytes(n));

/** De weergaven waaruit je kiest; de keuzes voor hoe het verder werkt staan in bestandengedrag.js. */
export const WEERGAVEN = {
  lijst: { naam: "Lijst", uitleg: "Met grootte en datum", icoon: "opsomming" }, compact: { naam: "Compact", uitleg: "Meer onder elkaar", icoon: "compact" },
  tegels: { naam: "Tegels", uitleg: "Met een voorbeeld van je foto's", icoon: "tegels" }, details: { naam: "Details", uitleg: "De hele naam, met soort en tijd", icoon: "tabel" },
};
/** Op welke kolom je sorteert als je op een kop tikt: eerst zo, en nog eens tikken draait het om. */
export const KOLOMMEN = [["Naam", "naam", "naam-af"], ["Soort", "soort", "soort"], ["Grootte", "groot", "klein"], ["Gewijzigd", "nieuw", "oud"]];

/**
 * Eén map of bestand in de lijst. `o`: vorm (een van WEERGAVEN), beeld (kleine voorbeelden tonen), regel (wat eronder staat: beide, datum, grootte, niets),
 * weg (in de prullenbak), extra (stukken die er altijd bij horen, zoals van wie het is) en stip (het rondje van de omgeving).
 */
export function bestandRij(f, i, esc, { vorm, beeld, regel, weg, extra, stip }) {
  const [naam, tint, soort] = soortVan(f), kan = beeld && !weg && BEELD.test(f.naam) && f.id > 0 && !f.elders && !f.adres && !f.data && !f.wacht;
  const vak = kan ? `<span class="tegel beeld"><img loading="lazy" decoding="async" src="/api/bestanden/${Number(f.id)}/mini?v=${Number(f.gewijzigd)}" alt=""></span>` : `<span class="tegel${f.isMap ? " map" : tint === null ? " grijs" : " tint"}"${tint === null ? "" : ` style="--tint:${tint}"`}>${icoon(naam)}</span>`;
  const grootte = f.isMap || f.dicht || f.elders && !f.grootte ? "" : maat(f.grootte), wanneer = weg ? `weggegooid ${dag(f.weg)}` : f.isMap ? "" : dag(f.gewijzigd), dicht = f.dicht ? "Alleen daar te openen" : "";
  const meer = `<button type="button" class="ghost icoonknop" data-more="${i}" aria-label="Meer voor ${esc(f.naam)}">${icoon("puntjes")}</button>`, plek = weg ? null : plekVan(f.opslag), titel = `<b>${stip}${plek ? `<span class="plek-merk" role="img" aria-label="${plek[1]}" title="${plek[1]}">${icoon(plek[0])}</span>` : ""}${vorm === "tegels" ? esc(f.naam).replace(/\.[^.]{1,5}$/, "<wbr>$&") : esc(f.naam)}</b>`;
  if (plek?.[2]) extra = [plek[2], ...extra];
  const rij = (binnen) => `<li><button type="button" class="file-row" data-open="${i}"${vorm === "lijst" ? "" : ` title="${esc(f.naam)}"`}>${vak}${binnen}</button>${meer}</li>`;
  if (vorm === "details") return rij(`<span class="grow">${titel}${extra.length ? `<small>${extra.join(" · ")}</small>` : ""}</span><span class="kol soort">${dicht || soort}</span><span class="kol grootte">${grootte}</span><span class="kol datum">${weg ? wanneer : moment(f.gewijzigd)}</span>`);
  const onder = [f.isMap && !weg ? (f.kluis ? "Kluismap" : regel === "niets" ? "" : "Map") : "", dicht, regel === "beide" || regel === "grootte" ? grootte : "", weg || regel === "beide" || regel === "datum" ? wanneer : "", ...extra].filter(Boolean).join(" · ");
  if (vorm === "compact") return rij(`<span class="grow">${titel}</span><small>${weg ? wanneer : extra[0] ?? (f.isMap ? (f.kluis ? "Kluismap" : "") : regel === "grootte" ? grootte : regel === "niets" ? "" : dag(f.gewijzigd))}</small>`);
  return rij(`<span class="grow">${titel}${onder ? `<small>${onder}</small>` : ""}</span>`);
}
/** De koppen boven de kolommen van Details, waarmee je ook sorteert. Het pijltje wijst omhoog van A naar Z, van klein naar groot en van oud naar nieuw. */
export const kolomKoppen = (nu) => `<li class="kolom-kop">${KOLOMMEN.map(([naam, op, om]) => `<button type="button" class="link" data-geen-icoon data-sorteer="${op === nu ? om : op}" aria-pressed="${[op, om].includes(nu)}">${naam}${[op, om].includes(nu) ? `<i${["naam", "soort", "klein", "oud"].includes(nu) ? ' class="op"' : ""} aria-hidden="true"></i>` : ""}</button>`).join("")}</li>`;
