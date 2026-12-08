# PaperPilot

**AI-powered document research assistant | Hybrid RAG · Asynchronous processing · Evidence-based evaluation**

![Node.js](https://img.shields.io/badge/Node.js-Backend-339933?logo=node.js&logoColor=white) ![Express](https://img.shields.io/badge/Express-REST_API-000000?logo=express) ![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-47A248?logo=mongodb&logoColor=white) ![Redis](https://img.shields.io/badge/Redis-Cache-DC382D?logo=redis&logoColor=white) ![Python](https://img.shields.io/badge/Python-Reranker-3776AB?logo=python&logoColor=white) ![Jest](https://img.shields.io/badge/Jest-115%2B_verified_tests-C21325?logo=jest&logoColor=white)

PaperPilot lets authenticated users upload PDFs, search their contents and ask document-grounded questions with page-referenced sources. It combines semantic and lexical retrieval, reciprocal rank fusion (RRF), and cross-encoder reranking, with local model inference through Ollama.

## Highlights

| Retrieval quality | Cache performance | API load test | Automated testing |
|:---:|:---:|:---:|:---:|
| **90% Hit@1** | **99.49% latency reduction** | **500/500 successful** | **115 verified passing tests** |
| **100% Hit@5** | **16.60 s → 84.59 ms** | **19.58 requests/s peak** | **9 passing suites** |

These are measured development benchmarks, not production guarantees. See [Evaluation](#evaluation-and-performance) for scope and limitations.

## Features

- JWT authentication and user-scoped document access
- PDF upload to AWS S3; asynchronous processing using BullMQ and Redis
- Page-aware text extraction, chunking and 768-dimensional embeddings
- MongoDB Atlas Vector Search and MongoDB native text search
- RRF hybrid retrieval and MiniLM cross-encoder reranking
- Qwen answer generation, conversation history and page-referenced sources
- Server-Sent Events (SSE) for streaming answers
- Redis answer caching and atomic Lua-based per-user rate limiting
- Automated unit tests, HTTP integration tests and repeatable benchmark scripts

## System architecture

```mermaid
flowchart LR
    C[Client / API consumer] --> A[Express REST API]
    A --> AUTH[JWT and ownership checks]
    AUTH --> D[(MongoDB Atlas)]
    AUTH --> S[(AWS S3)]
    AUTH --> R[(Redis)]
    AUTH --> Q[BullMQ queue]
    Q --> W[Document worker]
    S --> W
    W --> P[PDF extraction and chunking]
    P --> E[Ollama embeddings]
    E --> D
    AUTH --> G[RAG orchestration]
    G <--> D
    G <--> R
    G --> X[Flask MiniLM reranker]
    G --> L[Ollama Qwen LLM]
    G --> C
```

### PDF ingestion

```mermaid
sequenceDiagram
    participant C as Client
    participant A as Express API
    participant S as AWS S3
    participant D as MongoDB
    participant Q as BullMQ
    participant W as Worker
    participant O as Ollama
    C->>A: POST PDF with JWT
    A->>S: Upload object
    A->>D: Create processing record
    A->>Q: Enqueue document job
    A-->>C: 202 Accepted
    Q->>W: Process job
    W->>S: Download PDF
    W->>W: Extract text and split into chunks
    W->>O: Generate embeddings
    W->>D: Persist chunks and status
    C->>A: GET document status
    A-->>C: Ready / processing / failed
```

### Retrieval and answer generation

```mermaid
flowchart TD
    Q[Question] --> A[Authenticate and authorize]
    A --> C{Cached answer?}
    C -->|Hit| H[Return cached answer and sources]
    C -->|Miss| V[Vector search]
    C -->|Miss| K[Native keyword search]
    V --> F[RRF: merge and rank candidates]
    K --> F
    F --> R[MiniLM cross-encoder reranking]
    R --> T[Top 5 chunks]
    T --> P[Context and conversation history]
    P --> L[Qwen 2.5 7B]
    L --> S[Persist messages and cache response]
    S --> O[Answer with page references / SSE]
```

RRF combines ranked lists using `score(d) = sum(1 / (60 + rank(d)))`. The cross-encoder then scores query–chunk pairs jointly. The `/search` endpoint uses vector retrieval; `/ask` uses the hybrid and reranking pipeline.

## Evaluation and performance

### Retrieval quality

50 evidence-labeled questions across five PDFs (132 pages); 200 measured retrieval executions across four methods. Each method was warmed up before measurement. Latencies below are retrieval-service timings, not full HTTP or generation latency.

| Method | Hit@1 | Hit@3 | Hit@5 | MRR | Recall@5 | Mean latency | P95 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Vector | 80% | 98% | 100% | 0.887 | 99% | 73.29 ms | 116.40 ms |
| Keyword | 80% | 88% | 98% | 0.858 | 96% | 42.57 ms | 51.06 ms |
| Hybrid RRF | 86% | 98% | 98% | 0.913 | 97% | 71.73 ms | 113.89 ms |
| **Hybrid + reranking** | **90%** | **98%** | **100%** | **0.945** | **99%** | 327.82 ms | 498.00 ms |

```text
Hit@1 (higher is better)
Vector          ████████████████░░░░  80%
Keyword         ████████████████░░░░  80%
Hybrid RRF      █████████████████░░░  86%
Hybrid+rerank   ██████████████████░░  90%
```

Reranking improved first-result retrieval by 10 percentage points over vector search, at the cost of additional latency. Hit@K measures whether at least one labeled relevant chunk appears among the first K results; MRR measures the reciprocal rank of the first relevant result. Evidence labels are preliminary and do not establish answer accuracy or generalization.

### Redis caching

Five paired `/ask` requests across five documents, with verified cache misses followed by identical cache hits. Answers and sources matched in all five pairs.

| Metric | Cache miss | Cache hit |
|---|---:|---:|
| Mean API latency | 16,602.00 ms | 84.59 ms |
| P95 API latency | 31,585.75 ms | 85.57 ms |

**99.49% reduction in mean repeated-query latency (196.25× ratio of means).** This is end-to-end API latency, not isolated Redis latency. The small sample is not a production latency guarantee.

### Concurrent search load test

100 requests per stage, one authenticated benchmark account, closed-loop concurrency, `/api/documents/:id/search` only.

| Concurrency | Success | Throughput (req/s) | Mean latency | P95 latency |
|---:|---:|---:|---:|---:|
| 1 | 100/100 | 1.06 | 947 ms | 971 ms |
| 5 | 100/100 | 5.08 | 967 ms | 953 ms |
| 10 | 100/100 | 9.12 | 1,067 ms | 1,605 ms |
| 20 | 100/100 | 12.93 | 1,370 ms | 2,522 ms |
| 50 | 100/100 | 19.58 | 2,004 ms | 2,644 ms |

```text
Throughput (requests/s)
 1 concurrent    █                     1.06
 5 concurrent    █████                 5.08
10 concurrent    █████████             9.12
20 concurrent    █████████████        12.93
50 concurrent    ████████████████████ 19.58
```

All 500 requests succeeded. This short experiment does not establish sustainable capacity, concurrent LLM generation performance, or support for 50 distinct production users.

## Technology stack

| Layer | Technology |
|---|---|
| HTTP API | Node.js, Express, Multer, JWT, bcrypt |
| Database | MongoDB Atlas, Mongoose, Atlas Vector Search |
| Background jobs | BullMQ, Redis |
| Object storage | AWS S3 |
| Embeddings | Ollama `nomic-embed-text` |
| Answer generation | Ollama `qwen2.5:7b` |
| Reranking | Flask, Sentence Transformers `cross-encoder/ms-marco-MiniLM-L6-v2` |
| Testing | Jest, Supertest, Node.js benchmark scripts |

## Local setup

Prerequisites: a compatible Node.js runtime (Node 22 recommended), Python, Docker or Redis, Ollama, MongoDB Atlas with vector search, and an AWS S3 bucket with appropriate IAM permissions.

```bash
git clone https://github.com/Aryan-bharadwaj90/paperpilot.git
cd paperpilot
npm ci
```

Create a local `.env` (never commit credentials):

```dotenv
PORT=5000
MONGO_URI=mongodb+srv://<username>:<password>@<cluster>/<database>
JWT_SECRET=<strong-random-secret>
AWS_REGION=ap-south-1
AWS_S3_BUCKET=<your-bucket>
AWS_ACCESS_KEY_ID=<your-access-key>
AWS_SECRET_ACCESS_KEY=<your-secret-key>
```

Use the AWS credential provider chain where possible. Ensure your Atlas network access and IAM permissions are configured securely.

Start Redis (reuse an existing instance on port 6379 if already running):

```bash
docker run -d --name paperpilot-redis -p 127.0.0.1:6379:6379 redis:7
```

Pull the local models and ensure Ollama is running:

```bash
ollama pull nomic-embed-text
ollama pull qwen2.5:7b
```

Create an Atlas Vector Search index named `vector_index` on the `chunks` collection using the following definition:

```json
{
  "fields": [
    {"type": "vector", "path": "embedding", "numDimensions": 768, "similarity": "cosine"},
    {"type": "filter", "path": "userId"},
    {"type": "filter", "path": "documentId"}
  ]
}
```

The Chunk schema also defines a native text index on `text`.

Start the reranker in a Python environment with Flask and Sentence Transformers installed:

```bash
python -m pip install flask sentence-transformers
python reranker/reranker.py
```

Ensure the `uploads/` directory exists. Start the API and worker in separate terminals:

```bash
npm run dev
```

```bash
node workers/documentWorker.js
```

The API defaults to `http://localhost:5000`, Redis to port 6379, Ollama to 11434, and the reranker to 8000.

## API reference

All document endpoints and `/api/auth/me` require `Authorization: Bearer <token>`.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/` | API health response |
| POST | `/api/auth/register` | Register a user |
| POST | `/api/auth/login` | Obtain JWT |
| GET | `/api/auth/me` | Get authenticated profile |
| POST | `/api/documents` | Upload PDF (`multipart/form-data`, field `file`) |
| GET | `/api/documents` | List owned documents |
| GET | `/api/documents/:id` | Get document and processing status |
| DELETE | `/api/documents/:id` | Delete document and associated records |
| POST | `/api/documents/:id/search` | Vector search (`query`) |
| POST | `/api/documents/:id/ask` | Answer a question (`question`) |
| POST | `/api/documents/:id/ask/stream` | Stream answer events (`question`) |

## Testing

Last verified report: **115 passing tests across 9 suites**, with 54.62% line coverage, 60.15% branch coverage, 70.76% function coverage, and 54.62% statement coverage. Further validation regression tests were subsequently added locally; rerun the suite for the current totals.

```bash
npm run test:unit
npm run test:integration
npm run test:coverage
```

The integration suite requires local Redis and a dedicated MongoDB test instance. Never run destructive test cleanup against production or Atlas data.

```bash
docker run -d --name paperpilot-test-mongo -p 127.0.0.1:27028:27017 mongo:8
```

Create `.env.test` with local-only values:

```dotenv
NODE_ENV=test
MONGO_URI=mongodb://127.0.0.1:27028/paperpilot_test
JWT_SECRET=paperpilot-local-test-secret-not-for-production
```

Tests cover authentication, ownership isolation, document HTTP APIs, retrieval metrics, RRF, reranker response mapping, real Redis expiration and concurrent rate limiting. Cloud storage, queue submission and AI services are mocked in document HTTP tests. Coverage does not imply correctness of all execution paths.

## Reproduce the benchmarks

The evaluation scripts require a running API, configured retrieval dependencies and a labeled dataset referencing documents owned by the benchmark account. The original benchmark PDFs and database IDs are environment-specific; upload your own documents and regenerate labels before running against a fresh database.

Configure local environment variables `BENCHMARK_BASE_URL`, `BENCHMARK_EMAIL`, `BENCHMARK_PASSWORD`, and `BENCHMARK_DOCUMENT_ID` where required. Use a dedicated test account.

```bash
node evaluation/benchmark.js
node evaluation/compareRetrieval.js
node evaluation/benchmarkCache.js
node evaluation/loadTest.js
```

Review and sanitize generated reports before committing them. Do not publish private PDFs, credentials, JWTs or private document contents.

## Known limitations

- Retrieval evaluation is based on a small, evidence-labeled document set; answer factuality has not been independently scored.
- Scanned or image-only PDFs may fail without OCR.
- Question-only cache keys do not capture changes in conversational context.
- Short load tests do not establish production capacity or sustained performance.
- Full RAG orchestration, worker coverage, robust PDF content validation, queue-failure recovery and CI verification remain areas for improvement.

---

Built by [Aryan Bharadwaj](https://github.com/Aryan-bharadwaj90) as a backend engineering and applied AI project.
