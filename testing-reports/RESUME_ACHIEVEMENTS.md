# Resume achievements ranked for backend and SDE roles

**7 December 2026.** The first four are the recommended shortlist. They cover independent engineering skills and can be defended with local evidence. Keep the scope qualifiers when adapting them.

1. Validated a Node.js document API and worker with 47 passing automated tests and 67.74% backend line coverage by combining Jest unit tests with Supertest, MongoDB, Redis and BullMQ integration tests.
2. Verified recovery across three background-job scenarios by running real BullMQ jobs against isolated Redis and MongoDB and testing transient failure, exhausted retries and sequential replay without duplicate chunks.
3. Traced a real PDF upload from HTTP 202 to a searchable page with a 768-dimensional embedding by connecting S3-compatible storage, a BullMQ worker, Ollama and MongoDB in a local smoke test.
4. Measured 73.3% Hit@1 and 100% Hit@3 for MongoDB keyword retrieval across 30 questions on five authored PDFs by validating answer-bearing passages against the application's actual chunks.
5. Verified user-level request limiting at the ten-request boundary by testing a shared Redis quota across JSON and streaming routes and adding a 503 response when quota checks fail.
6. Verified page citations in streamed cache hits and expiration of stored answers by combining HTTP event assertions with real Redis reads and TTL tests.

**Evidence.** Options 1, 2, 5 and 6 are supported by the Jest results. Option 3 describes the successful ingestion and keyword steps of an 8/10 smoke run. Option 4 describes the keyword baseline on short authored fixtures. Generated-answer accuracy, load capacity, cache speedup, production AWS use and ranking improvements over vector search remain unmeasured. [Automated results](test-results.json) · [Live smoke results](phase-1-smoke.json) · [Evaluation methodology](RAG_EVALUATION_REPORT.md)
