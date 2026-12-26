/** Rekenen en tekenen voor de agenda: slepen in de week en de bladen om af te drukken. */
import { test } from "node:test";
import assert from "node:assert/strict";
process.env.TZ = "Europe/Amsterdam";
const { opKwartier, verschuif } = await import("../web/features/week.js" as string);
const { agendaBlad, periode, titelVan } = await import("../web/shared/agendablad.js" as string);
const { weeknummer } = await import("../web/features/agendalijst.js" as string);
const esc = (s: string) => String(s).replace(/</g, "&lt;"), datum = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const tijd = (ms: number) => new Date(ms).toTimeString().slice(0, 5), om = (d: number, u: number, m = 0) => new Date(2026, 11, d, u, m).getTime();

test("slepen springt per kwartier, blijft binnen de dag en houdt de tijd op de klok", () => {
  assert.equal(opKwartier(600, 7), 0); assert.equal(opKwartier(600, 20), 15); assert.equal(opKwartier(610, 60), 65, "10:10 wordt 11:15"); assert.equal(opKwartier(60, -500), -60); assert.equal(opKwartier(1400, 500), 25);
  assert.equal(opKwartier(660, -300, 615, 1440), -45, "nooit korter dan een kwartier");
  const vr = new Date(2026, 2, 27, 9).getTime(); assert.equal(verschuif(vr, 3, 0), new Date(2026, 2, 30, 9).getTime(), "over de zomertijd heen");
});

test("de dagen op een blad", () => {
  const dag = new Date(2026, 11, 26), p = (s: string, week = 1) => { const x = periode(s, { dag, week }); return [datum(x.van), x.dagen]; };
  assert.deepEqual([p("week"), p("week", 0), p("maand"), p("lijst")], [["2026-12-21", 7], ["2026-12-20", 7], ["2026-11-30", 35], ["2026-12-26", 14]]);
  assert.deepEqual(periode("maand", { dag: new Date(2027, 1, 1), week: 1 }).dagen, 28); assert.equal(periode("maand", { dag: new Date(2026, 7, 1), week: 1 }).dagen, 42);
  assert.match(titelVan("week", { ...periode("week", { dag, week: 1 }), dag, weeknummer }), /^Week 52, 21 dec\.? – 27 dec\.? 2026$/);
});

test("week, maand en lijst: alles staat erop, veilig en op de goede dag", () => {
  const dag = new Date(2026, 11, 26), afspraken = [
    { title: "Kapper <b>", location: "Dorp", calendar_id: 1, occurrence_start: om(22, 14), occurrence_end: om(22, 15) },
    { title: "Nachttrein", calendar_id: 2, occurrence_start: om(23, 22), occurrence_end: om(24, 7, 30) }, { title: "Kerst", all_day: 1, calendar_id: 2, occurrence_start: om(25, 0), occurrence_end: om(26, 0) }];
  const maak = (soort: string) => agendaBlad(soort, { ...periode(soort, { dag: soort === "lijst" ? new Date(2026, 11, 21) : dag, week: 1 }), dag, afspraken, taken: [{ titel: "Taart halen", datum: "2026-12-24" }], agendas: [{ id: 1, name: "Privé", color: "#2f6db3" }, { id: 2, name: "Gezin", color: "#a73528" }], grens: (e: any) => [e.occurrence_start, e.occurrence_end], datum, tijd, esc, weeknummer });
  for (const soort of ["week", "maand", "lijst"]) {
    const { html, stijl } = maak(soort);
    assert.ok(html.includes("Kapper &lt;b>") && !html.includes("Kapper <b>")); assert.equal(html.match(/Nachttrein/g)!.length, 2); assert.equal(html.match(/<b>Kerst/g)!.length, 1);
    assert.ok(html.includes("tot 07:30") && html.includes("Taart halen") && html.includes("Privé") && html.includes("#2f6db3")); assert.equal(stijl.includes("size:A4 landscape"), soort !== "lijst");
  }
  assert.equal(maak("maand").html.match(/<td/g)!.length, 35); assert.ok(maak("lijst").html.includes("14:00 – 15:00"));
});
