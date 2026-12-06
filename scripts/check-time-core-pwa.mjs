import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const manifest = JSON.parse(readFileSync("public/time-core.webmanifest", "utf8"));
const worker = readFileSync("public/time-core-sw.js", "utf8");

for (const size of [192, 512]) {
  const src = `/icons/time-core-${size}.png`;
  const path = `public${src}`;
  assert.ok(existsSync(path), `Missing: ${path}`);
  const png = readFileSync(path);
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(png.toString("ascii", 12, 16), "IHDR");
  assert.equal(png.readUInt32BE(16), size);
  assert.equal(png.readUInt32BE(20), size);
  assert.ok(manifest.icons.some(icon =>
    icon.src === src && icon.sizes === `${size}x${size}` && icon.type === "image/png"
  ));
  assert.ok(worker.includes(src));
  console.log(`PASS: ${src} (${size}x${size})`);
}
console.log("Time Core PWA icon checks passed.");
