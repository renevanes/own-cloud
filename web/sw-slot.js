/*
 * Het slot op wat dit toestel bewaart. De server plakt dit bestand en shared/slotvak.js achter sw.js (src/webschil.ts).
 *
 * Alles hangt aan één geheim van 32 bytes. Waar dat staat, zegt `slot` in de tabel meta:
 *   soort "app"     = in de beveiligde opslag van de telefoon (Android Keystore). De app geeft hem alleen aan deze worker (OfflineSleutel.java);
 *                     een kopie van de bestanden van de telefoon is zonder die telefoon niets waard.
 *   soort "browser" = in deze browser zelf. Dat houdt iemand die losse bestanden bekijkt tegen, niet iemand die dit browserprofiel heeft.
 * In beide gevallen telt een willekeurig getal mee (`zout`) dat bij uitloggen weggaat: wat er daarna nog ergens op de schijf rondzwerft gaat niet meer open.
 * Of dit de app is of een browser hoort de worker van de pagina ("slot"). Zolang hij dat niet weet, of als de app te oud is, blijft alles zoals het was.
 */
const SLOT_APP = "/eigen-app/sleutel";
let slotNu, slotRijen, kastNu, slotBeurt = 0;
/** Een vak dat niets heeft en niets bewaart: zo gedraagt alles zich als de sleutel er even niet is. */
const LEEG_VAK = { match: async () => undefined, deel: async () => null, put: async () => {}, delete: async () => false, keys: async () => [], omzetten: async () => {} };
const letters = (s) => new TextEncoder().encode(s);
async function slotMac(geheim, wat) { return new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", geheim, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), wat)); }
/** Het geheim uit de telefoon, of null als hier geen (nieuwe) app is. Gaat het mis terwijl de app er wel is, dan een fout: later nog eens. */
async function vraagApp() {
  const r = await fetch(SLOT_APP, { headers: { "x-eigen-slot": "1" }, cache: "no-store", credentials: "omit" });
  if (r.headers.get("x-eigen-slot") !== "app") return null; if (!r.ok) throw new Error("De telefoon geeft de sleutel nu niet.");
  return Uint8Array.from(atob((await r.json()).sleutel), (x) => x.charCodeAt(0));
}
const slotNaam = async (geheim) => btoa(String.fromCharCode(...(await slotMac(geheim, letters("naam"))).subarray(0, 12)));
async function haalSlot() {
  let s = await table("meta", "get", "slot"); const app = s ? s.soort === "app" : (await table("meta", "get", "toestel")) === "app";
  if (!s && !app && !(await table("meta", "get", "toestel"))) return null;
  let basis = s?.geheim; if (app) { basis = await vraagApp().catch((e) => { if (s) throw e; return null; }); if (!basis) { if (s) throw new Error("De app geeft de sleutel niet."); return null; } }
  // De telefoon heeft een andere sleutel dan toen: wat er nog staat krijgt niemand meer open. Opnieuw beginnen.
  if (s && app && s.naam !== await slotNaam(basis)) { for (const n of await caches.keys()) if (n.startsWith(PRIVATE)) await caches.delete(n); await table("queue", "clear"); for (const lijst of ["files", "bewaard"]) await table("meta", "put", [], lijst); await table("meta", "put", null, "voorraad"); s = null; }
  if (!s) {
    basis ??= crypto.getRandomValues(new Uint8Array(32));
    s = { soort: app ? "app" : "browser", zout: crypto.getRandomValues(new Uint8Array(32)), ...(app ? { naam: await slotNaam(basis) } : { geheim: basis }), klaar: false }; await table("meta", "put", s, "slot");
  }
  return slotMac(basis, s.zout);
}
/**
 * Het geheim, of null als er (nog) geen slot is. Een fout: er is een slot, maar de sleutel is er nu niet.
 * Steeds één tegelijk: vroegen twee er op een nieuw toestel tegelijk om, dan maakte elk een eigen sleutel, en ging wat met de verliezer op slot kwam nooit meer open.
 */
let slotRij = Promise.resolve();
const slotGeheim = () => (slotNu ??= (slotRij = slotRij.then(haalSlot, haalSlot)).catch((e) => { slotNu = undefined; throw e; }));
function slotVergeten() { slotBeurt++; slotNu = slotRijen = kastNu = undefined; }
async function slotWeg() { await table("meta", "put", null, "slot"); slotVergeten(); }
/** Het geheim voor één vak: een pagina die zelf iets bewaart krijgt alleen dat van haar eigen vak. */
async function vakGeheim(naam) { const g = await slotGeheim(); return g && slotMac(g, letters(`vak ${naam}`)); }
async function vakVan(naam) { let g; try { g = await vakGeheim(naam); } catch { return LEEG_VAK; } return openVak(naam, g); }
/** De kast: wat je cloud het laatst antwoordde, van deze gebruiker. Zelfde handelingen als een Cache, alles op slot. */
async function kast(c) {
  const naam = PRIVATE + c.identity, beurt = slotBeurt; if (kastNu?.naam === naam && await caches.has(naam)) return kastNu.vak;
  const oud = kastNu, vak = await vakVan(naam); if (kastNu !== oud && kastNu?.naam === naam) return kastNu.vak; // iemand anders was net eerder: één lijst voor iedereen
  if (vak !== LEEG_VAK && beurt === slotBeurt) kastNu = { naam, vak }; return vak;
}

// ───────── De tabellen ─────────
const rijSleutel = async () => { const g = await slotGeheim(); return g && (slotRijen ??= sleutelsUit(await slotMac(g, letters("rijen")), "rijen")).then((s) => s.inhoud); };
/** Alleen wat iets over jou zegt: de wachtrij, de namen van de bestanden die je offline bewaart, en welke adressen er klaarstaan (sw-voorraad.js). */
const metSlot = (store, key) => store === "queue" || ["bewaard", "voorraad"].includes(key);
async function dichtBlob(sleutel, blob) {
  const beurt = crypto.randomUUID(), lezer = blob.stream().pipeThrough(dichtStroom(sleutel, beurt)).getReader(), delen = [];
  for (;;) { const { done, value } = await lezer.read(); if (done) return { beurt, dicht: new Blob(delen) }; delen.push(new Blob([value])); } // los per stuk: dan hoeft het niet allemaal tegelijk in het geheugen
}
async function rijDicht(store, value) {
  if (value === null || Array.isArray(value) && !value.length) return value; // niets te verbergen, en wissen moet ook zonder sleutel kunnen
  const sleutel = await rijSleutel(); if (!sleutel) return value;
  const { blob, ...rest } = store === "queue" ? value : { lijst: value };
  return { ...(store === "queue" ? { id: value.id } : {}), slot: await dicht(sleutel, letters(JSON.stringify(rest)), `rij ${value.id ?? ""}`), ...(blob ? { blob: blob instanceof Blob ? await dichtBlob(sleutel, blob) : blob } : {}) };
}
/** Een regel open. Is de sleutel er nu niet, of is de regel beschadigd: undefined. */
async function rijOpen(store, value) {
  if (!value?.slot) return value;
  try { const rest = JSON.parse(new TextDecoder().decode(await ontsluit(await rijSleutel(), value.slot, `rij ${value.id ?? ""}`))); return store === "queue" ? { ...rest, ...(value.blob ? { blob: value.blob } : {}) } : rest.lijst; } catch { return undefined; }
}
/** Het bestand zelf bij een regel in de wachtrij. */
const inhoudVan = async (r) => (r.blob instanceof Blob ? r.blob : new Response(openStroom(await rijSleutel(), r.blob.beurt, r.blob.dicht)).blob());

// ───────── Aanzetten ─────────
/** De pagina zegt of dit de app is. */
async function slotToestel(app) { if (!(await table("meta", "get", "toestel"))) { await table("meta", "put", app ? "app" : "browser", "toestel"); slotVergeten(); } }
/** Wat er nog zonder slot stond gaat er alsnog op; wordt dat afgebroken, dan de volgende keer verder. */
async function slotAan(app) {
  await slotToestel(app); if (!(await slotGeheim())) return;
  const s = await table("meta", "get", "slot"); if (!s || s.klaar) return;
  const c = await config(); if (c) await (await kast(c)).omzetten();
  for (const naam of await caches.keys()) if (naam.startsWith(PRIVATE) && naam !== PRIVATE + c?.identity) await (await vakVan(naam)).omzetten();
  await opBeurt(async () => { for (const r of await table("queue", "getAll")) await table("queue", "put", r); await zetKept(await kept()); });
  const voorraad = await table("meta", "get", "voorraad"); if (voorraad) await table("meta", "put", voorraad, "voorraad");
  const nu = await table("meta", "get", "slot"); if (nu?.zout.join() === s.zout.join()) await table("meta", "put", { ...nu, klaar: true }, "slot");
}
/** Voor het scherm: waar de sleutel staat, en of alles er al achter zit. */
async function slotStand() {
  const s = await table("meta", "get", "slot"), open = await slotGeheim().then((g) => !!g, () => false);
  return { soort: s?.soort ?? null, klaar: !!s?.klaar, open, app: (await table("meta", "get", "toestel")) === "app" };
}
