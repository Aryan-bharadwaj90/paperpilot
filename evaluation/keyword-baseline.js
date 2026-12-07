const { randomUUID } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Chunk = require("../models/Chunk");
const { extractTextFromPDF } = require("../services/pdfService");
const chunkText = require("../utils/chunkText");
const { searchKeywordChunks } = require("../services/keywordSearchService");
const { evidenceRanks, retrievalQuality } = require("./relevance");
const corpus = require("./corpus.json");

async function main() {
  const db = "paperpilot_keyword_test_" + randomUUID().replaceAll("-", "");
  await mongoose.connect("mongodb://127.0.0.1:27027/" + db, { serverSelectionTimeoutMS: 5000 });
  await Chunk.init();
  const userId = new mongoose.Types.ObjectId();
  const rows = [];
  let chunkCount = 0;
  for (const doc of corpus) {
    const documentId = new mongoose.Types.ObjectId();
    const pages = await extractTextFromPDF(readFileSync("evaluation/pdfs/" + doc.id + ".pdf"));
    const chunks = chunkText(pages).map((chunk, chunkIndex) => ({ ...chunk, chunkIndex, userId, documentId }));
    // Index the actual lexical fields only. Keyword retrieval never reads an embedding.
    await Chunk.collection.insertMany(chunks);
    chunkCount += chunks.length;
    for (const query of doc.questions) {
      assert.ok(evidenceRanks(chunks, query, userId, documentId).every(Boolean), query.id);
      const hits = await searchKeywordChunks(query.question, userId, documentId);
      rows.push({ query: query.id, ranks: evidenceRanks(hits, query, userId, documentId),
        returnedChunks: hits.map(hit => hit.chunkIndex) });
    }
  }
  const report = { method: "MongoDB keyword", documents: corpus.length, chunkCount, queries: rows.length,
    summary: retrievalQuality(rows), rows };
  writeFileSync("testing-reports/keyword-baseline.json", JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ ...report, rows: undefined }, null, 2));
}
main().catch(error => {
  console.error("Keyword evaluation failed:", error.name);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
