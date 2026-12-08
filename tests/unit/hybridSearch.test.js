jest.mock("../../services/vectorSearchService", () => ({
    searchSimilarChunks: jest.fn()
}));

jest.mock("../../services/keywordSearchService", () => ({
    searchKeywordChunks: jest.fn()
}));

const {
    searchSimilarChunks
} = require("../../services/vectorSearchService");

const {
    searchKeywordChunks
} = require("../../services/keywordSearchService");

const {
    hybridSearch
} = require("../../services/hybridSearchService");


describe("Hybrid search using RRF", () => {

    const query = "Artificial intelligence";

    const userId = "user-1";
    const documentId = "document-1";

    beforeEach(() => {

        jest.resetAllMocks();

    });

    test("Should combine vector and keyword results", async () => {

        searchSimilarChunks.mockResolvedValue([
            { _id: "A" },
            { _id: "B" }
        ]);

        searchKeywordChunks.mockResolvedValue([
            { _id: "B" },
            { _id: "C" }
        ]);

        const results = await hybridSearch(
            query, userId, documentId
        );

        expect(results).toHaveLength(3);

    });

    test("Should prioritize chunks found by both methods", async () => {

        searchSimilarChunks.mockResolvedValue([
            { _id: "A" },
            { _id: "B" }
        ]);

        searchKeywordChunks.mockResolvedValue([
            { _id: "B" },
            { _id: "C" }
        ]);

        const results = await hybridSearch(
            query, userId, documentId
        );

        expect(results[0]._id).toBe("B");

    });

    test("Should calculate the correct RRF score", async () => {

        searchSimilarChunks.mockResolvedValue([
            { _id: "A" },
            { _id: "B" }
        ]);

        searchKeywordChunks.mockResolvedValue([
            { _id: "B" }
        ]);

        const results = await hybridSearch(
            query, userId, documentId
        );

        const chunkB = results.find(
            chunk => chunk._id === "B"
        );

        const expectedScore =
            1 / 62 + 1 / 61;

        expect(
            chunkB.hybridScore
        ).toBeCloseTo(expectedScore, 10);

    });

    test("Should not return duplicate chunks", async () => {

        searchSimilarChunks.mockResolvedValue([
            { _id: "A" }
        ]);

        searchKeywordChunks.mockResolvedValue([
            { _id: "A" }
        ]);

        const results = await hybridSearch(
            query, userId, documentId
        );

        expect(results).toHaveLength(1);

    });

    test("Should return vector results when keyword results are empty", async () => {

        searchSimilarChunks.mockResolvedValue([
            { _id: "A" }
        ]);

        searchKeywordChunks.mockResolvedValue([]);

        const results = await hybridSearch(
            query, userId, documentId
        );

        expect(results).toHaveLength(1);

        expect(results[0]._id).toBe("A");

    });

    test("Should return keyword results when vector results are empty", async () => {

        searchSimilarChunks.mockResolvedValue([]);

        searchKeywordChunks.mockResolvedValue([
            { _id: "B" }
        ]);

        const results = await hybridSearch(
            query, userId, documentId
        );

        expect(results).toHaveLength(1);

        expect(results[0]._id).toBe("B");

    });

    test("Should handle both retrieval results being empty", async () => {

        searchSimilarChunks.mockResolvedValue([]);

        searchKeywordChunks.mockResolvedValue([]);

        const results = await hybridSearch(
            query, userId, documentId
        );

        expect(results).toEqual([]);

    });

    test("Should return a maximum of ten chunks", async () => {

        searchSimilarChunks.mockResolvedValue(
            Array.from({ length: 10 }, (_, i) => ({
                _id: `vector-${i}`
            }))
        );

        searchKeywordChunks.mockResolvedValue(
            Array.from({ length: 10 }, (_, i) => ({
                _id: `keyword-${i}`
            }))
        );

        const results = await hybridSearch(
            query, userId, documentId
        );

        expect(results).toHaveLength(10);

    });

    test("Should forward the correct search parameters", async () => {

        searchSimilarChunks.mockResolvedValue([]);

        searchKeywordChunks.mockResolvedValue([]);

        await hybridSearch(
            query, userId, documentId
        );

        expect(
            searchSimilarChunks
        ).toHaveBeenCalledWith(
            query, userId, documentId
        );

        expect(
            searchKeywordChunks
        ).toHaveBeenCalledWith(
            query, userId, documentId
        );

    });

    test("Should propagate retrieval service failures", async () => {

        searchSimilarChunks.mockRejectedValue(
            new Error("Vector service unavailable")
        );

        searchKeywordChunks.mockResolvedValue([]);

        await expect(
            hybridSearch(query, userId, documentId)
        ).rejects.toThrow(
            "Vector service unavailable"
        );

    });

});