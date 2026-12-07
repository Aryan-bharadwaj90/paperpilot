const { randomUUID } = require("node:crypto");
const { Queue, QueueEvents, Worker } = require("bullmq");
const mongoose = require("mongoose");
const Document = require("../../models/Document");
const Chunk = require("../../models/Chunk");
const processDocument = require("../../workers/processDocument");
const { generateEmbedding } = require("../../services/embeddingService");
const { extractTextFromPDF } = require("../../services/pdfService");
jest.mock("../../services/embeddingService", () => ({ generateEmbedding: jest.fn() }));
jest.mock("../../services/pdfService", () => ({ extractTextFromPDF: jest.fn() }));
jest.mock("../../services/s3Service", () => ({
  downloadFileFromS3: async () => ({ transformToByteArray: async () => Buffer.from("fixture") })
}));

const id = randomUUID().replaceAll("-", "");
const name = "paperpilot-test-" + id;
const connection = { host: "127.0.0.1", port: 16387, db: 7 };
let queue, events, worker, doc;
const userId = new mongoose.Types.ObjectId();
jest.setTimeout(15000);

beforeAll(async () => {
  await mongoose.connect("mongodb://127.0.0.1:27027/paperpilot_worker_test_" + id, { serverSelectionTimeoutMS: 4000 });
  queue = new Queue(name, { connection });
  events = new QueueEvents(name, { connection });
  worker = new Worker(name, processDocument, { connection, concurrency: 1 });
  await Promise.all([worker.waitUntilReady(), events.waitUntilReady()]);
});
beforeEach(async () => {
  doc = await Document.create({ userId, fileName: "fixture.pdf" });
  generateEmbedding.mockReset().mockResolvedValue([0.5, 0.1]);
  extractTextFromPDF.mockReset().mockResolvedValue([{ num: 2, text: "A measured value." }]);
});
afterAll(async () => {
  await worker?.close();
  await events?.close();
  await queue?.close();
  await mongoose.disconnect();
});
function enqueue() {
  return queue.add("process-document", { documentId: doc.id, userId: userId.toString(), s3Key: "fixture" },
    { attempts: 2, backoff: { type: "fixed", delay: 20 } });
}
test("BullMQ retries a temporary embedding failure and persists a ready document", async () => {
  generateEmbedding.mockRejectedValueOnce(new Error("temporary model outage"));
  const job = await enqueue();
  const result = await job.waitUntilFinished(events, 8000);
  expect(result.totalChunks).toBe(1);
  expect(result.timings.workerMs).toBeGreaterThanOrEqual(result.timings.embedMs);
  expect((await queue.getJob(job.id)).attemptsMade).toBe(2);
  expect((await Document.findById(doc.id)).status).toBe("ready");
});
test("exhausted extraction attempts mark a document failed", async () => {
  extractTextFromPDF.mockResolvedValue([]);
  const job = await enqueue();
  await expect(job.waitUntilFinished(events, 8000)).rejects.toThrow("No text");
  expect((await Document.findById(doc.id)).status).toBe("failed");
  expect(await Chunk.countDocuments({ documentId: doc.id })).toBe(0);
});
test("a sequential replay replaces previous chunks", async () => {
  await (await enqueue()).waitUntilFinished(events, 8000);
  await (await enqueue()).waitUntilFinished(events, 8000);
  const chunks = await Chunk.find({ documentId: doc.id, userId });
  expect(chunks).toHaveLength(1);
  expect(chunks[0].chunkIndex).toBe(0);
  expect(chunks[0].pageNumber).toBe(2);
});
