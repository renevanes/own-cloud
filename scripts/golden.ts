/**
 * Maakt vaste testgegevens ("golden fixtures") voor de Java-kern van de Android-app: wat de telefoon zelf doet (JSON, sleutels, de kluis openen,
 * vertalen), moet precies hetzelfde geven als Node en de server.
 * Gebruik: npx tsx scripts/golden.ts [uitvoerbestand]   (standaard android/core/build/golden.json)
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { herstelblad } from "../src/console/herstelblad.js";
import { DEFAULT_POLICY } from "../src/cluster/config.js";
import { datums, vertaalBericht, vertaalPagina } from "../src/taal/berichten.js";
import { boek, streek } from "../src/taal/index.js";
import { appWoorden } from "../src/taal/java.js";

const root = path.resolve(import.meta.dirname, "..");
const outFile = path.resolve(process.argv[2] ?? path.join(root, "android/core/build/golden.json"));
const b64 = (b: Uint8Array | string) => Buffer.from(b).toString("base64");

const masterKey = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const sampleConfig = {
  cluster: "vanes", nodeId: "beheer", kind: "data", masterKey, clusterPort: 7946, advertise: { clusterUrl: "" }, seeds: [], domain: "vanes.nl",
  stores: [{ name: "scaleway-nl-ams", type: "s3", purpose: "replica", country: "NL", endpoint: "https://s3.nl-ams.scw.cloud", region: "nl-ams", bucket: "vanes-data-abc123", accessKey: "SCW123", secretKey: "ge/heim+=" }],
  providers: { hetzner: { token: "tok\"en" } }, policy: { ...DEFAULT_POLICY }, appEnv: { MAIL_FROM: "rene@vanes.nl" },
  console: { step: "klaar", done: true, keyConfirmed: true, alertEmail: "rene@example.org", price: 4.51, ratio: 0.5 },
};

// ───────── JSON ─────────
const jsonInputs = [
  `{"a":1,"b":[1,2,{"c":"x"}],"d":null,"e":true,"f":false}`,
  ` { "a" : [ 1 , 2 ] ,\n\t"b":{} , "c" : [ ] } `,
  `"\\u0000\\u0001\\u001f\\u007f\\u0080\\u2028\\u2029\\ufeff"`,
  `"\\ud800"`, `"\\udc00abc"`, `"a\\ud83d\\ude00b"`, `"\\ude00\\ud83d"`, `"😀é/\\/\\\\"`,
  `"\\b\\f\\n\\r\\t\\"\\\\"`,
  `[0,-0,1.5,1e21,1e-7,123456789012345678901234,0.1,100,1E2,2.5e-3,-1.2345678901234567e+300,5e-324,1.7976931348623157e308,9007199254740993,0.000001,1e-6,123e-20,1.0,-0.0,1e400,4.51,0.5,0.30000000000000004,1e20,1.5e21,-12.75,9007199254740992,-9007199254740993,123456.789e3]`,
  `{"b":1,"2":2,"1":3,"a":{"10":1,"9":2,"x":3,"01":4,"4294967294":5,"4294967295":6,"-1":7}}`,
  `{"a":1,"b":2,"a":3}`,
  `{"__proto__":{"x":1},"constructor":2}`,
  `[[[[[[[[[["diep"]]]]]]]]]]`,
  `{"emoji":"🐌","nl":"Wachtwoordzin klopt niet — één","ctrl":"\\u0007\\u001b","tab":"a\\tb"}`,
  `""`, `0`, `-1`, `null`, `true`, `"x"`, `[]`, `{}`,
];
const json = jsonInputs.map((input) => ({ input, expected: JSON.stringify(JSON.parse(input)), pretty: JSON.stringify(JSON.parse(input), null, 2) }));

// ───────── Rekenen voor de gedeelde console-code (Rekenbrug.java ↔ src/console/telefoon/crypto.ts) ─────────
const teksten = ["", "hallo", "ü-€-😀 \u0000 einde", "x".repeat(5000)], key = Buffer.from(masterKey, "hex"), nonce = Buffer.from("0102030405060708090a0b0c", "hex");
const gcm = (aad: string, data: string) => { const c = crypto.createCipheriv("aes-256-gcm", key, nonce); c.setAAD(Buffer.from(aad)); return Buffer.concat([c.update(data, "utf8"), c.final(), c.getAuthTag()]); };
const pem = crypto.generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } }).privateKey;
const reken: { wat: string; args: Record<string, unknown>; uit: string }[] = [
  ...teksten.flatMap((t) => [
    ...["sha256", "sha1", "md5"].map((soort) => ({ wat: "hash", args: { soort, data: b64(t) }, uit: b64(crypto.createHash(soort).update(t).digest()) })),
    { wat: "hmac", args: { key: b64("sleutel"), data: b64(t) }, uit: b64(crypto.createHmac("sha256", "sleutel").update(t).digest()) },
    { wat: "gunzip", args: { data: b64(zlib.gzipSync(t)) }, uit: b64(t) },
    { wat: "rsa", args: { pem, data: b64(t) }, uit: b64(crypto.sign("RSA-SHA256", Buffer.from(t), pem)) },
    ...["", "manifest", "ü"].flatMap((aad) => {
      const args = { key: b64(key), nonce: b64(nonce), aad: b64(aad) }, dicht = b64(gcm(aad, t));
      return [{ wat: "seal", args: { ...args, data: b64(t) }, uit: dicht }, { wat: "open", args: { ...args, data: dicht }, uit: b64(t) }];
    }),
  ]),
  ...["cluster", "", "ü-€-😀/x"].flatMap((doel) => [16, 32, 64].map((len) => ({
    wat: "hkdf", args: { key: b64(key), zout: b64("eigen-cloud"), doel: b64(doel), len }, uit: b64(Buffer.from(crypto.hkdfSync("sha256", key, "eigen-cloud", doel, len))),
  }))),
  ...["geheim-wachtwoord", "één 😀 ü", "x"].map((w) => ({
    wat: "scrypt", args: { w: b64(w), zout: b64(nonce), n: 16384, r: 8, p: 1, len: 64 }, uit: b64(crypto.scryptSync(w, nonce, 64, { N: 16384, r: 8, p: 1 })),
  })),
];

// ───────── De kluis: zo staat hij op telefoons van nu, en zo moet elke volgende versie hem kunnen openen ─────────
const passphrase = "Wachtwoordzin met één ü en ﬁ 😀", salt = Buffer.from("AAECAwQFBgcICQoLDA0ODw==", "base64"), inhoud = JSON.stringify(sampleConfig);
const slot = crypto.createCipheriv("aes-256-gcm", crypto.pbkdf2Sync(passphrase.normalize("NFKC"), salt, 310_000, 32, "sha256"), nonce);
slot.setAAD(Buffer.from("vault"));
const kluis = {
  passphrase, inhoud: sampleConfig,
  bestand: { v: 1, kdf: "pbkdf2", iter: 310_000, salt: b64(salt), data: b64(Buffer.concat([Buffer.from([1]), nonce, slot.update(inhoud, "utf8"), slot.final(), slot.getAuthTag()])) },
};

// ───────── De vertaler: met dezelfde woorden geeft Java dezelfde zin als de server. Elke tekst, met steeds andere ingevulde waarden. ─────────
const woorden: Record<string, string> = {}, invul = ["3", "1.234,56", "cloud.voorbeeld.nl", "23 december 2026", "Geen verbinding.", "zaterdag 5 maart om 09:30", "21 minuten"];
for (const [bestand, m] of boek("en").perBestand) if (/^(src|motor)\//.test(bestand)) for (const [k, v] of m) woorden[k] ??= v;
const zinnen = [...Object.keys(woorden).map((k, i) => k.replace(/\{(\d+)\}/g, (_h, n) => invul[(i + Number(n)) % invul.length])), "Tante Truus belt", "taken", "  Niet gevonden. ", "Niet gevonden\nNiet gevonden", ""];
const bladen = [sampleConfig, { ...sampleConfig, domain: undefined, cluster: "eigen<&>\"", stores: [] }].map((c) => herstelblad(c as never));
const vertaler = {
  boek: { streek: streek("en"), datum: Object.fromEntries(datums("en")), tekst: woorden }, app: appWoorden("en", root),
  zinnen: zinnen.flatMap((s, i) => (i % 4 ? [true] : [true, false]).map((los) => ({ in: s, los, out: vertaalBericht("en", s, { los }) }))),
  pagina: bladen.map((html) => ({ in: html, out: vertaalPagina("en", html) })),
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify({ sampleConfig, json, reken, kluis, vertaler }, null, 1));
console.log(`Golden fixtures: ${path.relative(process.cwd(), outFile)} (${(fs.statSync(outFile).size / 1024).toFixed(0)} kB)`);
