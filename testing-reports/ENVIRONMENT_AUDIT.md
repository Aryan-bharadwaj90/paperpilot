# PaperPilot environment audit

**7 December 2026 · Windows 11 build 22631 · Node backend at baseline bc4f8fb.** The checkout started clean on main. Changes are on `engineering/phase-1-bringup`. The audit followed every application module, the Python requirements, the manifest and the lockfile. This checkout contains the API and worker. An HTTP client can exercise it without a separate web frontend.

## Installed software and service evidence

| Component | Role | Observed on this machine |
|---|---|---|
| Node.js / npm | Required for API, worker and tests | 24.4.0 / 11.4.2. Outside the restricted terminal PATH, available under Program Files. The initial locked install added 238 packages. Jest and Supertest were added afterward. |
| Python | Required for reranked Q&A | 3.13.1. Project virtual environment reuses installed PyTorch 2.11.0. Flask 3.1.3 and sentence-transformers 6.3.0 loaded the cached MiniLM model offline. |
| MongoDB | Required for auth, metadata, text queries and chunk storage | Windows Server 8.0.11 was already running on 27017. A second instance on 27027 uses its own data directory. CRUD, text search and persistence verified there. |
| MongoDB Vector Search | Required for semantic search and both question routes | Standalone test server returned error 31082, SearchNotEnabled. A search-enabled deployment and a queryable index are outstanding. |
| Docker Desktop | Local Redis provisioning | Installed 4.87.0, initially stopped. Started the desktop-linux engine 29.7.2. WSL docker-desktop distribution present. |
| Redis | Required by BullMQ, response cache and rate limiting | Docker had a Redis 7 image. A new container on 16387 runs Redis 7.4.12. The existing instance on 6379 was excluded from tests. |
| Ollama | Required for vectors and generated answers | Windows installation 0.40.12. Local models were present on C:. The saved override referenced an unavailable drive. Started a loopback-only process using the cached models without changing saved settings. |
| Object storage | Required for upload, worker reads and deletion | Moto 5.2.7 served the S3 API on 19007. Object round trip verified. AWS account, IAM permissions and bucket connectivity remain unverified. |
| Git | Development and CI | 2.45.2.windows.1 installation. A command-scoped safe.directory exception handled the workspace ownership difference. |
| Postman | Optional HTTP client | Installed Windows desktop app 11.99.0. Supertest and the smoke runner exercised the endpoints. |
| Grafana k6 | Optional for startup, required for the planned load experiment | Missing initially. Installed through winget and verified k6 2.4.0. The runner passed k6 inspect. |

The machine reported 16 logical processors and 16,476,839,936 bytes of physical memory. Root and scoped source scans, `git status`, per-user Windows installation records, model manifests, service commands and loopback protocol probes provided the evidence above. Checking executables on PATH alone initially missed Docker, Ollama and Postman.

## Request and data lifecycle

1. Registration normalizes the email via Mongoose and salts and hashes the password with bcrypt at cost 10. Login compares the hash and signs a JWT carrying the user ID for seven days. Protected routes verify the signature and reload the user without its password.
2. Multer accepts a single multipart PDF up to 10 MiB and writes a temporary file. The controller checks the file signature, uploads to object storage, writes an owner-scoped Document and enqueues a BullMQ job in Redis. The client receives HTTP 202. The API removes the temporary file after upload.
3. The worker downloads that object, extracts text with pdf-parse and releases the parser. Each page is sliced into 1,000-character windows with a 200-character overlap. Chunks retain user ID, document ID, chunk index and page. Ollama's /api/embed returns the vector. The worker replaces previous chunks for this document, updates status to ready, and returns stage timings in the job result.
4. One worker consumes one job at a time, with three total attempts and exponential backoff starting at five seconds. Preparing all embeddings before replacing existing chunks keeps an early model failure from deleting the previous set. Replacement and status update span several writes. Sequential replay was tested; concurrent replacement remains a limitation.
5. For /search, the query goes through the same embedding model. MongoDB searches 100 vector candidates for up to ten results, applying user and document filters inside the vector query. For /ask, MongoDB also searches its text index for up to ten hits. RRF combines the lists by chunk ID. A chunk at rank 1 in both lists scores 2/61. The top ten go to Python, which scores each question/passage pair. The top five form the LLM context.
6. The API stores one Conversation per user/document and associated Message records. It sends up to ten previous messages and labeled passages to Qwen. Sources carry page and chunk identifiers. Redis caches the result under user ID, document ID and the SHA-256 hash of the trimmed, lowercased question for 300 seconds. On a hit the API can return the answer without retrieval or inference. Streamed hits emit the saved answer in a single token event.
7. JSON and SSE question routes share a ten-requests-per-user, sixty-second Redis window. A limit breach returns 429. Redis limiter failure now returns 503. SSE can report a runtime failure inside an event after HTTP headers have been sent. An HTTP 200 alone cannot establish successful streamed completion.

## Configuration and changes

The baseline directly read PORT, MONGO_URI, JWT_SECRET, AWS_REGION and AWS_S3_BUCKET. The AWS SDK resolves credentials via its credential chain. No .env existed in this checkout. The local initializer uses exclusive file creation, random signing material and disposable S3 credentials. The example contains names and local endpoints only. Changes added HOST, REDIS_URL and AWS_ENDPOINT_URL_S3. Neither a cloud model key nor an AWS account was needed for this run.

Startup now waits for MongoDB before accepting HTTP or consuming jobs. Multer creates its uploads directory and uses unique temporary names. The worker's original completion log preceded the S3 download. Its timer now ends after the ready update, with separate download, extraction, chunking, embedding and replacement intervals. The stage total excludes queue wait and HTTP upload.

The first sandboxed npm install failed. Running npm ci with registry access succeeded. The first Ollama startup also failed because the configured drive was unavailable. The cached C: path fixed that process. A MinIO image pull was unavailable, so the local stack uses Moto. See the README for exact PowerShell commands. Fresh Windows installations can obtain Docker and Ollama from their publishers. Redis runs in Docker. [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/) · [Ollama for Windows](https://ollama.com/download/windows) · [Redis on Windows](https://redis.io/docs/latest/operate/oss_and_stack/install/install-stack/windows/) · [k6 installation](https://grafana.com/docs/k6/latest/set-up/install-k6/)

**Interview question. Why did a successful embedding call still lead to a 500?** Embedding generation and vector lookup are separate steps. Ollama returned 768 numbers. MongoDB then rejected the vector aggregation because the search service was unavailable. The API log identified the failing stage; changing the prompt would have had no effect.

## Phase handoff

| Phase | Files and commands | Outcome and lesson |
|---|---|---|
| 1 · Audit | README, .env.example, config, server and worker. Inspected tracked source, package lock, Git status, Windows installations, processes and loopback ports. Ran npm ci. | Runtime provider, ports and process boundaries established. A registered Windows application can be absent from a sandbox PATH. |
| 2 · Startup | scripts/init-local.js, scripts/smoke-local.js, tests/fixtures/cabinet.pdf. Started the local services, ran npm start, npm run worker and the smoke runner. | 8/10 checks passed. SearchNotEnabled resolves the distinction between model availability and retrieval availability. |
| 3 · Tests | jest.config.js, tests/unit and tests/integration. Ran npm test and all three scoped/coverage scripts. | 47/47 passed. A passing stubbed provider test and a passing real queue test establish different things. See TESTING_REPORT.md. |
| 4 · Cache | performance-testing/run-local.js cache mode. Verified runner syntax. | Fifteen miss/hit pairs specified. Execution awaits a working full stack and workload approval. No latency claim. |
| 5 · Retrieval | evaluation/corpus.json, evaluation/build_pdfs.py, five PDFs and retrieval runner. Built fixtures, rendered 40 pages and checked all 30 labels with pdf-parse and chunkText. | The independent keyword run found evidence first for 22/30 questions and within the top three for 30/30. The four-method comparison and answer grading are pending. See RAG_EVALUATION_REPORT.md. |
| 6 · Ingestion | workers/processDocument.js, ingestion runner and fixture builder. Generated five size classes and ran the smoke fixture plus worker integration tests. | The job reports full-attempt and stage times. The five-size benchmark awaits the smoke gate and approval. |
| 7 · Load | performance-testing/endpoints.js. Installed k6 with winget and ran k6 inspect. | Script configuration validated. No load or stress traffic generated. See PERFORMANCE_REPORT.md. |
| 8 · Security | Auth, upload and rate-limit middleware, controllers and tests. Reran unit, integration and coverage commands after fixes. | Tested ownership, JWT rejection, upload boundaries, failure handling and SSE framing. Remaining risks and boundaries are in SECURITY_REPORT.md. |
| 9 · CI | .github/workflows/test.yml, README and package scripts. Ran the coverage job's test command locally. | Workflow provisions MongoDB and Redis. Hosted execution awaits a push or PR. |
| 10 · Resume | testing-reports, machine-readable test results and smoke checks. Checked claims against the captured output. | Six evidence-backed options ranked, first four shortlisted. Performance and vector/hybrid accuracy achievements await actual measurements. |
