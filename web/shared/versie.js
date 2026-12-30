/** Is versie a nieuwer dan b? "1.120" is nieuwer dan "1.99"; wat na het nummer staat (-dev) telt niet. */
export function nieuwer(a, b) {
  const deel = (v) => /^\d+(\.\d+)*/.exec(v ?? "")?.[0].split(".").map(Number);
  const x = deel(a), y = deel(b);
  if (!x || !y) return false;
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
