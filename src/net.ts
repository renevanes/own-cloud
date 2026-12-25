import net from "node:net";

/** Sleutel voor een limiet per bezoeker. Bij IPv6 krijgt één aansluiting een heel /64-blok; dat telt als één bezoeker. */
export function visitorKey(ip: string): string {
  const v4 = ip.replace(/^::ffff:(?=\d+\.)/i, "");
  if (!net.isIPv6(v4)) return v4;
  const [head, tail] = v4.toLowerCase().split("%")[0].split("::");
  const a = head ? head.split(":") : [], b = tail ? tail.split(":") : [];
  const full = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return full.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(":") + "::/64";
}

const dicht = new net.BlockList();
for (const [van, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) dicht.addSubnet(van, bits);
for (const [van, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8]] as const) dicht.addSubnet(van, bits, "ipv6");
/** De acht groepen van een IPv6-adres, ook als het eind als IPv4 geschreven is. */
function groepen(ip: string): number[] {
  const [head, tail] = ip.split("%")[0].replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a, b, c, d) => `${(a * 256 + +b).toString(16)}:${(c * 256 + +d).toString(16)}`).split("::");
  const a = head ? head.split(":") : [], b = tail ? tail.split(":") : [];
  return (tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b]).map((x) => parseInt(x, 16));
}

/**
 * Adressen die nooit van buitenaf horen te komen of waar de cloud nooit heen mag sturen (eigen netwerk, loopback). Een IPv4-adres kan ook
 * in een IPv6-adres verpakt zitten (::ffff:7f00:1 is 127.0.0.1); dan telt wat erin zit.
 */
export function privateIp(ip: string): boolean {
  if (net.isIPv4(ip)) return dicht.check(ip);
  if (!net.isIPv6(ip)) return false;
  if (dicht.check(ip.split("%")[0], "ipv6")) return true;
  const g = groepen(ip), v4 = (a: number, b: number) => dicht.check(`${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`);
  if (g.slice(0, 5).every((x) => !x) && (g[5] === 0xffff || g[5] === 0)) return v4(g[6], g[7]); // ::ffff:a.b.c.d en ::a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b) return g[2] !== 0 || v4(g[6], g[7]); // NAT64
  return g[0] === 0x2002 && v4(g[1], g[2]); // 6to4
}
