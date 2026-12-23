import { privateIp, visitorKey } from "../net.js";

/**
 * Firewall in je cloud zelf, per bezoeker. Zonder maximum per bezoeker kan één computer alle plekken van de mailserver bezet
 * houden en komt niemand anders er meer in. Mailprogramma's gebruiken er 5 tot 15 tegelijk, een heel gezin achter één adres past.
 */
export function perBezoeker(max: number) {
  const open = new Map<string, number>();
  const bij = new WeakMap<object, string>();
  return {
    /** Mag deze verbinding erbij? Zo ja, dan telt hij mee tot `dicht` met hetzelfde object. */
    erbij(wie: object, ip: string): boolean {
      const key = visitorKey(ip), n = open.get(key) ?? 0;
      if (n >= max && !privateIp(ip)) return false;
      open.set(key, n + 1); bij.set(wie, key);
      return true;
    },
    dicht(wie: object) {
      const key = bij.get(wie);
      if (key === undefined) return;
      bij.delete(wie);
      const over = (open.get(key) ?? 1) - 1;
      if (over > 0) open.set(key, over); else open.delete(key);
    },
  };
}
