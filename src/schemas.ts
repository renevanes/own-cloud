/**
 * De controle op wat een app opstuurt (de `schema` bij een route) wordt pas gemaakt als iemand die route voor het eerst gebruikt.
 *
 * Fastify maakt ze anders allemaal bij het starten: bijna duizend, in één ruk in de hoofddraad. Op een kleine server stond de cloud daardoor na elke start
 * 3 tot 4 seconden stil. Eén controle maken duurt een paar duizendste seconde, dus bij de eerste keer merkt niemand dat.
 *
 * Een fout in een schema blijkt zo pas bij gebruik. Daarom maakt `test/schemas.test.ts` ze wel allemaal (`meteen`).
 */
import AjvCompiler from "@fastify/ajv-compiler";
import type { FastifyServerOptions } from "fastify";

type Controle = ((data: unknown, plek?: unknown) => unknown) & { errors?: unknown; schemaEnv?: unknown };
type Maker = (route: { schema: unknown; method: string; url: string; httpPart?: string }) => Controle;

/** `maak` pas uitvoeren bij de eerste vraag; daarna is het gewoon die controle. */
export function pasBijGebruik(maak: () => Controle): Controle {
  let echt: Controle | undefined;
  const lui: Controle = (data, plek) => {
    echt ??= maak();
    const goed = echt(data, plek);
    lui.errors = echt.errors;
    return goed;
  };
  lui.schemaEnv = true; // zo geeft Fastify ook door waar de waarde staat, zoals bij een gewone controle van Ajv
  return lui;
}

/** Voor Fastify: `Fastify({ schemaController: luieSchemas(), … })`. */
export function luieSchemas(meteen = false): NonNullable<FastifyServerOptions["schemaController"]> {
  const fabriek = AjvCompiler();
  const buildValidator = (gedeeld: never, opties: never) => {
    const maker = fabriek(gedeeld, opties) as unknown as Maker;
    return meteen ? maker : (route: Parameters<Maker>[0]) => pasBijGebruik(() => maker(route));
  };
  return { compilersFactory: { buildValidator: buildValidator as never } };
}
