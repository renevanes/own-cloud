/** Wat de Wachtwoordkluis en Authenticator van anderen gebruiken (web/kluis/hulp): de goede versie, en het doet wat we ervan verwachten. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const hulp = (naam: string): Promise<any> => import(new URL(`../web/kluis/hulp/${naam}.mjs`, import.meta.url).href);

test("de kluis gebruikt dezelfde versies als package.json", () => {
  const versie = (n: string) => JSON.parse(fs.readFileSync(`node_modules/${n}/package.json`, "utf8")).version, licenties = fs.readFileSync("web/kluis/hulp/LICENTIES.txt", "utf8");
  for (const [n, bestand] of [["jsqr", "qrlezer"], ["qrcode", "qrtekenaar"], ["hash-wasm", "argon"]]) {
    assert.ok(fs.readFileSync(`web/kluis/hulp/${bestand}.mjs`, "utf8").startsWith(`/* ${n} ${versie(n!)} (`), "draai: node scripts/kluishulp.mjs"); assert.ok(licenties.includes(`${n} ${versie(n!)}\n`));
  }
});
test("een QR-code die we tekenen lezen we ook weer, ook wit op zwart", async () => {
  const { create } = await hulp("qrtekenaar"), { default: jsQR } = await hulp("qrlezer"), tekst = "otpauth://totp/Winkel:sanne?secret=JBSWY3DPEHPK3PXP&issuer=Winkel", { size, data } = create(tekst, { errorCorrectionLevel: "M" }).modules;
  for (const om of [false, true]) {
    const s = 4, w = (size + 8) * s, beeld = new Uint8ClampedArray(w * w * 4);
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { const cx = Math.floor(x / s) - 4, cy = Math.floor(y / s) - 4, zwart = cx >= 0 && cy >= 0 && cx < size && cy < size && !!data[cy * size + cx]; beeld.set([...Array(3).fill(zwart !== om ? 0 : 255), 255], (y * w + x) * 4); }
    assert.equal(jsQR(beeld, w, w, { inversionAttempts: "attemptBoth" })?.data, tekst);
  }
});
test("Argon2 geeft dezelfde uitkomst als het programma van de makers", async () => {
  const { argon2id } = await hulp("argon"), uit = await argon2id({ password: "password", salt: "somesalt", parallelism: 1, iterations: 2, memorySize: 256, hashLength: 32, outputType: "hex" });
  assert.equal(uit, "9dfeb910e80bad0311fee20f9c0e2b12c17987b4cac90c2ef54d5b3021c68bfe");
});
