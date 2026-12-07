const { randomUUID } = require("node:crypto");
const jwt = require("jsonwebtoken");
const generateToken = require("../../utils/generateToken");
const { generateRagCacheKey } = require("../../utils/cacheKey");
const chunkText = require("../../utils/chunkText");
const { generateEmbedding } = require("../../services/embeddingService");
const { rerankChunks } = require("../../services/rerankerService");
const { hybridSearch } = require("../../services/hybridSearchService");
const { searchSimilarChunks } = require("../../services/vectorSearchService");
const { searchKeywordChunks } = require("../../services/keywordSearchService");

jest.mock("../../services/vectorSearchService", () => ({ searchSimilarChunks: jest.fn() }));
jest.mock("../../services/keywordSearchService", () => ({ searchKeywordChunks: jest.fn() }));

test("signed JWT identifies the user and expires after seven days", () => {
  process.env.JWT_SECRET = randomUUID();
  const claims = jwt.verify(generateToken("student"), process.env.JWT_SECRET);
  expect(claims.userId).toBe("student");
  expect(claims.exp - claims.iat).toBe(7 * 24 * 3600);
});

test("overlapping windows preserve text at the boundary", () => {
  expect(chunkText([{ num: 4, text: "abcdefg" }], 4, 1)).toEqual([
    { text: "abcd", pageNumber: 4 }, { text: "defg", pageNumber: 4 }, { text: "g", pageNumber: 4 }
  ]);
});
test("empty pages contribute no chunks and later page numbers are preserved", () => {
  expect(chunkText([{ num: 1 }, { num: 2, text: "  " }, { num: 3, text: "end" }]))
    .toEqual([{ text: "end", pageNumber: 3 }]);
});
test("a window with no forward progress is rejected", () => {
  expect(() => chunkText([{ num: 1, text: "abc" }], 2, 2)).toThrow(RangeError);
});
test("normalization makes equivalent questions share an opaque key", () => {
  const key = generateRagCacheKey("u", "d", "  Momentum? ");
  expect(key).toBe(generateRagCacheKey("u", "d", "momentum?"));
  expect(key).toMatch(/^rag:u:d:[a-f0-9]{64}$/);
});
test("user and document each affect the cache key", () => {
  expect(new Set([["a", "x"], ["b", "x"], ["a", "y"]]
    .map(([u, d]) => generateRagCacheKey(u, d, "same"))).size).toBe(3);
});

test("embedding adapter sends text to nomic and returns its vector", async () => {
  const fetch = jest.spyOn(global, "fetch").mockResolvedValue(Response.json({ embeddings: [[0.5, 1]] }));
  await expect(generateEmbedding("sensor")).resolves.toEqual([0.5, 1]);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ model: "nomic-embed-text", input: "sensor" });
});
test("embedding adapter rejects an empty provider response", async () => {
  jest.spyOn(global, "fetch").mockResolvedValue(Response.json({ embeddings: [[]] }));
  await expect(generateEmbedding("sensor")).rejects.toThrow("Invalid embedding");
});
test("embedding adapter propagates provider failure", async () => {
  jest.spyOn(global, "fetch").mockResolvedValue(new Response(null, { status: 503 }));
  await expect(generateEmbedding("sensor")).rejects.toThrow("Failed to generate embedding");
});
test("RRF adds reciprocal ranks and returns a shared chunk once", async () => {
  searchSimilarChunks.mockResolvedValue([{ _id: "a" }, { _id: "b" }]);
  searchKeywordChunks.mockResolvedValue([{ _id: "b" }, { _id: "c" }]);
  const hits = await hybridSearch("sensor", "user", "doc");
  expect(hits.map(hit => hit._id)).toEqual(["b", "a", "c"]);
  expect(hits[0].hybridScore).toBeCloseTo(1 / 61 + 1 / 62, 12);
  for (const search of [searchSimilarChunks, searchKeywordChunks]) {
    expect(search).toHaveBeenCalledWith("sensor", "user", "doc");
  }
});
test("fusion caps candidates for the cross-encoder at ten", async () => {
  searchSimilarChunks.mockResolvedValue(Array.from({ length: 10 }, (_, i) => ({ _id: "v" + i })));
  searchKeywordChunks.mockResolvedValue(Array.from({ length: 10 }, (_, i) => ({ _id: "k" + i })));
  expect(await hybridSearch("question", "user", "doc")).toHaveLength(10);
});
test("reranker preserves provenance when the second passage wins", async () => {
  jest.spyOn(global, "fetch").mockResolvedValue(Response.json({ results: [{ index: 0, score: -2 }, { index: 1, score: 3 }] }));
  const chunks = [{ text: "clock", pageNumber: 1 }, { text: "sensor", pageNumber: 4 }];
  const hits = await rerankChunks("sensor", chunks);
  expect(hits[0]).toEqual({ ...chunks[1], rerankScore: 3 });
});
test("empty candidates skip reranker inference", async () => {
  const fetch = jest.spyOn(global, "fetch");
  await expect(rerankChunks("sensor", [])).resolves.toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});
test("a failed reranker request fails retrieval", async () => {
  jest.spyOn(global, "fetch").mockResolvedValue(new Response(null, { status: 503 }));
  await expect(rerankChunks("sensor", [{ text: "sensor" }])).rejects.toThrow("Reranker service failed");
});
