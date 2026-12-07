// Run ONE experiment per invocation, from the repository root.
require("dotenv").config({ quiet: true });
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const { setTimeout: delay } = require("node:timers/promises");
const mongoose = require("mongoose");
const corpus = require("../evaluation/corpus.json");
const { evidenceRanks, retrievalQuality } = require("../evaluation/relevance");
const { generateRagCacheKey } = require("../utils/cacheKey");
const { searchSimilarChunks } = require("../services/vectorSearchService");
const { searchKeywordChunks } = require("../services/keywordSearchService");
const { rerankChunks } = require("../services/rerankerService");
const { hybridSearch } = require("../services/hybridSearchService");

const mode = process.argv[2];
const rows = [];
const report = { mode, started: new Date().toISOString(), completed: false, rows };
const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
function latency(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return { meanMs: mean(sorted), medianMs: (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2,
    p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1] };
}
let base, token, userId, redis, queue;
async function call(path, body) {
  const form = body instanceof FormData;
  const start = performance.now();
  const res = await fetch(base + path, {
    method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(300000),
    headers: { ...(token && { Authorization: "Bearer " + token }), ...(body && !form && { "Content-Type": "application/json" }) },
    body: form ? body : JSON.stringify(body)
  });
  const data = await res.json();
  const ms = performance.now() - start;
  if (!res.ok) throw new Error("HTTP " + res.status + " on " + path);
  return { data, ms };
}
async function upload(file, id) {
  const form = new FormData();
  form.set("file", new Blob([readFileSync(file)], { type: "application/pdf" }), id + ".pdf");
  const start = performance.now();
  const { data, ms } = await call("/api/documents", form);
  return { id: data.document._id, jobId: data.jobId, start, uploadMs: ms };
}
async function ready(item) {
  while (performance.now() - item.start < 1800000) {
    const { data } = await call("/api/documents/" + item.id);
    if (data.document.status === "ready") return performance.now() - item.start;
    if (data.document.status === "failed") throw new Error("Document processing failed");
    await delay(250);
  }
  throw new Error("Document readiness timed out");
}
async function ingestion() {
  const counts = [5, 10, 25, 50, 100];
  const pending = [];
  // Start each readiness observer at upload acknowledgement, including queue time.
  for (const pages of counts) {
    const item = await upload(".local/ingestion/" + pages + ".pdf", String(pages));
    pending.push(ready(item).then(async endToEndMs => {
      const until = Date.now() + 5000;
      let job;
      do {
        job = await queue.getJob(item.jobId);
        if (job?.finishedOn) break;
        await delay(50);
      } while (Date.now() < until);
      assert.ok(job?.finishedOn && job.returnvalue);
      const { timings, totalPages, totalChunks, embeddingsStored } = job.returnvalue;
      assert.equal(totalPages, pages);
      assert.equal(embeddingsStored, totalChunks);
      rows.push({ pages, totalChunks, embeddingsStored, uploadMs: item.uploadMs, endToEndMs,
        queueMs: job.processedOn - job.timestamp, attempts: job.attemptsMade, ...timings,
        pagesPerWorkerMinute: pages * 60000 / timings.workerMs });
    }).catch(error => ({ error })));
  }
  const results = await Promise.all(pending);
  const failure = results.find(result => result?.error);
  if (failure) throw failure.error;
  rows.sort((a, b) => a.pages - b.pages);
}
async function cache(docs) {
  for (const doc of corpus) {
    for (const q of doc.questions.slice(0, 3)) {
      const id = docs.get(doc.id);
      const key = generateRagCacheKey(userId, id, q.question);
      assert.equal(await redis.exists(key), 0);
      const path = "/api/documents/" + id + "/ask";
      const miss = await call(path, { question: q.question });
      assert.equal(miss.data.cached, false);
      assert.ok(miss.data.answer?.trim() && miss.data.sources?.length);
      assert.ok(await redis.ttl(key) > 0);
      const hit = await call(path, { question: q.question });
      assert.equal(hit.data.cached, true);
      assert.equal(hit.data.answer, miss.data.answer);
      assert.deepEqual(hit.data.sources, miss.data.sources);
      rows.push({ query: q.id, missMs: miss.ms, hitMs: hit.ms, consistent: true });
      await delay(13000);
    }
  }
  const miss = latency(rows.map(r => r.missMs)), hit = latency(rows.map(r => r.hitMs));
  report.summary = { miss, hit, reductionPct: 100 * (miss.meanMs - hit.meanMs) / miss.meanMs,
    speedup: miss.meanMs / hit.meanMs, hits: rows.length, requests: rows.length * 2, hitRatio: rows.length / (2 * rows.length) };
}
async function retrieval(docs) {
  const methods = { vector: searchSimilarChunks, keyword: searchKeywordChunks, hybrid: hybridSearch,
    reranked: async (q, u, d) => rerankChunks(q, await hybridSearch(q, u, d)) };
  const names = Object.keys(methods);
  let index = 0;
  for (const doc of corpus) for (const query of doc.questions) {
    const id = docs.get(doc.id);
    for (let j = 0; j < names.length; j++) {
      const method = names[(index + j) % names.length];
      const start = performance.now();
      const hits = await methods[method](query.question, userId, id);
      const ms = performance.now() - start;
      const ranks = evidenceRanks(hits, query, userId, id);
      rows.push({ query: query.id, method, ms, ranks, returnedChunks: hits.map(h => h.chunkIndex) });
    }
    index++;
  }
  report.summary = {};
  for (const name of names) {
    const sample = rows.filter(r => r.method === name);
    report.summary[name] = { ...retrievalQuality(sample), ...latency(sample.map(r => r.ms)) };
  }
  report.hit5DeltaPercentagePoints = 100 * (report.summary.reranked.hit5 - report.summary.vector.hit5);
}
async function main() {
  assert.ok(["cache", "retrieval", "ingestion"].includes(mode), "Choose cache, retrieval or ingestion");
  assert.equal(process.env.HOST, "127.0.0.1");
  assert.match(process.env.MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:\d+\/paperpilot_test(?:\?directConnection=true)?$/);
  assert.equal(process.env.REDIS_URL, "redis://127.0.0.1:16387");
  assert.equal(process.env.AWS_ENDPOINT_URL_S3, "http://127.0.0.1:19007");
  assert.equal(process.env.AWS_S3_BUCKET, "paperpilot-test");
  const port = Number(process.env.PORT || 5000);
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
  base = "http://127.0.0.1:" + port;
  redis = require("../config/redis");
  queue = require("../queues/documentQueue");
  await mongoose.connect(process.env.MONGO_URI);
  if (mode !== "ingestion") {
    const indexes = await mongoose.connection.collection("chunks").listSearchIndexes("vector_index").toArray();
    assert.ok(indexes.some(i => i.queryable), "vector_index must be queryable");
  }
  const email = randomUUID() + "@example.invalid", password = randomUUID();
  await call("/api/auth/register", { name: "Local benchmark", email, password });
  const login = (await call("/api/auth/login", { email, password })).data;
  token = login.token;
  userId = login.user.id;
  if (mode === "ingestion") await ingestion();
  else {
    const docs = new Map();
    for (const doc of corpus) {
      const item = await upload("evaluation/pdfs/" + doc.id + ".pdf", doc.id);
      await ready(item);
      docs.set(doc.id, item.id);
    }
    // Atlas indexes update asynchronously. Wait for every ingested chunk to be visible.
    for (const id of docs.values()) {
      const end = Date.now() + 120000;
      let visible = false;
      do {
        const found = await searchSimilarChunks("document", userId, id);
        visible = new Set(found.map(h => h.chunkIndex)).size === 8;
        if (!visible) await delay(1000);
      } while (!visible && Date.now() < end);
      assert.ok(visible, "Vector index did not catch up with ingestion");
    }
    if (mode === "cache") await cache(docs);
    else await retrieval(docs);
  }
  report.completed = true;
}
main().catch(error => {
  report.failure = { type: error.name, code: error.codeName || error.code };
  console.error("Experiment incomplete:", error.name, error.codeName || "");
  process.exitCode = 1;
}).finally(async () => {
  if (["cache", "retrieval", "ingestion"].includes(mode)) {
    const file = "testing-reports/" + mode + "-" + Date.now() + ".json";
    writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
    console.log(file);
  }
  await queue?.close();
  redis?.disconnect();
  await mongoose.disconnect();
});
