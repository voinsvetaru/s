# Pass46 — homepage search indexing release

**Date:** 16 December 2026  
**Canonical URL:** https://voinsvetaru.github.io/s/

## Owner authorization and scope

The owner explicitly authorized publication, the canonical URL and the SEO/indexing items in the prior launch approval matrix. Pass46 applies indexing to the homepage only. This is a deliberate limited rollout, not an implicit approval to index every route or publish unfinished commercial terms.

## Changes prepared

- `index.html`: static robots meta changed to `index,follow`.
- `index.html`: canonical URL added as `https://voinsvetaru.github.io/s/`.
- `data/seo-pages.json`: homepage status changed to `index` + `published`.
- `robots.txt`: public crawl allowed; sitemap declared.
- `sitemap.xml`: canonical homepage only.
- `scripts/smoke-test.mjs`: asserts canonical URL, indexable homepage, non-indexable other routes, robots and sitemap files.

The application already sets route-specific robots meta dynamically. Other pages remain `draft` / `owner_review`, so they remain `noindex,nofollow` until individually verified and published. This includes the China programme, Zarница, merch, individual training, legal information, offer and other sections.

## Current public-site content boundary

- P1: owner-confirmed three monthly memberships at 4,500 RUB each, two venues and general schedule.
- P2: programme terms require receiving-school confirmation; no unsupported claims or final price changes.
- P3: 2027 summer camp is planning-only until dates, price, lodging and operational terms are approved.
- P4/P5: development authorization is not the same as a complete public commercial offer.
- No public form intake, CRM, payments or real personal data are activated by SEO indexing.

## SEO limitations

The current site is a single-page application with hash routes. The sitemap therefore lists only the canonical root page. Hash fragments are not separate crawlable URL paths. A later SEO pass should consider server-rendered/static route pages or prerendering before indexing individual sections.

## Validation and release

Pass46 CI must pass before merge. After merge, verify:
1. GitHub Pages deployment succeeds.
2. `https://voinsvetaru.github.io/s/robots.txt` returns the crawl policy.
3. `https://voinsvetaru.github.io/s/sitemap.xml` returns the sitemap.
4. Homepage response exposes canonical URL and `index,follow`.
5. Client-rendered homepage keeps `index,follow`; non-home SPA routes remain `noindex,nofollow`.

Search engine discovery and actual indexing are asynchronous and cannot be guaranteed. Search Console/Bing Webmaster submission is not performed in this pass because no authenticated owner account session is connected.

---
