import { config } from "../src/config.mjs";

const base = String(process.env.API_BASE_URL || config.betterAuthUrl).replace(/\/+$/, "");
const timeoutMs = 5_000;

async function probe(path) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(base + path, {
      method: "GET",
      headers: { accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: controller.signal
    });
    let body = {};
    try { body = await response.json(); } catch { /* Report generic probe failure. */ }
    if (!response.ok || body.ok !== true) {
      throw new Error(path + " returned HTTP " + response.status + ".");
    }
    return body;
  } finally {
    clearTimeout(timeout);
  }
}

try {
  const live = await probe("/healthz");
  const ready = await probe("/readyz");
  process.stdout.write(JSON.stringify({
    status: "healthy",
    liveness: live.ok,
    readiness: ready,
    checked_at: new Date().toISOString()
  }, null, 2) + "\n");
} catch (error) {
  process.stderr.write("RUNTIME_HEALTH_CHECK_FAILED: " + error.message + "\n");
  process.exitCode = 1;
}
