# PaperPilot

## AI Document Research Assistant

PaperPilot is an AI-powered document research assistant that allows users to upload PDF documents and ask questions about their contents. It uses Retrieval-Augmented Generation (RAG) to retrieve relevant document sections and generate grounded answers with page-referenced sources.

## Features

- PDF document upload and processing
- RAG-based question answering
- MongoDB Atlas Vector Search for semantic retrieval
- Keyword search for lexical matching
- Hybrid retrieval using Reciprocal Rank Fusion (RRF)
- Cross-Encoder reranking for improved context selection
- Page-aware document chunking
- Local embeddings using Ollama
- Local LLM inference using Ollama
- Asynchronous document processing with BullMQ
- Redis-backed response caching
- Server-Sent Events (SSE) for streaming responses
- AWS S3 object storage for uploaded PDFs
- JWT-based authentication
- User-level document authorization
- Redis-backed rate limiting
- PDF file type and size validation
- Conversation history for document-based questions

## Architecture

```mermaid
flowchart TD
    Client -->|Bearer JWT and PDF| API[Express API]
    API -->|PDF bytes| Store[S3 object storage]
    API -->|owner and processing status| DB[(MongoDB)]
    API -->|enqueue and return HTTP 202| Queue[BullMQ in Redis]
    Queue --> Worker[Document worker]
    Store -->|download| Worker
    Worker --> Pages[Extract pages and chunk text]
    Pages --> Embed[Ollama nomic-embed-text]
    Embed -->|vectors with page and owner| DB
    Client -->|question| Ask[Owner check and rate limit]
    Ask --> Cache{Redis answer cache}
    Cache -->|hit| Reply[JSON or SSE with sources]
    Cache -->|miss| Retrieve[Vector search and keyword search]
    DB --> Retrieve
    Retrieve --> Fuse[RRF top 10]
    Fuse --> Rank[Python MiniLM reranker]
    Rank -->|top 5 passages and history| LLM[Ollama qwen2.5:7b]
    LLM --> Reply
    LLM -->|save messages and cache answer| CacheWrite[MongoDB and Redis]
```

An upload returns **202 Accepted** once the file is in object storage, its metadata is in MongoDB and the job is queued. Poll the document until its status becomes `ready` or `failed`. One worker handles one job at a time. Each job embeds its chunks sequentially.

The semantic search endpoint runs vector retrieval. The question endpoints also run keyword retrieval, combine ranks and rerank candidates. Both search branches filter by user and document. The Python service scores each question/passage pair. The Node service sends the top five passages and up to ten previous messages to local Qwen. SSE sends `token` events followed by a `complete` event with sources. The Google SDK is present in the dependency list. The active inference calls go to Ollama.

## Run on Windows

Run these commands from the directory containing `package.json`. The configurations below target loopback services and disposable data. The pre-existing Windows MongoDB service uses port 27017. This setup starts a separate process on 27027.

```powershell
npm.cmd ci
node scripts/init-local.js
py -3.13 -m venv --system-site-packages .venv
.\.venv\Scripts\python.exe -m pip install -r reranker/requirements.txt "moto[server]>=5,<6"
New-Item -ItemType Directory -Force .local\mongodb | Out-Null
docker desktop start
docker --context desktop-linux run -d --name paperpilot-audit-redis-1207 -p 127.0.0.1:16387:6379 redis:7
```

On a repeat visit, use `docker --context desktop-linux start paperpilot-audit-redis-1207` for the existing container. The initializer creates a private `.env` only on first setup. It generates a JWT signing secret and credentials for the local object-store emulator. AWS deployments use the SDK credential chain and the configured AWS region and bucket.

Start each long-running process in its own PowerShell terminal. Skip instances already running.

| Process | Command | Local endpoint |
|---|---|---|
| Test database | `mongod --bind_ip 127.0.0.1 --port 27027 --dbpath .local\mongodb --logpath .local\mongod.log` | 27027 |
| Object storage | `.\.venv\Scripts\moto_server.exe -H 127.0.0.1 -p 19007` | 19007 |
| Embeddings and generation | `ollama serve` | 11434 |
| Reranker | `.\.venv\Scripts\python.exe reranker\reranker.py` | 8000 |
| API | `npm.cmd start` | 5000 |
| Document worker | `npm.cmd run worker` | BullMQ queue `document-processing` |

On the audited machine, Ollama's saved models path pointed to an unavailable drive. Before starting Ollama, set `$env:OLLAMA_MODELS = Join-Path $env:USERPROFILE '.ollama\models'` and `$env:OLLAMA_HOST = '127.0.0.1:11434'` in that terminal. Both model tags already exist there. For a fresh install, `ollama pull nomic-embed-text` and `ollama pull qwen2.5:7b` download the models. The Python service loads `cross-encoder/ms-marco-MiniLM-L6-v2`; set `$env:HF_HUB_OFFLINE='1'` when using a complete local cache.

### Enable semantic retrieval

Use a dedicated search-enabled local deployment with its own loopback port and the database `paperpilot_test`. Update the private `MONGO_URI` in both processes and restart them. In the `chunks` collection, create a **vectorSearch** index named **vector_index** using the definition in `config/vector-index.json`. The fixture embedding has 768 dimensions. The definition uses cosine similarity and indexes both owner and document IDs for filtering. Wait until the index is queryable. The ordinary MongoDB text index comes from the Mongoose chunk schema. [MongoDB local deployment instructions](https://www.mongodb.com/docs/atlas/cli/current/atlas-cli-deploy-local/)

For a future local Atlas setup, start Docker Desktop, install the Atlas CLI using the linked MongoDB guide and run `atlas local setup`. Select a free local port. From the repository directory, connect mongosh to that deployment's `paperpilot_test` database. Run the following there after the API has created the chunks collection. The local Atlas image was deferred during the audit.

```javascript
db.runCommand({
  createSearchIndexes: "chunks",
  indexes: [{
    name: "vector_index",
    type: "vectorSearch",
    definition: JSON.parse(require("fs").readFileSync("config/vector-index.json", "utf8"))
  }]
})
db.chunks.aggregate([{ $listSearchIndexes: { name: "vector_index" } }]).toArray()
```

## HTTP API

| Method and path | Input | Result |
|---|---|---|
| GET / | None | Process liveness |
| POST /api/auth/register | JSON name, email, password | 201 and account metadata |
| POST /api/auth/login | JSON email, password | Signed JWT |
| GET /api/auth/me | Bearer token | Current user |
| POST /api/documents | Bearer token, multipart field `file` | 202, document and job ID |
| GET /api/documents | Bearer token | Owned documents |
| GET /api/documents/:id | Bearer token | Owned metadata and status |
| DELETE /api/documents/:id | Bearer token | Delete the owned document and associated records |
| POST /api/documents/:id/search | Bearer token, JSON `query` | Vector matches |
| POST /api/documents/:id/ask | Bearer token, JSON `question` | Answer, conversation ID and sources |
| POST /api/documents/:id/ask/stream | Same as ask | SSE token, completion or error events |

## Verification on 7 December 2026

**47 automated tests passed, 0 failed.** The 18 unit tests isolate individual modules. The 29 integration tests use real local MongoDB and Redis, with explicit service substitutions for selected scenarios. Line coverage was **67.74%** across the Node backend. A separate live smoke run passed **8 of 10** checks. Upload, queued ingestion, stored embeddings and keyword search succeeded. Semantic search and Q&A returned HTTP 500 because the local MongoDB server reported `SearchNotEnabled`. The Atlas Local image download was deferred. The independent MongoDB keyword evaluation found the supporting passage first on 22/30 questions and within the top three on 30/30 across five authored PDFs. Vector and hybrid scores and performance measurements are pending.

```powershell
npm.cmd run test:unit
npm.cmd run test:integration
npm.cmd test
npm.cmd run test:coverage
npm.cmd run smoke:local
node evaluation/keyword-baseline.js
```

The unit suite runs on its own. Integration and coverage require MongoDB on 27027 and Redis on 16387. The smoke runner needs the full stack and creates a new disposable account, a bucket if missing, and a one-page fixture document. It exits nonzero on a failed check. GitHub Actions provisions its own database and Redis services.

See the [environment and startup audit](testing-reports/ENVIRONMENT_AUDIT.md), [test results](testing-reports/TESTING_REPORT.md), [security findings](testing-reports/SECURITY_REPORT.md), [benchmark methodology](testing-reports/PERFORMANCE_REPORT.md), [retrieval evaluation](testing-reports/RAG_EVALUATION_REPORT.md) and [resume evidence](testing-reports/RESUME_ACHIEVEMENTS.md).
