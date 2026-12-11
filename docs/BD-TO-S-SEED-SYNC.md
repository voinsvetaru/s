# BD → s seed synchronization

## Scope

The script copies ten shared reference-data JSON arrays from the private BD checkout into public s and writes a deterministic manifest. It excludes runtime/local collections such as bookings, students, leads, memberships and the separate gallery image manifest.

Shared files: analytics-event-catalog, content-plan, faq, media-assets, pricing-options, products, schedule-groups, seo-pages, trainers and training-programs.

## Run a sync

From the s repository root, with an adjacent BD checkout:

\`\`\`bash
npm run sync:seed -- --source-dir ../BD/data --source-ref ed00cc51c2c49955dc8781f7f4facd74bcf9ba97 --source-branch pass-3-data-models-2026-12-10
npm run check
\`\`\`

The command validates each source as a JSON array, copies the bytes unchanged and writes data/seed-manifest.json with the exact BD commit SHA and Git blob SHA-1 for each file. No generation timestamp is included, so identical inputs produce identical output.

## Drift check

\`\`\`bash
node scripts/sync-seed.mjs --check
\`\`\`

The check recomputes each Git blob SHA, validates the ten-file allowlist and array shape, and fails on missing, modified or unexpected entries. npm run check and CI run this drift check.

## Security and limitation

BD is private and s is public. The public s Actions workflow deliberately has no private BD token or secret. CI therefore checks the s snapshot against the approved BD commit recorded in the manifest; it cannot discover a newer private BD commit by itself.

When BD data changes, fetch/pull the intended BD commit in a private local checkout, run npm run sync:seed from s with that exact SHA, inspect the data/manifest diff, run npm run check and commit the changes to the s feature branch. This is reproducible, commit-pinned synchronization with drift detection, not automatic live synchronization. Never put private BD tokens, customer data or student/child information into s.
