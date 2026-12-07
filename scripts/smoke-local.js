// Run from the repository root against the dedicated local stack in .env.example.
require("dotenv").config({ quiet: true });
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { setTimeout: delay } = require("node:timers/promises");
const mongoose = require("mongoose");
const { CreateBucketCommand, HeadBucketCommand } = require("@aws-sdk/client-s3");
const s3 = require("../config/s3");
const Chunk = require("../models/Chunk");
const { searchKeywordChunks } = require("../services/keywordSearchService");

const checks = [];
async function check(name, run) {
  try {
    const evidence = await run();
    checks.push({ name, passed: true, ...evidence });
    return true;
  } catch (error) {
    // HTTP bodies, credentials and authorization headers do not belong in reports.
    checks.push({ name, passed: false, reason: error.safeReason || error.name });
    process.exitCode = 1;
    return false;
  }
}

async function run() {
  const env = process.env;
  assert.match(env.MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:\d+\/paperpilot_test(?:\?directConnection=true)?$/);
  assert.equal(env.AWS_ENDPOINT_URL_S3, "http://127.0.0.1:19007");
  assert.equal(env.AWS_S3_BUCKET, "paperpilot-test");
  assert.equal(env.REDIS_URL, "redis://127.0.0.1:16387");
  assert.equal(env.HOST, "127.0.0.1");
  const base = new URL("http://127.0.0.1");
  base.port = env.PORT || "5000";
  let token, documentId, userId;
  async function request(path, expected, body) {
    const form = body instanceof FormData;
    const response = await fetch(new URL(path, base), {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(180000),
      headers: {
        ...(token && { Authorization: "Bearer " + token }),
        ...(body && !form && { "Content-Type": "application/json" })
      },
      body: form ? body : JSON.stringify(body)
    });
    if (response.status !== expected) {
      const error = new Error();
      error.safeReason = "Expected HTTP " + expected + ", received " + response.status;
      throw error;
    }
    return response.json();
  }

  const email = randomUUID() + "@example.invalid";
  const password = randomUUID();
  await check("API liveness", () => request("/", 200).then(() => ({ http: 200 })));
  if (!await check("Register disposable user", async () => {
    const data = await request("/api/auth/register", 201, { name: "Smoke test", email, password });
    userId = data.user.id;
    assert.ok(userId);
    return { http: 201 };
  })) return;
  if (!await check("Login and load authenticated profile", async () => {
    ({ token } = await request("/api/auth/login", 200, { email, password }));
    assert.ok(token);
    assert.equal((await request("/api/auth/me", 200)).user._id, userId);
    return { http: 200 };
  })) return;
  if (!await check("Local S3 test bucket", async () => {
    const params = { Bucket: env.AWS_S3_BUCKET };
    try {
      await s3.send(new HeadBucketCommand(params));
    } catch (error) {
      if (error.$metadata?.httpStatusCode !== 404) throw error;
      await s3.send(new CreateBucketCommand(params));
    }
  })) return;
  if (!await check("Upload fixture and receive queue acknowledgement", async () => {
    const body = new FormData();
    body.set("file", new Blob([readFileSync("tests/fixtures/cabinet.pdf")], { type: "application/pdf" }), "cabinet.pdf");
    const data = await request("/api/documents", 202, body);
    assert.ok(data.jobId);
    documentId = data.document._id;
    assert.equal(data.document.status, "processing");
    return { http: 202 };
  })) return;
  const path = "/api/documents/" + documentId;
  if (!await check("Worker reached ready", async () => {
    const end = Date.now() + 180000;
    while (Date.now() < end) {
      const { document } = await request(path, 200);
      if (document.status === "ready") return { status: "ready" };
      if (document.status === "failed") throw Object.assign(new Error(), { safeReason: "Worker marked document failed" });
      await delay(1000);
    }
    throw Object.assign(new Error(), { safeReason: "Document still processing after 180 seconds" });
  })) return;
  await mongoose.connect(env.MONGO_URI);
  await check("Stored page, passage and embedding", async () => {
    const chunks = await Chunk.find({ userId, documentId }).lean();
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].pageNumber, 1);
    assert.match(chunks[0].text, /17 blue sensors/);
    assert.equal(chunks[0].embedding.length, 768);
    assert.ok(chunks[0].embedding.every(Number.isFinite));
    return { pages: 1, chunks: chunks.length, dimensions: chunks[0].embedding.length };
  });
  await check("Keyword retrieval supports the answer", async () => {
    const hits = await searchKeywordChunks("Aspen", userId, documentId);
    assert.match(hits[0]?.text || "", /17 blue sensors/);
    return { rank: 1 };
  });
  const question = "How many blue sensors are in cabinet Aspen?";
  await check("Semantic search", async () => {
    const { results } = await request(path + "/search", 200, { query: question });
    assert.match(results[0]?.text || "", /17 blue sensors/);
  });
  await check("Grounded question answering", async () => {
    const result = await request(path + "/ask", 200, { question });
    assert.match(result.answer, /17|seventeen/i);
    assert.ok(result.sources.some(source => source.pageNumber === 1));
  });
}

run().catch(error => {
  checks.push({ name: "Smoke runner", passed: false, reason: error.name });
  process.exitCode = 1;
}).finally(async () => {
  await mongoose.disconnect();
  s3.destroy();
  console.log(JSON.stringify({ checks }, null, 2));
});
