/**
 * De AI-motor op de server: motor/llm.cpp als kindproces, één JSON-regel per bericht via stdin en stdout. Er is geen poort
 * en geen netwerk. De motor start bij de eerste vraag en stopt na een paar minuten rust, zodat het geheugen vrijkomt.
 * Eén antwoord tegelijk; wie later komt wacht op zijn beurt.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { geheugen, modelPad, motorDir, type Model } from "./modellen.js";
import { maakRuimte } from "../virus/clamav.js";
import { hulp } from "../hulp.js";
import { kanAi } from "../processor.js";

export interface Bericht { role: "system" | "user" | "assistant"; content: string }
export interface Uitkomst { tokens: number; ms: number; afgebroken: boolean }
const RUST = 4 * 60_000, CTX = 4096, MAX_WACHT = 4;
const PROGRAMMA: Record<string, string> = { x64: "linux-x64/llm", arm64: "jni/arm64-v8a/libllm.so" };

const programma = () => process.env.EIGEN_AI_MOTOR ?? path.join(motorDir, PROGRAMMA[process.arch] ?? "ontbreekt");
/** Kan de motor op deze server draaien? Zo niet, dan bieden we ook geen model aan. */
export const motorKan = () => !!process.env.EIGEN_AI_MOTOR || (fs.existsSync(programma()) && kanAi());
export const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

type Regel = { ready?: boolean; error?: string; t?: string; done?: boolean; n?: number; ms?: number; cancelled?: boolean };
interface Motor { proc: ChildProcess; model: string; luister: ((r: Regel) => void) | null; dood: boolean }
let motor: Motor | null = null, rust: NodeJS.Timeout | undefined;
let rij: Promise<unknown> = Promise.resolve(), wachtend = 0;

export function stopMotor() {
  clearTimeout(rust);
  const m = motor; motor = null;
  if (!m || m.dood) return;
  m.proc.stdin?.end();
  setTimeout(() => { if (!m.dood) m.proc.kill("SIGKILL"); }, 2000).unref();
}

/** Zit de motor alleen te wachten op een volgende vraag, geef zijn geheugen dan terug. Waar: er kwam iets vrij. */
export async function geefRuimte(): Promise<boolean> {
  const m = motor;
  if (!m || m.dood || wachtend) return false;
  const weg = new Promise<void>((klaar) => { m.proc.once("exit", () => klaar()); });
  stopMotor(); await weg; return true;
}

async function start(model: Model): Promise<Motor> {
  if (motor && !motor.dood && motor.model === model.id) return motor;
  stopMotor();
  if (!motorKan()) throw fail(501, "De assistent werkt niet op dit soort server");
  // Een model dat niet past zou de hele server (en dus je mail) laten vastlopen: dan liever nu een duidelijke melding.
  if (geheugen().vrij < model.geheugen) await maakRuimte();
  const { vrij } = geheugen();
  if (vrij < model.geheugen) throw fail(503, "Je server heeft nu te weinig vrij geheugen voor de assistent. Probeer het straks opnieuw, kies een kleiner model of gebruik de assistent op je telefoon.");
  // Eén kern vrijhouden voor de rest van je cloud, als er meer dan één is.
  const kernen = Math.max(1, Math.min(8, os.availableParallelism() - 1));
  const proc = spawn(programma(), ["-m", modelPad(model), "-c", String(CTX), "-t", String(kernen), "--nothink", ...(vrij < model.geheugen * 1.6 ? ["--zuinig"] : [])],
    { stdio: ["pipe", "pipe", "ignore"], env: { PATH: process.env.PATH, HOME: "/tmp" } });
  const m: Motor = { proc, model: model.id, luister: null, dood: false };
  const uit = () => { if (m.dood) return; m.dood = true; if (motor === m) motor = null; m.luister?.({ error: "De assistent stopte onverwacht. Probeer het opnieuw." }); };
  proc.on("exit", uit); proc.on("error", uit); proc.stdin!.on("error", () => {});
  readline.createInterface({ input: proc.stdout! }).on("line", (l) => { let r: Regel; try { r = JSON.parse(l) as Regel; } catch { return; } m.luister?.(r); });
  // De rest van je cloud gaat voor, en raakt het geheugen toch op, dan stopt Linux de assistent en niet je mail.
  hulp(proc, "de assistent", 10);
  motor = m;
  await new Promise<void>((ok, mis) => {
    const t = setTimeout(() => { mis(fail(503, "Het laden van het model duurde te lang")); m.proc.kill("SIGKILL"); }, 180_000);
    m.luister = (r) => { clearTimeout(t); m.luister = null; if (r.ready) ok(); else mis(fail(503, r.error ?? "De assistent startte niet")); };
  }).catch((e) => { stopMotor(); throw e; });
  return m;
}

/** Eén antwoord. `stukje` krijgt de tekst terwijl die ontstaat; met `signaal` stopt het antwoord halverwege. */
export async function antwoord(model: Model, berichten: Bericht[], opties: { max: number; temp: number }, stukje: (t: string) => void, signaal: AbortSignal): Promise<Uitkomst> {
  if (wachtend >= MAX_WACHT) throw fail(429, "De assistent is druk met andere vragen. Probeer het zo opnieuw.");
  wachtend++;
  const beurt = rij.then(async () => {
    if (signaal.aborted) return { tokens: 0, ms: 0, afgebroken: true };
    clearTimeout(rust);
    const m = await start(model);
    const stop = () => { if (!m.dood) m.proc.stdin!.write('{"op":"cancel"}\n'); };
    try {
      return await new Promise<Uitkomst>((ok, mis) => {
        m.luister = (r) => {
          if (r.error) mis(fail(503, r.error));
          else if (r.done) ok({ tokens: r.n ?? 0, ms: r.ms ?? 0, afgebroken: !!r.cancelled });
          else if (r.t) stukje(r.t);
        };
        m.proc.stdin!.write(`${JSON.stringify({ op: "chat", messages: berichten, max: opties.max, temp: opties.temp })}\n`);
        if (signaal.aborted) stop(); else signaal.addEventListener("abort", stop, { once: true });
      });
    } finally {
      m.luister = null; signaal.removeEventListener("abort", stop);
      clearTimeout(rust); rust = setTimeout(stopMotor, RUST); rust.unref();
    }
  });
  rij = beurt.catch(() => {});
  try { return await beurt; } finally { wachtend--; }
}
export const wachtrij = () => wachtend;
