# Performance report

**Status on 7 December 2026. No performance workload ran.** The running-stack smoke test still has two failures. A valid cache speedup, ingestion throughput or sustainable-load figure requires the agreed working baseline and approval for expensive runs. The timings logged by one smoke request are diagnostic only.

Use the isolated Windows stack in the README. The original environment had 16 logical processors and about 15.3 GiB of physical memory. Full RAG runs use the 768-dimensional nomic model, local Qwen 7B and the MiniLM reranker. Run one experiment at a time and record power settings, available memory, model warmth, software versions and background activity alongside results.

| Experiment | Prepared workload | Results |
|---|---|---|
| Cache | 15 distinct questions across five test PDFs. One verified miss followed by one hit per question. | Pending |
| Ingestion | Five text PDFs with 5, 10, 25, 50 and 100 pages. One worker with concurrency 1. | Pending |
| k6 | Separate health, listing, metadata, search, cached ask and uncached ask scenarios. | Pending |

## Cache

After the full smoke check passes, run `node performance-testing/run-local.js cache` with workload approval. It creates a new test account, ingests the authored fixtures, waits for index visibility and checks Redis for absence before the first question. It verifies the miss flag, a nonempty answer with sources, a live TTL, the second hit flag and identical answers and sources. Both timings use the same client clock from request dispatch through response body parsing. Pairs are spaced by 13 seconds to respect the shared ten-per-minute limit. Raw rows and aggregate mean, median and nearest-rank P95 go to a timestamped JSON report.

Reduction is 100 × (mean miss − mean hit) / mean miss. Speedup is mean miss / mean hit. A completed pair workload yields one hit in two requests by design. This ratio describes that workload alone. TTL expires entries after 300 seconds. Explicit invalidation would remove an entry earlier when source state changes. A hit avoids retrieval, reranking and generation, while JWT, ownership checks and HTTP still incur costs.

## Ingestion

Generate fixtures with `.\.venv\Scripts\python.exe evaluation/build_pdfs.py --ingestion` after installing reportlab and pymupdf. Then run `node performance-testing/run-local.js ingestion` against a fully verified isolated stack. The harness sends uploads in succession and starts observing each document as soon as it receives 202. It records upload response, BullMQ enqueue-to-start, download, extraction, chunking, embedding, replacement writes, full worker time and client-observed readiness. Readiness polling granularity is 250 ms plus HTTP overhead. The job result stores page, chunk and embedding counts. Pages per worker minute is 60,000 × pages / worker milliseconds. The harness reports attempt count. For retried jobs the recorded stage times describe the final successful attempt, and the queue interval can include retry backoff.

## Load

k6 2.4.0 successfully parsed the runner using `k6 inspect performance-testing/endpoints.js`. Once the stack is ready, use a disposable user and document. Set TEST_TOKEN and DOCUMENT_ID privately in the benchmark process. Warm the identical QUESTION once for cached-ask and verify the cache-hit flag before the run. Shorten or separately rewarm runs that could cross the 300-second TTL. Never point the script at a shared API. It accepts only a loopback base URL.

```powershell
$env:ENDPOINT='health'
$env:VUS='5'
$env:DURATION='30s'
k6 run --summary-export testing-reports/health-5vu.json performance-testing/endpoints.js
```

Run each endpoint separately at 5, 10, 25, 50 and 100 VUs, stopping on unacceptable errors or saturation. Confirm a candidate level over a longer sustained run. Pick and record a latency budget appropriate to each endpoint before testing. Treat unexpected failures or throttling as a failed sustainable-load trial. Each VU pauses one second between requests. For uncached-ask select VUS=1; the runner submits one generation per invocation. Sustained expensive or paid work needs separate approval.

Read request count and rate from http_reqs, successful-response percentiles from successful_latency, maximum VUs from vus and vus_max, throttling separately from unexpected_failure. For the overall non-200 fraction add throttled and unexpected fractions. Inspect Windows Performance Monitor for process CPU and working set, and Docker stats for service containers during a future run. No CPU or memory load samples were collected during this audit.

**Interview question. Why separate P95 and throughput by endpoint?** P95 is the time within which 95% of the measured responses finish. Throughput counts completions per second. A fast health check can hide a slow model request in a pooled average. Increasing virtual users explores contention; a stress test deliberately pushes beyond an acceptable operating point. A 429 measures policy enforcement and must be distinguished from a server error.
