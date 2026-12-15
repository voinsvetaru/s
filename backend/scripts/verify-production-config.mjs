import { assertProductionConfig, config } from "../src/config.mjs";

try {
  if (config.nodeEnv !== "production") {
    throw new Error("NODE_ENV must be production for this preflight.");
  }
  assertProductionConfig();
  process.stdout.write("PRODUCTION_CONFIG_STRUCTURALLY_VALID\n");
  const reviewItems = [];
  if (config.dataResidencyRegion !== "ru") reviewItems.push("DATA_RESIDENCY_REGION is not declared as ru; verify provider region and contract.");
  else reviewItems.push("DATA_RESIDENCY_REGION=ru is an operator declaration, not independent proof of provider location.");
  if (config.publicLeadIntakeEnabled && !config.publicLeadIntakeApprovalRef) {
    reviewItems.push("Public lead intake is enabled without an owner approval reference; owner/legal review remains open.");
  }
  for (const item of reviewItems) process.stdout.write("REVIEW_ITEM: " + item + "\\n");
  process.stdout.write("These review items are advisory and do not automatically block development. No resource was provisioned and no deployment was performed.\\n");
} catch (error) {
  process.stderr.write("PRODUCTION_PREFLIGHT_FAILED: " + error.message + "\n");
  process.exitCode = 1;
}
