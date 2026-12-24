import fs from "node:fs"; import { Rekenaar } from "../src/photos/inhoud/rekenen.js";
const [naam, wat, deel] = process.argv.slice(2), items = JSON.parse(fs.readFileSync("proef/fotos.json", "utf8")) as { bestand: string }[];
const r = new Rekenaar({ beeld: `proef/${naam}/beeld.onnx`, tekst: `proef/${naam}/${wat}.onnx`, woorden: `proef/${naam}/woorden.model` }, Number(naam.split("-")[1]));
if (wat === "beeld") { const mijn = items.filter((_, i) => i % 4 === Number(deel)); const uit = []; for (const i of mijn) uit.push([i.bestand, Buffer.from((await r.foto("proef/fotos/" + i.bestand)).buffer).toString("base64")]); fs.writeFileSync(`uit/${naam}-beeld-${deel}.json`, JSON.stringify(uit)); }
else { const uit: Record<string, string> = {}; for (const z of JSON.parse(fs.readFileSync("scripts/tijdelijk-zinnen.json", "utf8")) as string[]) uit[z] = Buffer.from((await r.zin(z)).buffer).toString("base64"); fs.writeFileSync(`uit/${naam}-${wat}.json`, JSON.stringify(uit)); }
