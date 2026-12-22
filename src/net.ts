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

/** Adressen die nooit van buitenaf horen te komen of waar de cloud nooit heen mag sturen (eigen netwerk, loopback). */
export function privateIp(ip: string): boolean {
  const v4 = ip.replace(/^::ffff:/i, "");
  if (net.isIPv4(v4)) {
    const [a, b] = v4.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || a >= 224;
  }
  const low = ip.toLowerCase();
  return low === "::" || low === "::1" || low.startsWith("fc") || low.startsWith("fd") || low.startsWith("fe80") || low.startsWith("ff");
}
