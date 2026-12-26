// taal: niet vertalen (alleen voor het logboek van Docker)
/** Start de back-up op een eigen machine: node dist/opslag/main.js, met de map op /opslag (CLUSTER.md, "Eigen servers"). */
import fs from "node:fs";
import path from "node:path";
import { prune } from "../cluster/backup.js";
import { FsStore } from "../cluster/stores.js";
import { LEESMIJ } from "../zekerheid/leesmij.js";
import { maakOpslag, OUD, OUD_DAGEN } from "./s3.js";

const DAG = 864e5;
export interface Instelling { bucket: string; accessKey: string; secretKey: string; /** Zo lang blijven oude volledige back-ups en overschreven bestanden staan. Alleen op de machine zelf te veranderen (.beheer.sh bewaren). */ dagen: number }

/** Opruimen doet alleen deze machine zelf, nooit de cloud: oude volledige back-ups, en de vorige inhoud van wat overschreven werd. */
export async function ruimOp(dir: string, dagen: number, nu = Date.now()) {
  const { deleted } = await prune(new FsStore({ name: "eigen", type: "fs", purpose: "replica", dir }), Math.max(30, dagen));
  let oud = 0;
  for (const d of fs.existsSync(path.join(dir, OUD)) ? fs.readdirSync(path.join(dir, OUD)) : []) {
    const at = Date.parse(d);
    if (Number.isFinite(at) && nu - at > (Math.max(OUD_DAGEN, dagen) + 1) * DAG) { fs.rmSync(path.join(dir, OUD, d), { recursive: true, force: true }); oud++; }
  }
  return { deleted, oud };
}

export function start(dir = process.env.OPSLAG_DIR ?? "/opslag", poort = Number(process.env.OPSLAG_PORT ?? 7947)) {
  const i = JSON.parse(fs.readFileSync(path.join(dir, ".instelling.json"), "utf8")) as Instelling;
  if (!i.accessKey || !i.secretKey || !i.bucket) throw new Error("In .instelling.json ontbreekt iets. Maak in de app een nieuwe opdracht.");
  fs.writeFileSync(path.join(dir, "LEESMIJ.txt"), LEESMIJ);
  const server = maakOpslag({ dir, ...i, versie: process.env.EIGEN_VERSION ?? "dev" });
  const ruim = () => void ruimOp(dir, i.dagen).catch((e: Error) => console.error("[opslag] opruimen:", e.message));
  setInterval(ruim, DAG).unref(); setTimeout(ruim, 60_000).unref();
  server.listen(poort, "0.0.0.0", () => console.log(`[opslag] klaar op poort ${poort}; de back-up staat in ${dir}`));
  const stop = () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 8000).unref(); };
  process.on("SIGTERM", stop); process.on("SIGINT", stop);
  return server;
}

if (process.argv[1] && /opslag[\\/]main\.(js|ts)$/.test(process.argv[1])) {
  try { start(); } catch (e) { console.error(`[opslag] ${(e as Error).message}`); process.exit(1); }
}
