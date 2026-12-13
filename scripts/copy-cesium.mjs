import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const cesiumBuildDir = path.join(root, "node_modules", "cesium", "Build", "Cesium");
const publicCesiumDir = path.join(root, "public", "cesium");

const folders = ["Workers", "ThirdParty", "Assets", "Widgets"];

if (!fs.existsSync(cesiumBuildDir)) {
  console.warn("[copy-cesium] Cesium build directory not found, skipping.");
  process.exit(0);
}

fs.mkdirSync(publicCesiumDir, { recursive: true });

for (const folder of folders) {
  const src = path.join(cesiumBuildDir, folder);
  const dest = path.join(publicCesiumDir, folder);
  if (fs.existsSync(src)) {
    fs.cpSync(src, dest, { recursive: true, force: true });
  }
}

console.log("[copy-cesium] Copied Cesium static assets to public/cesium");
