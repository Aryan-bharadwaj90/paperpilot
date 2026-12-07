const { performance } = require("node:perf_hooks");
const Document = require("../models/Document");
const Chunk = require("../models/Chunk");
const { extractTextFromPDF } = require("../services/pdfService");
const chunkText = require("../utils/chunkText");
const { generateEmbedding } = require("../services/embeddingService");
const { downloadFileFromS3 } = require("../services/s3Service");

module.exports = async function processDocument(job) {
  const start = performance.now();
  const { documentId, userId, s3Key } = job.data;
  const owner = { _id: documentId, userId };
  const timings = {};
  try {
    const update = await Document.updateOne(owner, { status: "processing" });
    if (!update.matchedCount) throw new Error("Document no longer exists");
    let stage = performance.now();
    const stream = await downloadFileFromS3(s3Key);
    const bytes = await stream.transformToByteArray();
    timings.downloadMs = performance.now() - stage;

    stage = performance.now();
    const pages = await extractTextFromPDF(Buffer.from(bytes));
    timings.extractMs = performance.now() - stage;
    stage = performance.now();
    const chunks = chunkText(pages);
    timings.chunkMs = performance.now() - stage;
    if (!chunks.length) throw new Error("No text could be extracted from PDF");

    stage = performance.now();
    const records = [];
    for (const [chunkIndex, chunk] of chunks.entries()) {
      const embedding = await generateEmbedding(chunk.text);
      records.push({ ...chunk, documentId, userId, chunkIndex, embedding });
    }
    timings.embedMs = performance.now() - stage;

    stage = performance.now();
    await Chunk.deleteMany({ documentId, userId });
    await Chunk.insertMany(records);
    timings.replaceChunksMs = performance.now() - stage;
    const ready = await Document.updateOne(owner, { status: "ready" });
    if (!ready.matchedCount) {
      await Chunk.deleteMany({ documentId, userId });
      throw new Error("Document deleted during processing");
    }
    timings.workerMs = performance.now() - start;
    return { documentId, totalPages: pages.length, totalChunks: chunks.length, embeddingsStored: records.length, timings };
  } catch (error) {
    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts || 1);
    await Document.updateOne(owner, { status: lastAttempt ? "failed" : "processing" });
    throw error;
  }
};
