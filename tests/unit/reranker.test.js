const {
    rerankChunks
} = require("../../services/rerankerService");

describe("Cross-encoder reranker service", () => {

    const query = "What is RAG?";

    const chunks = [
        {
            _id: "A",
            text: "Introduction to AI",
            chunkIndex: 0
        },
        {
            _id: "B",
            text: "Retrieval Augmented Generation",
            chunkIndex: 1
        },
        {
            _id: "C",
            text: "Machine learning algorithms",
            chunkIndex: 2
        }
    ];

    let fetchMock;

    beforeEach(() => {

        fetchMock = jest.spyOn(global, "fetch");

    });

    afterEach(() => {

        jest.restoreAllMocks();

    });

    function mockRerankerResponse() {

        fetchMock.mockResolvedValue({

            ok: true,

            json: async () => ({
                results: [
                    { index: 0, score: 1.2 },
                    { index: 1, score: 9.5 },
                    { index: 2, score: 3.1 }
                ]
            })

        });
    }

    test("Should return empty array for empty chunks", async () => {

        const result = await rerankChunks(query, []);

        expect(result).toEqual([]);

        expect(fetchMock).not.toHaveBeenCalled();
    });

    test("Should handle null chunks", async () => {

        const result = await rerankChunks(query, null);

        expect(result).toEqual([]);

        expect(fetchMock).not.toHaveBeenCalled();
    });

    test("Should sort chunks by descending reranker score", async () => {

        mockRerankerResponse();

        const result = await rerankChunks(query, chunks);

        expect(
            result.map(c => c._id)
        ).toEqual(["B", "C", "A"]);
    });

    test("Should preserve original chunk information", async () => {

        mockRerankerResponse();

        const result = await rerankChunks(query, chunks);

        expect(result[0]).toEqual({

            ...chunks[1],

            rerankScore: 9.5

        });
    });

    test("Should send correct request to Python service", async () => {

        mockRerankerResponse();

        await rerankChunks(query, chunks);

        expect(fetchMock).toHaveBeenCalledWith(

            "http://127.0.0.1:8000/rerank",

            expect.objectContaining({

                method: "POST",

                headers: {
                    "Content-Type": "application/json"
                },

                body: JSON.stringify({
                    query,
                    documents: chunks.map(c => c.text)
                })

            })

        );
    });

    test("Should throw error when Python service fails", async () => {

        fetchMock.mockResolvedValue({
            ok: false,
            status: 500
        });

        await expect(
            rerankChunks(query, chunks)
        ).rejects.toThrow("Reranker service failed");
    });

    test("Should propagate network connection errors", async () => {

        fetchMock.mockRejectedValue(
            new Error("Connection refused")
        );

        await expect(
            rerankChunks(query, chunks)
        ).rejects.toThrow("Connection refused");
    });

    test("Should not modify the original candidate array", async () => {

        mockRerankerResponse();

        const original = JSON.parse(
            JSON.stringify(chunks)
        );

        await rerankChunks(query, chunks);

        expect(chunks).toEqual(original);
    });

});