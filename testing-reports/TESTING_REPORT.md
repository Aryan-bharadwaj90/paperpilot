# Backend testing report

**7 December 2026. 47 Jest tests executed, 47 passed, 0 failed, 0 skipped.** The separate running-stack smoke sequence passed 8 checks and failed 2. These figures count different things.

| Suite | Passed | Dependencies and evidence |
|---|---:|---|
| Unit, core | 14 | Real JWT signing, cache key hashing and chunking. Stubbed fetch responses or ranked lists for provider adapters and rank fusion. |
| Unit, RAG orchestration | 4 | Stubbed retrieval, model, history and cache. Checks for cache bypass, abstention, prompt construction, provenance and failure behavior. |
| Integration, HTTP and persistence | 26 | Supertest drives Express. Real local MongoDB and Redis. Object storage is stubbed for deletion, the failure test rejects one Redis command deliberately, and the streaming test seeds a real Redis key. |
| Integration, queued processing | 3 | Real BullMQ worker, Redis and MongoDB. Controlled PDF extraction, storage and embedding responses isolate retries, final failure and replay. The test queue uses two attempts and a short backoff to exercise the same worker code. |

| Coverage over Node backend | Covered / total | Percent |
|---|---:|---:|
| Statements | 398 / 590 | 67.45% |
| Branches | 89 / 143 | 62.23% |
| Functions | 39 / 65 | 60.00% |
| Lines | 397 / 586 | 67.74% |

Coverage includes app and server entry points and every JavaScript module under config, controllers, middleware, models, queues, services, utils and workers, even modules that Jest never loaded. It excludes the Python service, test harnesses and separate smoke processes. Worker processor line coverage was 95.55%, RAG service 61.38% and vector service 29.41%. The uncovered live vector path warrants attention even with a green suite.

## Running-stack smoke test

The input was a one-page PDF containing the count and location of blue sensors. A fresh test account registered and logged in. The owner uploaded the PDF, received 202 and a job ID, and observed ready. The runner verified the stored passage, page 1 and one 768-dimensional vector. MongoDB keyword search put the answer-bearing passage first. The real S3 client exchanged bytes with Moto. The reranker independently ranked the relevant passage first out of two. A bounded direct generation request returned nonempty text from local Qwen.

Both /search and /ask returned HTTP 500. MongoDB reported SearchNotEnabled after Ollama produced the query vector. These are recorded failures. No live full RAG answer, generated-answer accuracy result, cloud S3 connectivity result or complete uncached SSE exchange was established. The suite's cached SSE exercise verifies event framing and source preservation.

## Reproduce and interpret

Start the two test services described in the README. Run `npm run test:unit`, `npm run test:integration` and `npm run test:coverage`. The tests use new database names and independent Redis keys and queues on each run. They retain local test data and never drop a database. Start the full development stack and run `npm run smoke:local` for the separate service checks. The smoke process returns exit code 1 on this standalone MongoDB configuration. [Jest results](test-results.json) · [Smoke checks](phase-1-smoke.json)

**Interview question. Why have unit, integration and smoke tests?** A unit test feeds two known rankings into RRF and asserts the exact score. A mock supplies the rankings so a model cannot change the outcome. An integration test puts a job into a real Redis queue, makes the first embedding attempt fail and asserts that MongoDB eventually records ready. A smoke test uploads actual PDF bytes through the running server. Each level can expose a different failure. Coverage tells you which code ran, while assertions determine what behavior was checked.

The GitHub Actions workflow starts MongoDB and Redis for pushes and pull requests and runs the coverage command. Its local command passed. Hosted CI has not been run or pushed from this checkout.
