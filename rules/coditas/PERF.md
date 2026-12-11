# Coditas-wide: Fast enough (PERF)

<!-- Hand-written from spec §7b. Starting budgets; `factory.config.yaml` can change them. -->

---
id: PERF-01
layers: [route, service, repo]
checker: perf
checkerKind: harness
where: 'spec §7b "Fast enough" [S8]'
---
A new API route answers with p95 under 300 ms at 20 requests per second, measured locally with autocannon.

---
id: PERF-02
layers: [page]
checker: perf
checkerKind: harness
where: 'spec §7b "Fast enough" [S8]'
---
A new page has a Largest Contentful Paint under 2.5 s on the mobile profile, measured with Lighthouse.
