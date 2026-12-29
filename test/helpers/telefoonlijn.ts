/** Een nagebootste telefoon die over het net met echte servers praat, zoals `ScheidsLijn.java`: naar elke server een vraag die blijft openstaan. */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { waitFor } from "./cluster.js";
import { Telefoonstem, type Bewaard } from "./telefoonstem.js";

export interface Koppeling { id: string; sleutel: string; servers: { id: string; adres: string }[] }
export class Telefoonlijn {
  bewaard?: Bewaard; stemt = false; laatste = new Map<string, number>(); /** De servers waar nu een vraag openstaat. */ vraagt = new Set<string>(); private uit = new AbortController(); private lopend = new Set<string>(); private stem: Telefoonstem;
  constructor(readonly k: Koppeling, private wacht = 20_000, sticky = 3700) { this.stem = new Telefoonstem(k.id, () => performance.now(), sticky, (b) => { this.bewaard = structuredClone(b); }); this.zorg(); }
  private zorg() { for (const s of this.k.servers) if (!this.lopend.has(s.id)) { this.lopend.add(s.id); void this.lijn(s.id); } }
  stop() { this.uit.abort(); }
  private async lijn(id: string) {
    let antwoorden: unknown[] = [];
    while (!this.uit.signal.aborted) {
      const s = this.k.servers.find((x) => x.id === id); if (!s) { this.lopend.delete(id); return; }
      try {
        this.vraagt.add(id); const r = await fetch(`${s.adres}/scheids/lijn`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${this.k.sleutel}`, "x-eigen-door": "1" }, body: JSON.stringify({ wacht: this.wacht, antwoorden }), signal: AbortSignal.any([this.uit.signal, AbortSignal.timeout(this.wacht + 5000)]) });
        this.laatste.set(id, r.status); antwoorden = []; if (r.status !== 200) throw new Error(String(r.status));
        const j = await r.json() as { berichten: { nr: number; m: Record<string, unknown> }[]; stemt: boolean; servers: Koppeling["servers"] };
        this.stemt = j.stemt; if (j.servers.length) { this.k.servers = j.servers; this.zorg(); }
        antwoorden = j.berichten.map(({ nr, m }) => ({ nr, uit: this.stem.antwoord(m) }));
      } catch { this.vraagt.delete(id); antwoorden = []; await new Promise((r) => setTimeout(r, 300)); }
    }
  }
}

/** De echte code uit de app (ScheidsProef.java), als eigen proces. */
export class JavaTelefoon {
  regels: string[] = []; private p: ChildProcess; private bestand: string;
  constructor(klassen: string, k: Koppeling, map: string, sticky = 3700) {
    const koppeling = path.join(map, "koppeling.json"); this.bestand = path.join(map, "telefoon-stand.json"); fs.writeFileSync(koppeling, JSON.stringify(k));
    this.p = spawn("java", ["-cp", klassen, "nl.eigencloud.core.ScheidsProef", koppeling, this.bestand, String(sticky)], { stdio: ["pipe", "pipe", "inherit"] });
    this.p.stdout!.on("data", (d) => { for (const r of String(d).split("\n").filter(Boolean)) { this.regels.push(r); console.log(`java: ${r}`); } });
  }
  get bewaard(): Bewaard | undefined { return fs.existsSync(this.bestand) ? JSON.parse(fs.readFileSync(this.bestand, "utf8") || "{}") as Bewaard : undefined; }
  /** In rust houdt geen van de lijnen de telefoon wakker. */
  async slaapt() { await waitFor("de telefoon mag slapen", async () => { this.regels = this.regels.filter((r) => !r.startsWith("wakker")); this.p.stdin!.write("?"); await new Promise((r) => setTimeout(r, 200)); return this.regels.includes("wakker 0"); }, 10_000, 100); }
  stop() { this.p.kill("SIGKILL"); }
}
