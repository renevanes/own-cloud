/** Het deel van node:zlib dat de console gebruikt. */
import { Buffer } from "buffer";
import { b64, reken } from "./brug.js";
import { Transform } from "./stroom.js";

export const gunzipSync = (d: Uint8Array) => reken("gunzip", { data: b64(d) });
class Gunzip extends Transform {
  private delen: Buffer[] = [];
  override _transform(d: Buffer, _e: string, klaar: () => void) { this.delen.push(d); klaar(); }
  override _flush(klaar: () => void) { this.push(gunzipSync(Buffer.concat(this.delen))); klaar(); }
}
export const createGunzip = () => new Gunzip();
export default { gunzipSync, createGunzip };
