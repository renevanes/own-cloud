/** Een naam met een @ of haakjes erin: de ontvanger blijft in het bericht staan, en het versturen gaat door. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { simpleParser, type AddressObject } from "mailparser";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "naam-en-adres-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "naam.test", MAIL_FROM: "rene@naam.test", SESSION_SECRET: "geheim-voor-de-test" });
const { compose, naamEnAdres } = await import("../src/mail/send.js");
const { db } = await import("../src/db.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const wie = (a?: AddressObject | AddressObject[]) => [a ?? []].flat().flatMap((x) => x.value).map((x) => [x.name, x.address]);
const stuur = async (to: string[], from = "rene@naam.test", meer: object = {}) => simpleParser(await compose({ to, subject: "hoi", text: "hoi", ...meer }, from));

test("elke ontvanger blijft staan, met de naam zoals die was", async () => {
  const bericht = await stuur(["'piet@elders.test' <piet@elders.test>", "Jan @ werk <jan@elders.test>", "Es, Rene (thuis) <es@elders.test>", '"Zoë \\"Zo\\" B." <zoe@elders.test>', "kaal@elders.test"]);
  assert.deepEqual(wie(bericht.to), [["'piet@elders.test'", "piet@elders.test"], ["Jan @ werk", "jan@elders.test"], ["Es, Rene (thuis)", "es@elders.test"], ['Zoë "Zo" B.', "zoe@elders.test"], ["", "kaal@elders.test"]]);
});

test("ook de afzender en een kopie mogen zo'n naam hebben", async () => {
  const bericht = await stuur(["a@elders.test"], '"rene@werk namens Bedrijf" <info@naam.test>', { sender: "rene@naam.test", cc: ["'b@elders.test' <b@elders.test>"] });
  assert.deepEqual(wie(bericht.from), [["rene@werk namens Bedrijf", "info@naam.test"]]);
  assert.deepEqual(wie(bericht.cc), [["'b@elders.test'", "b@elders.test"]]);
  assert.match(String(bericht.headerLines.find((r) => r.key === "sender")?.line), /rene@naam\.test/);
});

test("naam en adres uit elkaar", () => {
  assert.deepEqual(naamEnAdres(" a@b.test "), { name: "", address: "a@b.test" });
  assert.deepEqual(naamEnAdres("<a@b.test>"), { name: "", address: "a@b.test" });
  assert.deepEqual(naamEnAdres('"Rene" <a@b.test>'), { name: "Rene", address: "a@b.test" });
});
