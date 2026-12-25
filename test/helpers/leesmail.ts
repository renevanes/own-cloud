/** Bestanden om shared/leesmail.js mee te proberen: een e-mail, een bericht uit Outlook en een zip. */
const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64").replace(/.{76}/g, "$&\r\n");
export function eml(plaatje: Buffer): Buffer {
  const web = `<html><head><style>p{color:red}</style></head><body><script>alert(1)</script><p>Beste Ren&eacute;,</p><p>Het kost <b>vijf</b> euro. Kijk <a href="https://voorbeeld.nl/a?b=1&amp;c=2">hier</a> of <a href="javascript:alert(2)">daar</a>.</p><ul><li>een</li><li>twee</li></ul><img src="cid:logo@x"><img src="https://volg.nl/pixel.gif"></body></html>`;
  return Buffer.from([
    "Received: ergens", "From: =?UTF-8?Q?Jan_Jansen?= <jan@voorbeeld.nl>", "To: rene@voorbeeld.nl", "Subject: =?UTF-8?B?" + Buffer.from("Één offerte voor ").toString("base64") + "?=", " =?UTF-8?Q?caf=C3=A9_=C5=81=C3=B3d=C5=BA?=", "Date: Thu, 24 Dec 2026 10:15:00 +0100", "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="buiten"', "",
    "--buiten", 'Content-Type: multipart/related; boundary="midden"', "", "--midden", 'Content-Type: multipart/alternative; boundary="binnen"', "", "--binnen", "Content-Type: text/plain; charset=utf-8", "", "alleen platte tekst", "--binnen", "Content-Type: text/html; charset=utf-8", "Content-Transfer-Encoding: base64", "", b64(web), "--binnen--",
    "--midden", "Content-Type: image/png", "Content-ID: <logo@x>", "Content-Transfer-Encoding: base64", "", b64(plaatje), "--midden--",
    "--buiten", "Content-Type: text/plain", "Content-Disposition: attachment; filename*0*=UTF-8''Prijs%20; filename*1*=%E2%82%AC.txt", "Content-Transfer-Encoding: quoted-printable", "", "Prijs=3A 1=\r\n2",
    "--buiten", "Content-Type: message/rfc822", "", "From: piet@voorbeeld.nl", "Subject: Eerder bericht", "", "Tot morgen", "--buiten--", "",
  ].join("\r\n"));
}

/** Een klein bestand zoals Outlook ze maakt: een map met stukjes, waarvan één map een bijlage is. */
export function msg(): Buffer {
  const u = (s: string) => Buffer.from(s, "utf16le"), vast = Buffer.alloc(48); vast.writeUInt32LE(0x00390040, 32); vast.writeBigUInt64LE(BigInt(Date.UTC(2026, 11, 24, 9, 15) + 11644473600000) * 10000n, 40);
  type Item = { naam: string; soort: number; data?: Buffer; kind: number; rechts: number; start: number };
  const items: Item[] = [{ naam: "Root Entry", soort: 5, kind: 1, rechts: -1, start: -2 }], rij = (lijst: [string, Buffer][]) => { const van = items.length; lijst.forEach(([naam, data], i) => items.push({ naam, soort: 2, data, kind: -1, rechts: i < lijst.length - 1 ? van + i + 1 : -1, start: -2 })); };
  rij([["__substg1.0_0037001F", u("Overleg dinsdag")], ["__substg1.0_0C1A001F", u("Jan Jansen")], ["__substg1.0_5D01001F", u("jan@voorbeeld.nl")], ["__substg1.0_0E04001F", u("René")], ["__substg1.0_1000001F", u("Dag,\r\n\r\nTot dan.")], ["__properties_version1.0", vast]]);
  const map = items.length; items[map - 1].rechts = map; items.push({ naam: "__attach_version1.0_#00000000", soort: 1, kind: map + 1, rechts: -1, start: -2 }); rij([["__substg1.0_3707001F", u("agenda.txt")], ["__substg1.0_37010102", Buffer.from("punt 1")]]);
  const fat: number[] = [-3], sectoren: Buffer[] = [], zet = (b: Buffer) => { const van = fat.length, n = Math.ceil(b.length / 512); for (let i = 0; i < n; i++) { sectoren.push(Buffer.concat([b.subarray(i * 512, (i + 1) * 512), Buffer.alloc(512)]).subarray(0, 512)); fat.push(i < n - 1 ? van + i + 1 : -2); } return van; };
  for (const it of items) if (it.data) it.start = zet(it.data);
  const lijst = zet(Buffer.concat(items.map((it) => { const r = Buffer.alloc(128); u(it.naam).copy(r); r.writeUInt16LE(it.naam.length * 2 + 2, 0x40); r[0x42] = it.soort; r.writeInt32LE(-1, 0x44); r.writeInt32LE(it.rechts, 0x48); r.writeInt32LE(it.kind, 0x4c); r.writeInt32LE(it.start, 0x74); r.writeUInt32LE(it.data?.length ?? 0, 0x78); return r; })));
  const kop = Buffer.alloc(512); Buffer.from("d0cf11e0a1b11ae1", "hex").copy(kop); kop.writeUInt16LE(9, 0x1e); kop.writeUInt16LE(6, 0x20); kop.writeUInt32LE(1, 0x2c); kop.writeInt32LE(lijst, 0x30); kop.writeUInt32LE(0, 0x38); kop.writeInt32LE(-2, 0x3c); kop.writeInt32LE(-2, 0x44); kop.fill(0xff, 0x4c); kop.writeInt32LE(0, 0x4c);
  const tabel = Buffer.alloc(512, 0xff); fat.forEach((n, i) => tabel.writeInt32LE(n, i * 4)); return Buffer.concat([kop, tabel, ...sectoren]);
}

export async function zip(delen: Record<string, string | Buffer>): Promise<Buffer> {
  (globalThis as any).Document ??= class {}; const { Zip } = await import(new URL("../../web/shared/zip.js", import.meta.url).href), z = new Zip(); for (const [n, d] of Object.entries(delen)) await z.zet(n, Buffer.isBuffer(d) ? new Uint8Array(d) : new TextEncoder().encode(d)); return Buffer.from(await z.blob("application/zip").arrayBuffer());
}
