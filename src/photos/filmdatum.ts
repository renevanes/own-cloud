/** Wanneer een film is opgenomen, volgens het bestand zelf (mp4, mov, 3gp): `creation_time` in moov/mvhd, in seconden sinds 1904. undefined = het staat er niet in. */
import fs from "node:fs";

const SINDS_1904 = 2_082_844_800;
export async function filmDatum(file: string): Promise<number | undefined> {
  let h: fs.promises.FileHandle | undefined;
  try {
    h = await fs.promises.open(file, "r"); const fh = h, kop = Buffer.alloc(20);
    /** Het blok met deze naam tussen twee plekken: waar de inhoud begint en eindigt. */
    const zoek = async (naam: string, van: number, tot: number): Promise<[number, number] | undefined> => {
      for (let at = van, n = 0; at + 8 <= tot && n < 10_000; n++) {
        const { bytesRead } = await fh.read(kop, 0, 16, at); if (bytesRead < 8) return;
        let lengte = kop.readUInt32BE(0), begin = 8;
        if (lengte === 1) { lengte = Number(kop.readBigUInt64BE(8)); begin = 16; } else if (lengte === 0) lengte = tot - at;
        if (lengte < begin) return;
        if (kop.toString("latin1", 4, 8) === naam) return [at + begin, Math.min(tot, at + lengte)];
        at += lengte;
      }
    };
    const moov = await zoek("moov", 0, (await fh.stat()).size), mvhd = moov && (await zoek("mvhd", ...moov)); if (!mvhd) return;
    if ((await fh.read(kop, 0, 12, mvhd[0])).bytesRead < 12) return;
    const op = ((kop[0] === 1 ? Number(kop.readBigUInt64BE(4)) : kop.readUInt32BE(4)) - SINDS_1904) * 1000;
    // Veel programma's laten het leeg of zetten er 0 in.
    return op > Date.UTC(1990, 0) && op < Date.now() + 864e5 ? op : undefined;
  } catch { return undefined; } finally { await h?.close().catch(() => {}); }
}
