/**
 * Een teruggehaalde cloud mag met niemand praten. In de back-up staan ook je koppelingen: postvakken elders, agenda's bij Google, seintjes naar
 * andere programma's. Alle rondes van de cloud beginnen vanzelf zodra hij start, en een kopie die iets verstuurt of bijwerkt zou je echte gegevens
 * raken. Een lijst met wat er uit moet, loopt altijd achter bij wat er bij komt; daarom gaat hier alles naar buiten dicht.
 *
 * Elke verbinding (http, https, mail, een kale socket) loopt in Node via Socket.connect. Dit toestel zelf mag wel. `behalve`: adressen die open
 * blijven, voor het terugsturen van de uitkomst. Wie van buiten naar deze cloud komt kijken, merkt er niets van.
 */
import net from "node:net";

const ZELF = /^(localhost|127(\.\d{1,3}){3}|::1|\[::1\])$/i;
const echt = net.Socket.prototype.connect;

export function sluitNetwerk(behalve: string[] = []) {
  const mag = new Set(behalve.map((h) => h.toLowerCase()));
  net.Socket.prototype.connect = function (this: net.Socket, ...a: unknown[]) {
    // net.connect geeft zijn opties al uitgewerkt door: een rij met de opties en de functie voor daarna.
    const [eerste, tweede] = (Array.isArray(a[0]) ? a[0] : a) as unknown[];
    const o = (eerste && typeof eerste === "object" ? eerste : typeof eerste === "string" && !/^\d+$/.test(eerste) ? { path: eerste } : { host: typeof tweede === "string" ? tweede : undefined }) as { host?: string; path?: string };
    const host = (o.host ?? "localhost").toLowerCase();
    if (o.path || ZELF.test(host) || mag.has(host)) return Reflect.apply(echt, this, a) as net.Socket;
    process.nextTick(() => this.destroy(Object.assign(new Error("Deze teruggehaalde cloud maakt geen verbinding met andere diensten"), { code: "ENETUNREACH" })));
    return this;
  } as typeof echt;
}
export const openNetwerk = () => { net.Socket.prototype.connect = echt; };
