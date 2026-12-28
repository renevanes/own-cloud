import { eenStuk, voegSamen, wijzigingen } from "/shared/tekstverschil.js";

/**
 * Samen typen (src/samen): wie dezelfde tekst open heeft ziet elkaars wijzigingen meteen. Dit bestand weet niets van notities; een scherm koppelt zijn
 * velden met `koppel`. Het scherm blijft de tekst ook zelf kunnen bewaren: zolang `actief()` niet waar is, doet het precies wat het altijd al deed.
 *
 * Typ je alleen, dan gaat er even vaak iets naar de cloud als vroeger. Is er iemand bij, dan gaat het meteen. Valt de verbinding weg, dan blijft alles
 * wat je typt in het veld staan; duurt het te lang, dan laat dit onderdeel los (`bijLos`) en bewaart het scherm de hele tekst, desnoods op dit
 * toestel. Komt de lijn terug, dan voegt het beide teksten samen en gaat het verder.
 */
const SNEL = 60, ALLEEN = 1_200, UITERLIJK = 6_000, OPGEVEN = 5_000, OPNIEUW = 15_000, LANGST = 5 * 60_000, TYPT = 4_000, STILTE = 2_500;
const naar64 = (u) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const uit64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
const LEEG = new Uint8Array([0, 0]), even = (ms) => new Promise((r) => setTimeout(r, ms));

/** Yjs (MIT), pas als je voor het eerst iets opent. */
let laadt; const haalYjs = () => laadt ??= import("/yjs/yjs.mjs").catch((e) => { laadt = undefined; throw e; });

async function vraag(ding, wat, body, ms = 10_000) {
  const r = await fetch(`/api/samen/${ding.replace(":", "/")}/${wat}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms), keepalive: body.stuk?.length < 50_000 });
  const uit = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(uit.error || r.statusText), { status: r.status });
  return uit;
}

export function createSamen({}, { lijn }) {
  /**
   * `ding` = "notitie:12". `velden` = { titel: <input>, tekst: <textarea> }. `basis()` geeft de tekst die het scherm het laatst van de cloud kreeg.
   * `vooraf()` wacht op wat het scherm zelf nog aan het bewaren is; false = er staat nog iets te wachten op dit toestel, dus nu niet. Het scherm hoort:
   * bijTekst(veld, eigen) er veranderde iets door een ander of door ongedaan maken, bijMensen(lijst), bijBewaard({ velden, gewijzigd, mijn }),
   * bijSchrijven(mag), bijWeg(mijn) het bestaat niet meer of je mag er niet meer bij, en bijLos() bewaar het zelf. `mijn` = er was iets van jou bij.
   */
  function koppel({ ding, velden, basis, vooraf, bijTekst, bijMensen, bijBewaard, bijSchrijven, bijWeg, bijLos }) {
    const namen = Object.keys(velden), af = [];
    let Y, doc, um, stand = "los", dicht = false, kamer, reeks, ik = {}, mensen = [], schrijven = false;
    /** beeld = wat er in de velden staat, gelijk aan `doc`; zeker = de laatste tekst die veilig bewaard was. */
    let beeld = {}, zeker = {}, wachtrij = [], bezig = null, timer, eersteOp = 0, meteen = false, nr = 0, tot = 0, gewijzigd = 0, gemeld = 0, mijn = false, later = [], opent = null, foutSinds = 0, weer, mis = 0, beurt = 0;
    let schrijft = false, blijf = [], blijfTimer, stil, laatstePlek = null, plekTimer, tekent = false;

    const lees = (v) => velden[v].value, tekstNu = () => Object.fromEntries(namen.map((v) => [v, beeld[v]]));
    const anderen = () => mensen.filter((m) => m.id !== ik.id);
    const klaar = () => !wachtrij.length && !bezig && tot >= nr;

    // ───────── Van de server naar het scherm ─────────
    function neem(stuk) { if (schrijft) blijf.push(stuk); else Y.applyUpdate(doc, stuk, "ver"); }
    /** Alleen wat er verandert in het veld zetten: je cursor, je selectie en waar je was blijven zo staan. */
    function pas(v, delta, eigen) {
      const el = velden[v]; let i = 0, plek = null;
      for (const d of delta) {
        if (d.retain) i += d.retain;
        else if (typeof d.insert === "string") { el.setRangeText(d.insert, i, i, "preserve"); i += d.insert.length; plek = i; }
        else if (d.delete) { el.setRangeText("", i, i + d.delete, "preserve"); plek = i; }
      }
      beeld[v] = doc.getText(v).toString(); if (el.value !== beeld[v]) el.value = beeld[v]; toonPlekken();
      if (eigen && plek !== null && document.activeElement === el) el.setSelectionRange(plek, plek);
      bijTekst(v, eigen);
    }
    function nieuwDoc(eerste) {
      um?.destroy(); doc?.destroy(); doc = new Y.Doc(); if (eerste) Y.applyUpdate(doc, eerste, "ver");
      for (const v of namen) doc.getText(v).observe((e, t) => { if (t.origin !== "hier") pas(v, e.delta, t.origin !== "ver"); });
      doc.on("update", (u, van) => { if (van !== "ver") { mijn = true; wachtrij.push(u); plan(); } });
      um = new Y.UndoManager(namen.map((v) => doc.getText(v)), { trackedOrigins: new Set(["hier"]), captureTimeout: 600 });
    }
    /** Er staat nu iets anders in het veld. `getypt` = op één plek, waar de cursor staat. */
    function lokaal(v, getypt = true) {
      const nieuw = lees(v), oud = beeld[v]; if (stand === "los" || nieuw === oud) return false;
      const t = doc.getText(v), el = velden[v], stukken = getypt ? [eenStuk(oud, nieuw, document.activeElement === el ? el.selectionEnd : null)] : wijzigingen(oud, nieuw);
      doc.transact(() => { for (const s of stukken.reverse()) { if (s.tot > s.van) t.delete(s.van, s.tot - s.van); if (s.erin) t.insert(s.van, s.erin); } }, "hier");
      beeld[v] = nieuw; toonPlekken(); return true;
    }

    // ───────── Van het scherm naar de server ─────────
    function plan() {
      if (stand !== "open" || bezig) return;
      const alleen = anderen().length === 0, nu = Date.now(); eersteOp ||= nu;
      clearTimeout(timer); timer = setTimeout(() => { eersteOp = 0; void stuur(alleen); }, alleen ? Math.max(0, Math.min(ALLEEN, eersteOp + UITERLIJK - nu)) : SNEL);
    }
    /** Stuurt alles wat nog niet weg is. `nu` = en bewaar het meteen; dan is het antwoord true zodra het veilig staat. */
    function stuur(nu = false) {
      meteen ||= nu; clearTimeout(timer); eersteOp = 0;
      return bezig ??= (async () => {
        while (stand === "open" && (wachtrij.length || meteen)) {
          const stukken = wachtrij.splice(0), n = meteen; meteen = false;
          try {
            const r = await vraag(ding, "stukje", { kamer, stuk: naar64(stukken.length ? Y.mergeUpdates(stukken) : LEEG), ...(lijn.id() ? { lijn: lijn.id(), plek: laatstePlek = mijnPlek() } : {}), ...(n ? { nu: true } : {}) });
            foutSinds = 0; nr = Math.max(nr, r.nr);
            if (r.mist) { wachtrij = [Y.encodeStateAsUpdate(doc, uit64(r.mist))]; continue; }
            bewaard(r.bewaard, r.gewijzigd);
          } catch (e) {
            if (stand === "los") return false;
            wachtrij.unshift(...stukken); meteen ||= n;
            if (e.status === 403 || e.status === 404) { stop("weg"); return false; }
            if (e.status === 409) { stand = "opent"; if (await begin(true)) continue; return false; }
            foutSinds ||= Date.now(); if (Date.now() - foutSinds > OPGEVEN || navigator.onLine === false) { los(); return false; }
            await even(700);
          }
          if (wachtrij.length) { const samen = anderen().length && lijn.id(); await even(samen ? SNEL : ALLEEN); meteen ||= !samen; }
        }
        return stand === "open";
      })().finally(() => { bezig = null; bewaard(tot, gewijzigd); if (wachtrij.length) plan(); else meldPlek(); });
    }
    /** Alles tot en met dit stukje staat veilig. Is dat ook alles wat hier staat, dan kan het scherm "Opgeslagen" zeggen. */
    function bewaard(t, op) {
      tot = Math.max(tot, t ?? 0); gewijzigd = Math.max(gewijzigd, op ?? 0); if (stand !== "open" || !klaar()) return;
      zeker = tekstNu(); if (gewijzigd <= gemeld && !mijn) return;
      const m = mijn; gemeld = gewijzigd; mijn = false; bijBewaard({ velden: zeker, gewijzigd, mijn: m });
    }

    // ───────── Beginnen, terugkomen en loslaten ─────────
    /** `verder` = we waren al bezig: alleen ophalen wat we misten. */
    async function begin(verder = false) {
      const mijnBeurt = ++beurt, over = () => dicht || beurt !== mijnBeurt;
      try {
        if (!verder) { Y = await haalYjs(); if (await vooraf() === false) throw new Error("later"); if (over()) return false; }
        const r = await vraag(ding, "open", { ...(lijn.id() ? { lijn: lijn.id() } : {}), ...(verder ? { reeks, kent: naar64(Y.encodeStateVector(doc)) } : {}) });
        if (over()) { if (dicht) meldWeg(); return false; }
        const zelfde = verder && r.reeks === reeks; ({ kamer, reeks } = r); nr = r.nr; tot = r.bewaard; gewijzigd = Math.max(gewijzigd, r.gewijzigd); ik = r.ik;
        if (zelfde) {
          neem(uit64(r.stuk)); wachtrij = []; const mis = Y.encodeStateAsUpdate(doc, uit64(r.kent)); if (mis.length > 2) wachtrij.push(mis);
        } else {
          // Een schone tekst van de server. Wat hier anders is dan wat de server het laatst had, komt erbij.
          const was = verder ? zeker : basis(), hier = Object.fromEntries(namen.map((v) => [v, lees(v)])), nieuw = new Y.Doc(); Y.applyUpdate(nieuw, uit64(r.stuk));
          const samen = Object.fromEntries(namen.map((v) => [v, voegSamen(was[v], hier[v], nieuw.getText(v).toString())])); nieuw.destroy();
          if (r.schrijven && namen.some((v) => samen[v] === null)) { meldWeg(); stop(); opnieuw(); bijLos(); return false; }
          wachtrij = []; nieuwDoc(uit64(r.stuk)); beeld = Object.fromEntries(namen.map((v) => [v, doc.getText(v).toString()])); zeker = tekstNu();
          stand = "open";
          for (const v of namen) { const el = velden[v], wil = r.schrijven ? samen[v] : beeld[v]; if (el.value !== wil) { const s = eenStuk(el.value, wil); el.setRangeText(s.erin, s.van, s.tot, "preserve"); if (el.value !== wil) el.value = wil; } lokaal(v, false); bijTekst(v, false); }
          um.clear();
        }
        stand = "open"; foutSinds = mis = 0; clearTimeout(weer); schrijven = r.schrijven; bijSchrijven(schrijven); zetMensen(r.mensen);
        for (const o of later.splice(0)) kreeg(o);
        bewaard(tot, gewijzigd); if (wachtrij.length) plan();
        return true;
      } catch (e) {
        if (over()) return false;
        if (verder) { if (e.status === 404) stop("weg"); else los(); } else { stop(); opnieuw(); } return false;
      }
    }
    const meldWeg = () => { if (lijn.id()) void vraag(ding, "dicht", { lijn: lijn.id() }).catch(() => {}); };
    const opnieuw = () => { clearTimeout(weer); if (!dicht) weer = setTimeout(start, Math.min(LANGST, OPNIEUW * 2 ** mis++)); };
    function start() { if (dicht || stand !== "los" || !lijn.id()) return; stand = "opent"; opent = begin().finally(() => { opent = null; }); }
    /** Na een nieuwe lijn: opnieuw melden dat we er zijn, en ophalen wat we misten. */
    async function terug() { if (stand === "los") return start(); await opent; if (stand !== "open") return; await bezig?.catch?.(() => {}); if (stand !== "open") return; stand = "opent"; opent = begin(true).finally(() => { opent = null; }); }
    function stop(waarom) {
      const m = mijn; stand = "los"; beurt++; clearTimeout(timer); wachtrij = []; blijf = []; later = []; schrijft = mijn = meteen = false; foutSinds = 0; zetMensen([]);
      um?.destroy(); doc?.destroy(); um = doc = kamer = undefined; if (waarom === "weg") { api.dicht(); bijWeg(m); }
    }
    function los() { if (stand === "los") return; stop(); opnieuw(); bijLos(); }

    function kreeg(o) {
      if (o.bij !== ding || dicht || stand === "los") return;
      if (stand === "opent") return void later.push(o);
      if (o.kamer !== kamer) return;
      if (o.weg) return stop("weg");
      if (o.opnieuw) return void terug();
      if ("schrijven" in o) { schrijven = o.schrijven; bijSchrijven(schrijven); }
      if (o.stuk) { neem(uit64(o.stuk)); if (o.gewijzigd) gewijzigd = Math.max(gewijzigd, o.gewijzigd); }
      if (o.mensen) zetMensen(o.mensen);
      if (o.van) zetMensen(mensen.map((m) => (m.id === o.van.id ? { ...m, ...o.van } : m)));
      if (o.bewaard) bewaard(o.bewaard, o.gewijzigd);
    }

    // ───────── Wie is waar ─────────
    const plekUit = (v, i) => naar64(Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(doc.getText(v), i)));
    function mijnPlek() {
      const v = namen.find((n) => velden[n] === document.activeElement); if (!v || !anderen().length) return null;
      const el = velden[v], van = plekUit(v, el.selectionStart); return JSON.stringify([v, van, ...(el.selectionEnd !== el.selectionStart ? [plekUit(v, el.selectionEnd)] : [])]);
    }
    /** Waar iemand nu staat: { veld, van, tot }, ook als er intussen tekst voor bij kwam. */
    function plekVan(m) {
      try { const [veld, a, b] = JSON.parse(m.plek), index = (p) => Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(uit64(p)), doc)?.index, van = index(a); return van === undefined || !namen.includes(veld) ? null : { veld, van, tot: b ? index(b) ?? van : van }; } catch { return null; }
    }
    function zetMensen(lijst) {
      // Wanneer iemand typte zegt de klok van de server; die kan anders lopen dan deze. Dus: verandert het, dan was het net.
      const was = anderen().length; mensen = lijst.map((m) => { const eerst = mensen.find((x) => x.id === m.id); return { ...m, net: !eerst || eerst.typte === m.typte ? eerst?.net ?? 0 : Date.now() }; });
      if (!was && anderen().length && wachtrij.length) void stuur();
      toonMensen();
    }
    function toonMensen() {
      const nu = Date.now(), lijst = anderen().map((m) => ({ id: m.id, naam: m.naam, zelf: m.wie === ik.wie, typt: nu - m.net < TYPT, plek: m.plek ? plekVan(m) : null }));
      clearTimeout(stil); if (lijst.some((m) => m.typt)) stil = setTimeout(toonMensen, 1_000);
      bijMensen(lijst);
    }
    /** De tekst verschoof: de cursors van anderen ook. */
    function toonPlekken() { if (tekent || !anderen().some((m) => m.plek)) return; tekent = true; requestAnimationFrame(() => { tekent = false; if (stand !== "los") toonMensen(); }); }
    function meldPlek() {
      if (stand !== "open" || !lijn.id() || !anderen().length || wachtrij.length || bezig) return;
      clearTimeout(plekTimer); plekTimer = setTimeout(() => { if (stand !== "open" || !lijn.id()) return; const p = mijnPlek(); if (p === laatstePlek) return; laatstePlek = p; void vraag(ding, "plek", { lijn: lijn.id(), plek: p }).catch(() => {}); }, 250);
    }

    // ───────── Het toetsenbord ─────────
    const luister = (doel, naam, f) => { doel.addEventListener(naam, f); af.push(() => doel.removeEventListener(naam, f)); };
    const typKlaar = () => { schrijft = false; clearTimeout(blijfTimer); for (const s of blijf.splice(0)) if (stand !== "los") neem(s); };
    const typBezig = () => { schrijft = true; clearTimeout(blijfTimer); blijfTimer = setTimeout(typKlaar, STILTE); };
    for (const v of namen) {
      const el = velden[v];
      // Het toetsenbord van een telefoon houdt een woord vast tot het af is. Komt er dan iets van een ander tussen, dan raakt dat woord dubbel of weg.
      luister(el, "compositionstart", typBezig); luister(el, "compositionupdate", typBezig); luister(el, "compositionend", () => setTimeout(typKlaar)); luister(el, "blur", meldPlek);
      const draai = (e, weer) => { if (stand !== "open" || !schrijven) return; e.preventDefault(); if (weer) um.redo(); else um.undo(); };
      luister(el, "beforeinput", (e) => { if (e.inputType === "historyUndo") draai(e, false); else if (e.inputType === "historyRedo") draai(e, true); });
      luister(el, "keydown", (e) => { if (!(e.ctrlKey || e.metaKey) || e.altKey) return; const k = e.key.toLowerCase(); if (k === "z") draai(e, e.shiftKey); else if (k === "y") draai(e, true); });
    }
    luister(document, "selectionchange", meldPlek);
    af.push(lijn.bij("samen", kreeg), lijn.bijBegin(() => void terug()));
    // Zonder lijn horen we niet meer wie er is en wat er veilig staat: dan vragen we dat er bij het sturen bij.
    af.push(lijn.bijEinde(() => { if (stand !== "open") return; zetMensen([]); if (!klaar()) void stuur(true); }));

    const api = {
      /** Zolang dit waar is, komt wat je typt vanzelf in de cloud. */
      actief: () => stand !== "los" && !!doc,
      /** Wacht tot het openen klaar is, of niet lukt. */
      async rustig() { await opent; },
      /** Na elke wijziging in een veld. false = dit onderdeel doet nu niet mee. */
      lokaal: (v, getypt) => schrijven && lokaal(v, getypt),
      /** Alles wat je typte veilig in de cloud. false = dat lukte niet, bewaar het zelf. */
      async bewaar() { await opent; if (stand === "los") return false; if (klaar()) return true; const gelukt = await Promise.race([stuur(true), even(OPGEVEN)]); if (stand === "los") return false; if (gelukt) return klaar() || api.bewaar(); los(); return false; },
      klaar, mensen: () => anderen(),
      dicht() {
        if (dicht) return; dicht = true; for (const t of [weer, timer, stil, plekTimer, blijfTimer]) clearTimeout(t); for (const f of af) f();
        if (stand === "open" && wachtrij.length) void vraag(ding, "stukje", { kamer, stuk: naar64(Y.mergeUpdates(wachtrij)), nu: true }).catch(() => {});
        if (kamer) meldWeg(); if (stand !== "los") stop(); clearTimeout(stil);
      },
    };
    start(); return api;
  }
  return { koppel };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createSamen };
