import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

/**
 * Gezichten vinden en herkennen, helemaal op de eigen server (geen externe dienst).
 * - Vinden: YuNet (OpenCV Zoo, MIT-licentie), invoer 640×640 BGR.
 * - Herkennen: SFace (OpenCV Zoo, Apache-2.0), invoer een uitgelijnd gezicht van 112×112 RGB, uitvoer 128 getallen.
 * De modellen staan in models/ (scripts/face-models.mjs haalt ze op en controleert de SHA-256).
 * Werkt dezelfde stappen uit als OpenCV's FaceDetectorYN en FaceRecognizerSF, maar dan in TypeScript.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
export const MODEL_FILES = { detect: "face_detection_yunet_2023mar.onnx", embed: "face_recognition_sface_2021dec.onnx" };
export const modelDir = () => process.env.EIGEN_FACE_MODELS ?? path.resolve(here, "../../../models");

export interface Face {
  /** Kader als fractie van de (rechtop gedraaide) foto: links, boven, breedte, hoogte. */
  box: [number, number, number, number];
  score: number;
  embedding: Float32Array;
}
export interface FaceEngine { analyze(file: string): Promise<Face[]> }

export class FacesUnavailable extends Error {
  constructor(message = "Gezichtsherkenning is niet geïnstalleerd op deze server") { super(message); }
}

const SIZE = 640, STRIDES = [8, 16, 32];
const SCORE = 0.8, NMS_IOU = 0.3, MIN_FACE = 24; // pixels in de 640-afbeelding: kleinere gezichten herken je toch niet goed
/** Standaardposities van ogen, neus en mondhoeken in een gezicht van 112×112 (ArcFace/SFace). */
const DST = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];

type Ort = typeof import("onnxruntime-node");
type Session = import("onnxruntime-node").InferenceSession;
let loaded: Promise<{ ort: Ort; detect: Session; embed: Session }> | undefined;
let idle: NodeJS.Timeout | undefined;

async function load() {
  const dir = modelDir();
  for (const f of Object.values(MODEL_FILES)) if (!fs.existsSync(path.join(dir, f))) throw new FacesUnavailable();
  let ort: Ort;
  try { ort = (await import("onnxruntime-node")) as Ort; ort = ((ort as any).default ?? ort) as Ort; } catch { throw new FacesUnavailable(); }
  const opts = { logSeverityLevel: 3 as const, intraOpNumThreads: 1, interOpNumThreads: 1, executionProviders: ["cpu"] };
  const [detect, embed] = await Promise.all([
    ort.InferenceSession.create(path.join(dir, MODEL_FILES.detect), opts),
    ort.InferenceSession.create(path.join(dir, MODEL_FILES.embed), opts),
  ]);
  return { ort, detect, embed };
}
function sessions() {
  loaded ??= load().catch((e) => { loaded = undefined; throw e; });
  // Na tien minuten zonder werk het geheugen (zo'n 100 MB) weer vrijgeven.
  clearTimeout(idle);
  idle = setTimeout(() => { const l = loaded; loaded = undefined; void l?.then((s) => Promise.all([s.detect.release(), s.embed.release()])).catch(() => {}); }, 10 * 60_000);
  idle.unref();
  return loaded;
}

type Detection = { x: number; y: number; w: number; h: number; score: number; kps: number[] };

function iou(a: Detection, b: Detection) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
}

/** Zet de uitvoer van YuNet om in kaders met vijf punten (zoals cv::FaceDetectorYN::postProcess). */
export function decodeYunet(out: Record<string, { data: ArrayLike<number> }>, threshold = SCORE): Detection[] {
  const found: Detection[] = [];
  for (const stride of STRIDES) {
    const cols = SIZE / stride, rows = SIZE / stride;
    const cls = out[`cls_${stride}`].data, obj = out[`obj_${stride}`].data, bbox = out[`bbox_${stride}`].data, kps = out[`kps_${stride}`].data;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const score = Math.sqrt(Math.min(1, Math.max(0, cls[i])) * Math.min(1, Math.max(0, obj[i])));
      if (score < threshold) continue;
      const cx = (c + bbox[i * 4]) * stride, cy = (r + bbox[i * 4 + 1]) * stride;
      const w = Math.exp(bbox[i * 4 + 2]) * stride, h = Math.exp(bbox[i * 4 + 3]) * stride;
      const points: number[] = [];
      for (let n = 0; n < 5; n++) points.push((kps[i * 10 + 2 * n] + c) * stride, (kps[i * 10 + 2 * n + 1] + r) * stride);
      found.push({ x: cx - w / 2, y: cy - h / 2, w, h, score, kps: points });
    }
  }
  found.sort((a, b) => b.score - a.score);
  const kept: Detection[] = [];
  for (const d of found) if (kept.every((k) => iou(k, d) <= NMS_IOU)) kept.push(d);
  return kept;
}

/** Gelijkvormigheidstransformatie (Umeyama) die src-punten zo goed mogelijk op dst legt: [a, -b, tx; b, a, ty]. */
export function similarity(src: number[][], dst: number[][]): [number, number, number, number] {
  const n = src.length;
  const mean = (p: number[][], k: number) => p.reduce((s, q) => s + q[k], 0) / n;
  const sx = mean(src, 0), sy = mean(src, 1), dx = mean(dst, 0), dy = mean(dst, 1);
  let var_ = 0, a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i][0] - sx, py = src[i][1] - sy, qx = dst[i][0] - dx, qy = dst[i][1] - dy;
    var_ += px * px + py * py; a += px * qx + py * qy; b += px * qy - py * qx;
  }
  const scale = Math.hypot(a, b) / var_, theta = Math.atan2(b, a);
  const ca = scale * Math.cos(theta), sb = scale * Math.sin(theta);
  return [ca, sb, dx - (ca * sx - sb * sy), dy - (sb * sx + ca * sy)];
}

/** Snijdt een uitgelijnd gezicht van 112×112 uit (bilineair), als NCHW RGB 0..255. */
function alignedCrop(rgb: Buffer, width: number, height: number, kps: number[]): Float32Array {
  const [a, b, tx, ty] = similarity([0, 1, 2, 3, 4].map((i) => [kps[2 * i], kps[2 * i + 1]]), DST);
  // Omgekeerde transformatie: voor elk doelpixel het bronpunt.
  const det = a * a + b * b, ia = a / det, ib = -b / det;
  const out = new Float32Array(3 * 112 * 112);
  for (let y = 0; y < 112; y++) for (let x = 0; x < 112; x++) {
    const u = x - tx, v = y - ty;
    const sx = ia * u - ib * v, sy = ib * u + ia * v;
    const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
    for (let ch = 0; ch < 3; ch++) {
      const px = (xx: number, yy: number) => (xx < 0 || yy < 0 || xx >= width || yy >= height ? 0 : rgb[(yy * width + xx) * 3 + ch]);
      const val = px(x0, y0) * (1 - fx) * (1 - fy) + px(x0 + 1, y0) * fx * (1 - fy) + px(x0, y0 + 1) * (1 - fx) * fy + px(x0 + 1, y0 + 1) * fx * fy;
      out[ch * 112 * 112 + y * 112 + x] = val;
    }
  }
  return out;
}

export function normalize(v: Float32Array): Float32Array {
  let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
}
export function cosine(a: Float32Array, b: Float32Array) {
  let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s;
}

export const onnxEngine: FaceEngine = {
  async analyze(file: string) {
    const { ort, detect, embed } = await sessions();
    // Rechtop draaien volgens EXIF en verkleinen tot binnen 640×640; de rest van het vierkant blijft zwart.
    const { data, info } = await sharp(file, { failOn: "none", limitInputPixels: 100_000_000 }).rotate()
      .resize(SIZE, SIZE, { fit: "inside", withoutEnlargement: false }).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    const input = new Float32Array(3 * SIZE * SIZE);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 3, q = y * SIZE + x;
      input[q] = data[p + 2]; input[SIZE * SIZE + q] = data[p + 1]; input[2 * SIZE * SIZE + q] = data[p]; // BGR
    }
    const out = await detect.run({ [detect.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]) });
    const faces: Face[] = [];
    for (const d of decodeYunet(out as any).slice(0, 50)) {
      if (Math.min(d.w, d.h) < MIN_FACE) continue;
      const crop = alignedCrop(data, width, height, d.kps);
      const r = await embed.run({ [embed.inputNames[0]]: new ort.Tensor("float32", crop, [1, 3, 112, 112]) });
      const vec = normalize(Float32Array.from((r[embed.outputNames[0]] as any).data as Float32Array));
      const x = Math.max(0, d.x), y = Math.max(0, d.y);
      faces.push({ box: [x / width, y / height, Math.min(width - x, d.w) / width, Math.min(height - y, d.h) / height], score: d.score, embedding: vec });
    }
    return faces;
  },
};
