import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
const laad = (p: string) => import(pathToFileURL(`${process.cwd()}/web/kluis/wachtwoord/${p}`).href);
const T = await laad("totp.js"), S = await laad("sterkte.js"), L = await laad("login.js");
const { voegSamen } = await import(pathToFileURL(`${process.cwd()}/web/kluis/samenvoegen.js`).href);
const b32 = (s: string) => T.naarBase32(new TextEncoder().encode(s)), GEHEIM = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

test("inlogcodes kloppen met de voorbeelden uit RFC 6238, voor alle drie de soorten", async () => {
  const cijfers = "1234567890", sleutel = (alg: string, n: number) => `otpauth://totp/x?secret=${b32(cijfers.repeat(7).slice(0, n))}&digits=8&algorithm=${alg}`;
  for (const [t, a, b, c] of [[59, "94287082", "46119246", "90693936"], [1111111109, "07081804", "68084774", "25091201"], [1234567890, "89005924", "91819424", "93441116"], [20000000000, "65353130", "77737706", "47863826"]] as const)
    for (const [alg, n, code] of [["SHA1", 20, a], ["SHA256", 32, b], ["SHA512", 64, c]] as const) assert.equal((await T.codeVan(sleutel(alg, n), t * 1000)).code, code, `${alg} op ${t}`);
  const c = await T.codeVan(GEHEIM, 59_000); assert.deepEqual([c.code, c.over, c.periode], ["287082", 1, 30]); assert.equal((await T.codeVan(GEHEIM, 29_000, 1)).code, "287082"); assert.equal(T.leesbaar("287082"), "287 082"); assert.equal(T.leesbaar("1234567"), "123 4567");
});
test("een sleutel zoals websites hem tonen, en onzin", () => {
  assert.equal(T.bewaarvorm(T.leesSleutel("gezd gnbv-gy3t qojq")), "otpauth://totp/?secret=GEZDGNBVGY3TQOJQ&digits=6&period=30&algorithm=SHA1");
  for (const fout of ["", "abc", "hallo wereld 189", "otpauth://hotp/x?secret=GEZDGNBVGY3TQOJQ&counter=1", "otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ&digits=12", "otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ&period=1", "https://voorbeeld.test"]) assert.equal(T.leesSleutel(fout), null, fout);
  assert.ok(T.zelfdeSleutel("gezdgnbvgy3tqojq", "otpauth://totp/A:b?secret=GEZDGNBVGY3TQOJQ&issuer=A")); assert.ok(!T.zelfdeSleutel("gezdgnbvgy3tqojq", "otpauth://totp/A:b?secret=GEZDGNBVGY3TQOJQ&digits=8"));
});
test("een QR-code van een website, en weer terug", () => {
  const q = T.leesQr(`otpauth://totp/Mijn%20Bank:sanne%2Bbank%40voorbeeld.test?secret=${GEHEIM}&issuer=Mijn%20Bank`); assert.deepEqual([q.accounts[0].naam, q.accounts[0].gebruiker, q.kanNiet], ["Mijn Bank", "sanne+bank@voorbeeld.test", 0]);
  const uit = T.metNaam("Mijn Bank", "sanne+bank@voorbeeld.test", q.accounts[0].totp), weer = T.leesQr(uit).accounts[0]; assert.deepEqual(weer, q.accounts[0]);
  assert.deepEqual(T.leesQr(`otpauth://totp/sanne?secret=${GEHEIM}`).accounts[0].naam, "sanne"); assert.equal(T.leesQr("otpauth://hotp/x?secret=GEZDGNBVGY3TQOJQ").kanNiet, 1); assert.equal(T.leesQr("https://voorbeeld.test"), null);
});
/** Zoals Google Authenticator het opschrijft (protobuf in base64). */
function google(accounts: { geheim: string; label: string; uitgever?: string; soort?: number; cijfers?: number }[], deel = 0, delen = 1) {
  const g = (veld: number, n: number) => [veld << 3, n], b = (veld: number, d: number[]) => [(veld << 3) | 2, d.length, ...d], t = (s: string) => [...new TextEncoder().encode(s)];
  const data = [...accounts.flatMap((a) => b(1, [...b(1, t(a.geheim)), ...b(2, t(a.label)), ...b(3, t(a.uitgever ?? "")), ...g(4, 1), ...g(5, a.cijfers ?? 1), ...g(6, a.soort ?? 2)])), ...g(2, 1), ...g(3, delen), ...g(4, deel), ...g(5, 77)];
  return `otpauth-migration://offline?data=${encodeURIComponent(Buffer.from(data).toString("base64"))}`;
}
test("de export van Google Authenticator, ook over meer QR-codes", () => {
  const een = T.leesQr(google([{ geheim: "12345678901234567890", label: "Mijn Bank:sanne", uitgever: "Mijn Bank" }, { geheim: "12345678901234567890", label: "teller", soort: 1 }, { geheim: "abcdefghij", label: "sanne@voorbeeld.test", cijfers: 2 }], 0, 2));
  assert.deepEqual([een.accounts.length, een.kanNiet, een.delen, een.deel], [2, 1, 2, 0]); assert.deepEqual([een.accounts[0].naam, een.accounts[0].gebruiker, een.accounts[0].totp.includes(GEHEIM)], ["Mijn Bank", "sanne", true]); assert.ok(een.accounts[1].totp.includes("digits=8"));
  const r = T.reeks(); assert.ok(r.erbij(een)); assert.ok(!r.erbij(een)); assert.ok(!r.klaar); r.erbij(T.leesQr(google([{ geheim: "klmnopqrst", label: "x" }], 1, 2))); assert.ok(r.klaar); assert.deepEqual([r.accounts.length, r.kanNiet, r.binnen, r.totaal], [3, 1, 2, 2]);
  assert.equal(T.leesQr("otpauth-migration://offline?data=AAAA"), null); assert.equal(T.leesQr("otpauth-migration://offline?data=%%%"), null);
});

test("sterkte: bekende woorden, reeksen en herhaling zijn zwak; een gemaakt wachtwoord is sterk", () => {
  for (const w of ["welkom01", "W@chtwoord1!", "qwertyuiop123", "aaaaaaaaaaaaaa", "123456789012", "Zomer2026!"]) assert.ok(S.score(w) <= 1, `${w}: ${S.score(w)}`);
  assert.ok(S.score("paarse-olifant-fietst-42") >= 3); assert.equal(S.score(""), 0);
  for (let n = 0; n < 200; n++) { const w = S.maak(); assert.equal(w.length, 20); assert.ok(S.score(w) >= 4, w); assert.ok(/[a-z]/.test(w) && /[A-Z]/.test(w) && /[2-9]/.test(w) && /[^a-zA-Z0-9]/.test(w)); assert.ok(!/[lIoO01]/.test(w), w); }
  const kaal = S.maak({ lengte: 8, cijfers: false, tekens: "geen", lijkend: true }); assert.match(kaal, /^[a-zA-Z]{8}$/); assert.equal(S.maak({ lengte: 500 }).length, 64); assert.equal(S.maak({ lengte: 1 }).length, 8);
});
test("nakijken: zwak, dubbel en oud; hetzelfde account uit twee bronnen is niet dubbel", () => {
  const nu = Date.now(), i = (naam: string, wachtwoord: string, meer = {}) => ({ naam, gebruiker: "sanne", wachtwoord, ...meer }), sterk = "xK9#mPq2vL8@wR4t";
  const uit = S.nakijken([i("A", "welkom01"), i("B", sterk), i("b ", sterk), i("C", `${sterk}!`), i("D", `${sterk}!`), i("E", `${sterk}?`, { wwSinds: nu - 400 * 864e5 }), i("F", "")], { nu }), namen = (l: any[]) => l.map((x) => x.naam);
  assert.deepEqual([namen(uit.zwak), namen(uit.dubbel), namen(uit.oud)], [["A"], ["C", "D"], ["E"]]); assert.equal(S.nakijken([i("E", sterk, { wwSinds: 1 })], { oudDagen: 0 }).oud.length, 0);
});

test("wijzigen bewaart hoe het was; het aantal versies en de grootte blijven binnen de perken", () => {
  let i = L.wijzig(null, L.schoon({ naam: " Mijn  Bank ", gebruiker: "sanne", wachtwoord: "een", sites: ["bank.test", "bank.test", " "] }), { nu: 1000 }); assert.deepEqual([i.naam, i.sites, i.wwSinds, i.gemaakt, i.versies], ["Mijn Bank", ["bank.test"], 1000, 1000, undefined]);
  i = L.wijzig({ ...i, id: "x", versie: 1, delen: 0, weg: null, gewijzigd: 1000 }, { wachtwoord: "twee" }, { nu: 2000 }); assert.deepEqual([i.wachtwoord, i.wwSinds, i.versies.length, i.versies[0].wachtwoord, i.versies[0].tot, i.id, i.versie], ["twee", 2000, 1, "een", 2000, undefined, undefined]);
  assert.equal(L.wijzig(i, { favoriet: true, map: "Werk" }).versies.length, 1, "map en favoriet geven geen versie"); assert.equal(L.wijzig(i, { notitie: "x" }).wwSinds, 2000);
  for (let n = 0; n < 30; n++) i = L.wijzig(i, { wachtwoord: `nr ${n}` }, { max: 5 }); assert.equal(i.versies.length, 5); assert.equal(i.versies[0].wachtwoord, "nr 28"); assert.equal(L.wijzig(i, { wachtwoord: "z" }, { max: 0 }).versies, undefined);
  for (let n = 0; n < 12; n++) i = L.wijzig(i, { notitie: String(n).repeat(9000) }, { max: 50 }); assert.ok(JSON.stringify(i).length < 100_000);
  assert.throws(() => L.schoon({}), /naam/); assert.equal(L.schoon({ sites: ["https://www.voorbeeld.test/in"] }).naam, "voorbeeld.test"); assert.ok(L.isNotitie({ naam: "x", notitie: "y" }) && !L.isNotitie({ naam: "x", gebruiker: "z", notitie: "y" }));
});
test("mappen, websites, zoeken en herstelcodes", () => {
  assert.equal(L.mapPad(" Werk / Servers//  "), "Werk/Servers"); assert.deepEqual(L.mappenVan([{ map: "Werk/Servers" }, { map: "Werk" }, {}]), [["Werk", 2], ["Werk/Servers", 1]]); assert.ok(L.inMap({ map: "Werk/Servers" }, "Werk") && !L.inMap({ map: "Werkplaats" }, "Werk"));
  assert.equal(L.siteAdres("voorbeeld.nl/in"), "https://voorbeeld.nl/in"); assert.equal(L.siteAdres("voorbeeld.nl:8443"), "https://voorbeeld.nl:8443/"); for (const x of ["androidapp://nl.bank", "javascript:alert(1)", "zomaar iets", "data:text/html,x"]) assert.equal(L.siteAdres(x), null, x);
  const i = { naam: "Café Één", gebruiker: "sanne", wachtwoord: "geheim", sites: ["https://www.cafe.test"], notitie: "", map: "Uit" }; assert.ok(L.past(i, "cafe een") && L.past(i, "SANNE uit") && !L.past(i, "geheim"));
  const c = { codes: L.codeRegels(" aaa \n\n✓ bbb\nccc") }; assert.deepEqual(L.codesVan(c).map((x: any) => x.op), [false, true, false]); assert.equal(L.streepCode(c, 0), "✓ aaa\n✓ bbb\nccc"); assert.equal(L.streepCode(c, 1), "aaa\nbbb\nccc");
});
test("een inlogcode komt bij de login waar hij hoort, en nooit twee keer", () => {
  const totp = `otpauth://totp/?secret=${GEHEIM}&digits=6&period=30&algorithm=SHA1`, ander = T.bewaarvorm(T.leesSleutel("mfrg gzdf mztw q2lk")), logins = [{ id: "1", naam: "Mijn bank", gebruiker: "Sanne", wachtwoord: "x", sites: ["https://www.bank.co.uk"] }, { id: "2", naam: "Winkel", gebruiker: "tim", wachtwoord: "x", totp: ander }];
  const v = L.voorstel(logins, [{ naam: "Bank", gebruiker: "sanne", totp }, { naam: "Bank", gebruiker: "sanne", totp }, { naam: "Winkel", gebruiker: "tim", totp: ander }, { naam: "Bank", gebruiker: "iemand anders", totp: T.bewaarvorm(T.leesSleutel("mfrg gzdf mztw q2ll")) }]);
  assert.deepEqual(v.map((x: any) => [x.bij?.id ?? null, x.alEr]), [["1", false], [null, true], ["2", true], [null, false]]);
});
test("op twee toestellen tegelijk een ander wachtwoord: dat van het andere toestel blijft bij de eerdere versies staan", () => {
  const oud = { soort: "login", naam: "Bank", wachtwoord: "a", notitie: "", versies: [{ wachtwoord: "0", tot: 1 }] }, mijn = { ...oud, wachtwoord: "b", versies: [{ wachtwoord: "a", tot: 5 }, ...oud.versies] }, ander = { ...oud, wachtwoord: "c", notitie: "erbij", versies: [{ wachtwoord: "a", tot: 4 }, ...oud.versies] };
  const uit = voegSamen(oud, mijn, ander); assert.equal(uit.wachtwoord, "b"); assert.equal(uit.notitie, "erbij"); assert.deepEqual(uit.versies.map((v: any) => v.wachtwoord), ["c", "a", "a", "0"]);
  assert.deepEqual(voegSamen(oud, { ...oud, naam: "Bank 2" }, ander).versies, ander.versies);
});
