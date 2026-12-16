import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = join(ROOT, "data");
const MANIFEST_PATH = join(DATA_DIR, "seed-manifest.json");
const SHARED_FILES = [
  "analytics-event-catalog.json", "content-plan.json", "faq.json", "media-assets.json",
  "pricing-options.json", "products.json", "schedule-groups.json", "seo-pages.json",
  "trainers.json", "training-programs.json"
];

function gitBlobSha(buffer) {
  const header = Buffer.from("blob " + buffer.length + "\0", "utf8");
  return createHash("sha1").update(header).update(buffer).digest("hex");
}

function parseArgs(argv) {
  const args = { check: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--check") args.check = true;
    else if (["--source-dir", "--source-ref", "--source-branch"].includes(token)) {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) throw new Error("Missing value for " + token);
      args[token.slice(2)] = value;
      i += 1;
    } else throw new Error("Unknown argument: " + token);
  }
  return args;
}

function parseArray(buffer, label) {
  const value = JSON.parse(buffer.toString("utf8"));
  if (!Array.isArray(value)) throw new Error(label + " must contain a JSON array");
}

function checkSnapshot() {
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
  if (manifest.manifest_version !== 1) throw new Error("Unsupported seed manifest version");
  if (manifest.source?.repository !== "voinsvetaru/BD") throw new Error("Unexpected source repository");
  if (!/^[0-9a-f]{40}$/.test(manifest.source?.commit || "")) throw new Error("Manifest source.commit must be a full Git SHA");
  if (!Array.isArray(manifest.files)) throw new Error("Manifest files must be an array");
  const expected = new Set(SHARED_FILES.map(name => "data/" + name));
  const seen = new Set();
  for (const item of manifest.files) {
    if (!expected.has(item.path)) throw new Error("Unexpected manifest file: " + item.path);
    if (seen.has(item.path)) throw new Error("Duplicate manifest entry: " + item.path);
    seen.add(item.path);
    if (!/^[0-9a-f]{40}$/.test(item.git_blob_sha || "")) throw new Error("Invalid blob SHA for " + item.path);
    const buffer = readFileSync(join(ROOT, item.path));
    parseArray(buffer, item.path);
    const actual = gitBlobSha(buffer);
    if (actual !== item.git_blob_sha) throw new Error("Seed drift: " + item.path + " expected " + item.git_blob_sha + " but got " + actual);
    console.log("OK " + item.path + " " + actual);
  }
  for (const path of expected) if (!seen.has(path)) throw new Error("Missing manifest entry: " + path);
  if (seen.size !== SHARED_FILES.length) throw new Error("Unexpected seed manifest size");
  console.log("PASS: " + seen.size + " shared BD seed files match " + manifest.source.commit);
}

function syncFromSource(args) {
  if (!/^[0-9a-f]{40}$/.test(args["source-ref"] || "")) throw new Error("--source-ref must be the full 40-character BD commit SHA");
  if (!args["source-branch"]) throw new Error("--source-branch is required");
  const sourceDir = resolve(process.cwd(), args["source-dir"] || "../BD/data");
  mkdirSync(DATA_DIR, { recursive: true });
  const entries = [];
  for (const name of SHARED_FILES) {
    const sourcePath = join(sourceDir, name);
    const buffer = readFileSync(sourcePath);
    parseArray(buffer, sourcePath);
    writeFileSync(join(DATA_DIR, name), buffer);
    entries.push({ path: "data/" + name, git_blob_sha: gitBlobSha(buffer) });
    console.log("SYNC " + name);
  }
  const manifest = {
    manifest_version: 1,
    source: { repository: "voinsvetaru/BD", branch: args["source-branch"], commit: args["source-ref"] },
    files: entries
  };
  writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + "\n");
  console.log("Wrote data/seed-manifest.json. Run npm run check before committing.");
}

try {
  const args = parseArgs(process.argv.slice(2));
  if (args.check) checkSnapshot();
  else syncFromSource(args);
} catch (error) {
  console.error("Seed sync failed:", error.message);
  process.exitCode = 1;
}
