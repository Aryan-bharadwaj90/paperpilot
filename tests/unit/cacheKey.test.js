const {
    generateRagCacheKey
} = require("../../utils/cacheKey");

describe("RAG cache key generation", () => {

    const userId = "user-1";
    const documentId = "doc-1";
    const question = "What is RAG?";

    test("Should generate the same key for identical inputs", () => {

        const key1 = generateRagCacheKey(
            userId, documentId, question
        );

        const key2 = generateRagCacheKey(
            userId, documentId, question
        );

        expect(key1).toBe(key2);
    });

    test("Should ignore question capitalization", () => {

        const key1 = generateRagCacheKey(
            userId, documentId, "What is RAG?"
        );

        const key2 = generateRagCacheKey(
            userId, documentId, "WHAT IS RAG?"
        );

        expect(key1).toBe(key2);
    });

    test("Should ignore surrounding whitespace", () => {

        const key1 = generateRagCacheKey(
            userId, documentId, "What is RAG?"
        );

        const key2 = generateRagCacheKey(
            userId, documentId, "  What is RAG?  "
        );

        expect(key1).toBe(key2);
    });

    test("Should isolate cache keys between users", () => {

        const key1 = generateRagCacheKey(
            "user-1", documentId, question
        );

        const key2 = generateRagCacheKey(
            "user-2", documentId, question
        );

        expect(key1).not.toBe(key2);
    });

    test("Should isolate cache keys between documents", () => {

        const key1 = generateRagCacheKey(
            userId, "doc-1", question
        );

        const key2 = generateRagCacheKey(
            userId, "doc-2", question
        );

        expect(key1).not.toBe(key2);
    });

    test("Should generate different keys for different questions", () => {

        const key1 = generateRagCacheKey(
            userId, documentId, "What is RAG?"
        );

        const key2 = generateRagCacheKey(
            userId, documentId, "What is LSTM?"
        );

        expect(key1).not.toBe(key2);
    });

    test("Should follow the expected cache key format", () => {

        const key = generateRagCacheKey(
            userId, documentId, question
        );

        expect(key).toMatch(
            /^rag:user-1:doc-1:[a-f0-9]{64}$/
        );
    });

});