// Public runtime mode only. Never place credentials, tokens or private data here.
// "demo" keeps the local demonstration workspace.
// Switch to "server" only after a real same-origin API and Auth deployment is configured.
window.SCHOOL_RUNTIME_CONFIG = Object.freeze({
  mode: "demo",
  apiBaseUrl: "",
  publicLeadIntakeEnabled: false,
  publicLeadConsentVersion: ""
});
