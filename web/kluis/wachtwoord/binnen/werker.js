/** Rekent een Argon2-sleutel uit (basis.js). */
import { argon2d, argon2id } from "../../hulp/argon.mjs";
onmessage = async ({ data: { soort, ...vraag } }) => {
  try { postMessage({ uit: await { argon2d, argon2id }[soort]({ ...vraag, hashLength: 32, outputType: "binary" }) }); } catch { postMessage({}); }
};
