import dgram from "node:dgram";

/** Een kleine DNS-server. `regels`: per naam de IPv4-adressen; een naam die er niet in staat bestaat niet. Te wijzigen terwijl hij draait. */
export async function dnsServer(regels: Record<string, string[]>, ttl = 60) {
  const s = dgram.createSocket("udp4");
  s.on("message", (q, van) => {
    let i = 12; const labels: string[] = [];
    while (q[i]) { labels.push(q.subarray(i + 1, i + 1 + q[i]).toString()); i += q[i] + 1; }
    const soort = q.readUInt16BE(i + 1), vraag = q.subarray(12, i + 5), bekend = regels[labels.join(".").toLowerCase()], ips = soort === 1 ? bekend ?? [] : [];
    const kop = Buffer.alloc(12); q.copy(kop, 0, 0, 2); kop.writeUInt16BE(bekend ? 0x8580 : 0x8583, 2); kop.writeUInt16BE(1, 4); kop.writeUInt16BE(ips.length, 6);
    const antwoorden = ips.map((ip) => { const b = Buffer.alloc(16); b.writeUInt16BE(0xc00c, 0); b.writeUInt16BE(1, 2); b.writeUInt16BE(1, 4); b.writeUInt32BE(ttl, 6); b.writeUInt16BE(4, 10); ip.split(".").forEach((x, n) => b.writeUInt8(Number(x), 12 + n)); return b; });
    s.send(Buffer.concat([kop, vraag, ...antwoorden]), van.port, van.address);
  });
  await new Promise<void>((klaar) => s.bind(0, "127.0.0.1", klaar));
  return { adres: `127.0.0.1:${s.address().port}`, dicht: () => s.close() };
}
