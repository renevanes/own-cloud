/** De klok van dit proces verzetten. Hij loopt gewoon door, zodat wachttijden blijven werken. */
const Echt = globalThis.Date;
let schuif = 0;
class Klok extends Echt {
  constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(Echt.now() + schuif); }
  static override now() { return Echt.now() + schuif; }
}
export const klok = {
  aan() { globalThis.Date = Klok as DateConstructor; },
  uit() { globalThis.Date = Echt; schuif = 0; },
  /** Naar 12 uur 's middags op deze dag (JJJJ-MM-DD). */
  naar(dag: string) { schuif = Echt.parse(`${dag}T11:00:00Z`) - Echt.now(); },
  /** Zoveel milliseconden later dan het nu op deze klok is. */
  verder(ms: number) { schuif += ms; },
};
