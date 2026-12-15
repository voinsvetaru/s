import { assertProductionConfig, config } from "../src/config.mjs";

try {
  if (config.nodeEnv !== "production") {
    throw new Error("NODE_ENV must be production for this preflight.");
  }
  assertProductionConfig();
  process.stdout.write("PRODUCTION_CONFIG_STRUCTURALLY_VALID\n");
  process.stdout.write("DATA_RESIDENCY_REGION is an operator declaration, not independent proof of provider location. Verify the provider contract and database region before handling personal data.\n");
  process.stdout.write("No resource was provisioned and no deployment was performed.\n");
} catch (error) {
  process.stderr.write("PRODUCTION_PREFLIGHT_FAILED: " + error.message + "\n");
  process.exitCode = 1;
}
