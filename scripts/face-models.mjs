#!/usr/bin/env node
// Haalt de modellen voor gezichtsherkenning op (OpenCV Zoo) en controleert ze. Gebruik: node scripts/face-models.mjs [map]
// YuNet (gezichten vinden, MIT-licentie) en SFace (gezichten herkennen, Apache-2.0). Ze draaien op je eigen server.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve(process.argv[2] ?? "models");
const base = "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models";
const models = [
  { file: "face_detection_yunet_2023mar.onnx", url: `${base}/face_detection_yunet/face_detection_yunet_2023mar.onnx`, sha256: "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4" },
  { file: "face_recognition_sface_2021dec.onnx", url: `${base}/face_recognition_sface/face_recognition_sface_2021dec.onnx`, sha256: "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79" },
];
fs.mkdirSync(dir, { recursive: true });
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
for (const m of models) {
  const target = path.join(dir, m.file);
  if (fs.existsSync(target) && sha(fs.readFileSync(target)) === m.sha256) { console.log(`${m.file}: al aanwezig`); continue; }
  let last;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const r = await fetch(m.url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const body = Buffer.from(await r.arrayBuffer());
      if (sha(body) !== m.sha256) throw new Error("controlegetal klopt niet");
      fs.writeFileSync(target + ".tmp", body); fs.renameSync(target + ".tmp", target);
      console.log(`${m.file}: ${(body.length / 1e6).toFixed(1)} MB opgehaald`); last = undefined; break;
    } catch (e) { last = e; await new Promise((res) => setTimeout(res, attempt * 2000)); }
  }
  if (last) { console.error(`${m.file}: ophalen lukte niet (${last.message})`); process.exit(1); }
}
