require("dotenv").config({
    path: ".env.test",
    override: true
});

jest.mock("../../services/s3Service", () => ({
    uploadFileToS3: jest.fn(),
    deleteFileFromS3: jest.fn(),
    downloadFileFromS3: jest.fn()
}));

jest.mock("../../queues/documentQueue", () => ({
    add: jest.fn()
}));

jest.mock("../../services/vectorSearchService", () => ({
    searchSimilarChunks: jest.fn()
}));

jest.mock("../../services/ragService", () => ({
    answerQuestion: jest.fn(),
    streamAnswerQuestion: jest.fn()
}));

jest.mock("../../middleware/rateLimitMiddleware", () => {
    return () => (req, res, next) => next();
});

const request = require("supertest");
const mongoose = require("mongoose");
const fs = require("node:fs");

const app = require("../../app");

const User = require("../../models/User");
const Document = require("../../models/Document");
const Chunk = require("../../models/Chunk");

const {
    uploadFileToS3,
    deleteFileFromS3
} = require("../../services/s3Service");

const documentQueue = require(
    "../../queues/documentQueue"
);

const {
    searchSimilarChunks
} = require("../../services/vectorSearchService");

const {
    answerQuestion,
    streamAnswerQuestion
} = require("../../services/ragService");

const TEST_URI =
    "mongodb://127.0.0.1:27028/paperpilot_test";

let userA;
let userB;

const pdfBuffer = Buffer.from(
    "%PDF-1.4\nPaperPilot test fixture\n%%EOF"
);

async function createUser(name, email) {

    const password = "TestPassword123";

    const registration = await request(app)
        .post("/api/auth/register")
        .send({
            name,
            email,
            password
        });

    expect(registration.status).toBe(201);

    const login = await request(app)
        .post("/api/auth/login")
        .send({
            email,
            password
        });

    expect(login.status).toBe(200);

    return {
        id: registration.body.user.id,
        token: login.body.token
    };
}

async function createTestDocument(
    userId = userA.id
) {

    return Document.create({

        userId,

        fileName: "test-document.pdf",

        fileUrl: `documents/${userId}/test.pdf`,

        status: "ready"
    });
}

async function cleanDatabase() {

    if (
        mongoose.connection.readyState !== 1 ||
        mongoose.connection.name !== "paperpilot_test"
    ) {
        throw new Error("Unsafe database cleanup");
    }

    await Chunk.deleteMany({});

    await Document.deleteMany({});

    await User.deleteMany({});
}

beforeAll(async () => {

    if (process.env.MONGO_URI !== TEST_URI) {
        throw new Error(
            "Unsafe test database configuration"
        );
    }

    await mongoose.connect(TEST_URI, {
        serverSelectionTimeoutMS: 5000
    });

    await Promise.all([
        User.init(),
        Document.init(),
        Chunk.init()
    ]);

    fs.mkdirSync("uploads", {
        recursive: true
    });
});

beforeEach(async () => {

    jest.resetAllMocks();

    await cleanDatabase();

    uploadFileToS3.mockResolvedValue("mock-s3-key");

    deleteFileFromS3.mockResolvedValue(undefined);

    documentQueue.add.mockResolvedValue({
        id: "mock-job-123"
    });

    userA = await createUser(
        "User A",
        "usera@example.com"
    );

    userB = await createUser(
        "User B",
        "userb@example.com"
    );
});

afterAll(async () => {

    try {

        if (
            mongoose.connection.readyState === 1 &&
            mongoose.connection.name === "paperpilot_test"
        ) {

            await cleanDatabase();

        }

    } finally {

        await mongoose.disconnect();

    }
});

describe("POST /api/documents", () => {

    test("Should upload a PDF and enqueue processing", async () => {

        const response = await request(app)
            .post("/api/documents")
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .attach("file", pdfBuffer, {
                filename: "test.pdf",
                contentType: "application/pdf"
            });

        expect(response.status).toBe(202);

        expect(response.body.document.status)
            .toBe("processing");

        expect(response.body.document.userId)
            .toBe(userA.id);

        expect(response.body.jobId)
            .toBe("mock-job-123");

        expect(uploadFileToS3)
            .toHaveBeenCalledTimes(1);

        expect(uploadFileToS3)
            .toHaveBeenCalledWith(
                expect.any(String),
                expect.stringContaining(
                    `documents/${userA.id}/`
                ),
                "application/pdf"
            );

        const document = await Document.findById(
            response.body.document._id
        );

        expect(document).not.toBeNull();

        expect(document.fileName).toBe("test.pdf");

        expect(documentQueue.add)
            .toHaveBeenCalledWith(
                "process-document",
                {
                    documentId: String(document._id),
                    userId: userA.id,
                    s3Key: document.fileUrl
                }
            );
    });


    test("Should reject upload without a file", async () => {

        const response = await request(app)
            .post("/api/documents")
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .send({});

        expect(response.status).toBe(400);

        expect(response.body.message)
            .toBe("PDF file is required");

        expect(uploadFileToS3)
            .not.toHaveBeenCalled();

        expect(documentQueue.add)
            .not.toHaveBeenCalled();
    });


    test("Should reject unsupported file types", async () => {

        const response = await request(app)
            .post("/api/documents")
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .attach(
                "file",
                Buffer.from("Plain text"),
                {
                    filename: "test.txt",
                    contentType: "text/plain"
                }
            );

        expect(response.status).toBe(400);

        expect(response.body.message)
            .toBe("Only PDF files are allowed");

        expect(uploadFileToS3)
            .not.toHaveBeenCalled();
    });


    test("Should reject files larger than 10 MiB", async () => {

        const largeFile = Buffer.alloc(
            10 * 1024 * 1024 + 1
        );

        const response = await request(app)
            .post("/api/documents")
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .attach("file", largeFile, {
                filename: "large.pdf",
                contentType: "application/pdf"
            });

        expect(response.status).toBe(400);

        expect(response.body.message)
            .toBe("File too large");

        expect(uploadFileToS3)
            .not.toHaveBeenCalled();
    });


    test("Should reject unauthenticated uploads", async () => {

        const response = await request(app)
            .post("/api/documents")
            .attach("file", pdfBuffer, {
                filename: "test.pdf",
                contentType: "application/pdf"
            });

        expect(response.status).toBe(401);

        expect(uploadFileToS3)
            .not.toHaveBeenCalled();
    });


    test("Should reject an incorrect multipart field", async () => {

        const response = await request(app)
            .post("/api/documents")
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .attach("file1", pdfBuffer, {
                filename: "test.pdf",
                contentType: "application/pdf"
            });

        expect(response.status).toBe(400);

        expect(response.body.message)
            .toBe("Unexpected field");
    });


    test("Should handle S3 upload failures", async () => {

        uploadFileToS3.mockRejectedValue(
            new Error("S3 unavailable")
        );

        const response = await request(app)
            .post("/api/documents")
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .attach("file", pdfBuffer, {
                filename: "test.pdf",
                contentType: "application/pdf"
            });

        expect(response.status).toBe(500);

        expect(await Document.countDocuments())
            .toBe(0);

        expect(documentQueue.add)
            .not.toHaveBeenCalled();
    });

});

describe("Document management APIs", () => {

    test("Should return an empty document list", async () => {

        const response = await request(app)
            .get("/api/documents")
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            );

        expect(response.status).toBe(200);

        expect(response.body.documents)
            .toEqual([]);
    });


    test("Should return only documents owned by the user", async () => {

        const documentA = await createTestDocument(
            userA.id
        );

        await createTestDocument(userB.id);

        const response = await request(app)
            .get("/api/documents")
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            );

        expect(response.status).toBe(200);

        expect(response.body.documents)
            .toHaveLength(1);

        expect(response.body.documents[0]._id)
            .toBe(String(documentA._id));
    });


    test("Should retrieve an owned document", async () => {

        const document = await createTestDocument();

        const response = await request(app)
            .get(`/api/documents/${document._id}`)
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            );

        expect(response.status).toBe(200);

        expect(response.body.document._id)
            .toBe(String(document._id));
    });


    test("Should return 404 for nonexistent document", async () => {

        const nonexistentId =
            new mongoose.Types.ObjectId();

        const response = await request(app)
            .get(`/api/documents/${nonexistentId}`)
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            );

        expect(response.status).toBe(404);

        expect(response.body.message)
            .toBe("Document not found");
    });


    test("Should reject unauthenticated document listing", async () => {

        const response = await request(app)
            .get("/api/documents");

        expect(response.status).toBe(401);
    });


    test("Should delete an owned document and its chunks", async () => {

        const document = await createTestDocument();

        const otherDocument =
            await createTestDocument(userB.id);

        await Chunk.create({

            documentId: document._id,

            userId: userA.id,

            text: "Test document content",

            chunkIndex: 0,

            pageNumber: 1,

            embedding: Array(768).fill(0.1)

        });

        await Chunk.create({

            documentId: otherDocument._id,

            userId: userB.id,

            text: "Another user's content",

            chunkIndex: 0,

            pageNumber: 1,

            embedding: Array(768).fill(0.1)

        });

        const response = await request(app)
            .delete(`/api/documents/${document._id}`)
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            );

        expect(response.status).toBe(200);

        expect(
            await Document.findById(document._id)
        ).toBeNull();

        expect(
            await Chunk.countDocuments({
                documentId: document._id
            })
        ).toBe(0);

        expect(
            await Document.findById(otherDocument._id)
        ).not.toBeNull();

        expect(
            await Chunk.countDocuments({
                documentId: otherDocument._id
            })
        ).toBe(1);

        expect(deleteFileFromS3)
            .toHaveBeenCalledWith(document.fileUrl);
    });

});

describe("Cross-user document authorization", () => {

    let document;

    beforeEach(async () => {

        document = await createTestDocument(
            userA.id
        );

    });


    test("Should prevent reading another user's document", async () => {

        const response = await request(app)
            .get(`/api/documents/${document._id}`)
            .set(
                "Authorization",
                `Bearer ${userB.token}`
            );

        expect(response.status).toBe(404);
    });


    test("Should prevent deleting another user's document", async () => {

        const response = await request(app)
            .delete(`/api/documents/${document._id}`)
            .set(
                "Authorization",
                `Bearer ${userB.token}`
            );

        expect(response.status).toBe(404);

        expect(
            await Document.findById(document._id)
        ).not.toBeNull();

        expect(deleteFileFromS3)
            .not.toHaveBeenCalled();
    });


    test("Should prevent searching another user's document", async () => {

        const response = await request(app)
            .post(
                `/api/documents/${document._id}/search`
            )
            .set(
                "Authorization",
                `Bearer ${userB.token}`
            )
            .send({
                query: "What is RAG?"
            });

        expect(response.status).toBe(404);

        expect(searchSimilarChunks)
            .not.toHaveBeenCalled();
    });


    test("Should prevent asking about another user's document", async () => {

        const response = await request(app)
            .post(
                `/api/documents/${document._id}/ask`
            )
            .set(
                "Authorization",
                `Bearer ${userB.token}`
            )
            .send({
                question: "Summarize the document"
            });

        expect(response.status).toBe(404);

        expect(answerQuestion)
            .not.toHaveBeenCalled();
    });


    test("Should prevent unauthorized streaming", async () => {

        const response = await request(app)
            .post(
                `/api/documents/${document._id}/ask/stream`
            )
            .set(
                "Authorization",
                `Bearer ${userB.token}`
            )
            .send({
                question: "Summarize the document"
            });

        expect(response.status).toBe(404);

        expect(streamAnswerQuestion)
            .not.toHaveBeenCalled();
    });

});

describe("POST /api/documents/:id/search", () => {

    let document;

    beforeEach(async () => {

        document = await createTestDocument();

    });


    test("Should return vector search results", async () => {

        const mockResults = [

            {
                chunkIndex: 0,
                pageNumber: 1,
                text: "RAG combines retrieval and generation.",
                score: 0.95,
                documentId: String(document._id)
            }

        ];

        searchSimilarChunks.mockResolvedValue(
            mockResults
        );

        const response = await request(app)
            .post(
                `/api/documents/${document._id}/search`
            )
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .send({
                query: "What is RAG?"
            });

        expect(response.status).toBe(200);

        expect(response.body.query)
            .toBe("What is RAG?");

        expect(response.body.results)
            .toEqual(mockResults);

        expect(searchSimilarChunks)
            .toHaveBeenCalledWith(
                "What is RAG?",
                expect.any(mongoose.Types.ObjectId),
                String(document._id)
            );
    });


    test.each([
        ["missing query", {}],
        ["empty query", { query: "" }],
        ["whitespace query", { query: "   " }],
        ["numeric query", { query: 123 }],
        ["array query", { query: ["RAG"] }],
        ["object query", { query: { text: "RAG" } }],
        ["null query", { query: null }]
    ])(
        "Should reject %s",
        async (description, body) => {

            const response = await request(app)
                .post(
                    `/api/documents/${document._id}/search`
                )
                .set(
                    "Authorization",
                    `Bearer ${userA.token}`
                )
                .send(body);

            expect(response.status).toBe(400);

            expect(response.body.message)
                .toBe("Query must be a non-empty string");

            expect(searchSimilarChunks)
                .not.toHaveBeenCalled();
        }
    );


    test("Should return empty search results correctly", async () => {

        searchSimilarChunks.mockResolvedValue([]);

        const response = await request(app)
            .post(
                `/api/documents/${document._id}/search`
            )
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .send({
                query: "Unknown topic"
            });

        expect(response.status).toBe(200);

        expect(response.body.results).toEqual([]);
    });


    test("Should handle vector search failures", async () => {

        searchSimilarChunks.mockRejectedValue(
            new Error("Vector search unavailable")
        );

        const response = await request(app)
            .post(
                `/api/documents/${document._id}/search`
            )
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .send({
                query: "What is RAG?"
            });

        expect(response.status).toBe(500);

        expect(response.body.message)
            .toBe("Server error");
    });

});

describe("Document question-answering APIs", () => {

    let document;

    beforeEach(async () => {

        document = await createTestDocument();

    });


    test("Should return a generated answer", async () => {

        const mockAnswer = {

            answer: "RAG combines retrieval with generation.",

            sources: [
                {
                    chunkIndex: 0,
                    pageNumber: 1
                }
            ],

            cached: false
        };

        answerQuestion.mockResolvedValue(
            mockAnswer
        );

        const response = await request(app)
            .post(
                `/api/documents/${document._id}/ask`
            )
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .send({
                question: "What is RAG?"
            });

        expect(response.status).toBe(200);

        expect(response.body)
            .toEqual(mockAnswer);

        expect(answerQuestion)
            .toHaveBeenCalledWith(
                "What is RAG?",
                expect.any(mongoose.Types.ObjectId),
                String(document._id)
            );
    });


    test("Should return a cached answer response", async () => {

        answerQuestion.mockResolvedValue({

            answer: "Cached RAG answer",

            sources: [],

            cached: true
        });

        const response = await request(app)
            .post(
                `/api/documents/${document._id}/ask`
            )
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .send({
                question: "What is RAG?"
            });

        expect(response.status).toBe(200);

        expect(response.body.cached).toBe(true);

        expect(response.body.answer)
            .toBe("Cached RAG answer");
    });


    test("Should reject missing question", async () => {

        const response = await request(app)
            .post(
                `/api/documents/${document._id}/ask`
            )
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .send({});

        expect(response.status).toBe(400);

        expect(response.body.message)
            .toBe("Question is required");

        expect(answerQuestion)
            .not.toHaveBeenCalled();
    });


    test("Should handle answer generation failures", async () => {

        answerQuestion.mockRejectedValue(
            new Error("LLM unavailable")
        );

        const response = await request(app)
            .post(
                `/api/documents/${document._id}/ask`
            )
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .send({
                question: "What is RAG?"
            });

        expect(response.status).toBe(500);
    });


    test("Should reject missing streaming question", async () => {

        const response = await request(app)
            .post(
                `/api/documents/${document._id}/ask/stream`
            )
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .send({});

        expect(response.status).toBe(400);

        expect(streamAnswerQuestion)
            .not.toHaveBeenCalled();
    });


    test("Should stream token and completion events", async () => {

        streamAnswerQuestion.mockImplementation(
            async (
                question,
                userId,
                documentId,
                sendToken,
                sendComplete
            ) => {

                sendToken("Hello");

                sendToken(" world");

                sendComplete({

                    answer: "Hello world",

                    sources: [],

                    cached: false
                });

            }
        );

        const response = await request(app)
            .post(
                `/api/documents/${document._id}/ask/stream`
            )
            .set(
                "Authorization",
                `Bearer ${userA.token}`
            )
            .send({
                question: "Summarize the document"
            })
            .buffer(true)
            .parse((res, callback) => {

                let text = "";

                res.setEncoding("utf8");

                res.on("data", chunk => {
                    text += chunk;
                });

                res.on("end", () => {
                    callback(null, text);
                });

                res.on("error", callback);
            });

        expect(response.status).toBe(200);

        expect(response.headers["content-type"])
            .toContain("text/event-stream");

        const events = response.body
            .split("\n\n")
            .filter(event => event.startsWith("data: "))
            .map(event => JSON.parse(event.slice(6)));

        expect(events).toEqual([

            {
                type: "token",
                token: "Hello"
            },

            {
                type: "token",
                token: " world"
            },

            {
                type: "complete",
                answer: "Hello world",
                sources: [],
                cached: false
            }

        ]);
    });

});