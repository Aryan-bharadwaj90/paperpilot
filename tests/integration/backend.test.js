const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const mongoose = require("mongoose");
const request = require("supertest");
const jwt = require("jsonwebtoken");

// Dedicated loopback services. This suite never imports .env or drops a database.
process.env.JWT_SECRET = randomUUID();
process.env.REDIS_URL = "redis://127.0.0.1:16387/7";
const app = require("../../app");
const User = require("../../models/User");
const Document = require("../../models/Document");
const Chunk = require("../../models/Chunk");
const Conversation = require("../../models/Conversation");
const Message = require("../../models/Message");
const redis = require("../../config/redis");
const httpRedis = require("../../config/httpRedis");
const queue = require("../../queues/documentQueue");
const { getCache, setCache } = require("../../services/cacheService");
const { generateRagCacheKey } = require("../../utils/cacheKey");
const generateToken = require("../../utils/generateToken");
const { searchKeywordChunks } = require("../../services/keywordSearchService");

// The deletion test substitutes object storage. MongoDB, Redis, JWT and HTTP are real.
jest.mock("../../services/s3Service", () => ({ deleteFileFromS3: jest.fn(), uploadFileToS3: jest.fn() }));
const { deleteFileFromS3 } = require("../../services/s3Service");

const suite = randomUUID().replaceAll("-", "");
let owner, other, doc, auth, otherAuth;
const email = () => randomUUID() + "@example.invalid";
const registration = () => ({ name: "Student", email: email(), password: randomUUID() });
const route = suffix => "/api/documents/" + doc.id + suffix;
jest.setTimeout(15000);

beforeAll(async () => {
  await mongoose.connect("mongodb://127.0.0.1:27027/paperpilot_test_" + suite, { serverSelectionTimeoutMS: 4000 });
  await Promise.all([User.init(), Chunk.init(), Conversation.init(), redis.ping()]);
  [owner, other] = await User.create([registration(), registration()]);
  doc = await Document.create({ userId: owner.id, fileName: "cabinet.pdf", status: "ready" });
  auth = "Bearer " + generateToken(owner.id);
  otherAuth = "Bearer " + generateToken(other.id);
});
afterAll(async () => {
  await queue.close();
  redis.disconnect();
  httpRedis.disconnect();
  await mongoose.disconnect();
});

test("registration hashes the password and omits it from the response", async () => {
  const account = registration();
  const response = await request(app).post("/api/auth/register").send(account).expect(201);
  expect(response.body.user.password).toBeUndefined();
  const user = await User.findById(response.body.user.id);
  expect(await require("bcryptjs").compare(account.password, user.password)).toBe(true);
});
test("duplicate registration is rejected even when requests overlap", async () => {
  const account = registration();
  const replies = await Promise.all([1, 2].map(() => request(app).post("/api/auth/register").send(account)));
  expect(replies.map(r => r.status).sort()).toEqual([201, 409]);
  expect(await User.countDocuments({ email: account.email })).toBe(1);
});
test("registration requires an email", () => request(app).post("/api/auth/register").send({ name: "S", password: randomUUID() }).expect(400));
test("successful login supplies a JWT accepted by the profile route", async () => {
  const account = registration();
  await request(app).post("/api/auth/register").send(account).expect(201);
  const login = await request(app).post("/api/auth/login").send(account).expect(200);
  const me = await request(app).get("/api/auth/me").set("Authorization", "Bearer " + login.body.token).expect(200);
  expect(me.body.user.email).toBe(account.email);
  expect(me.body.user.password).toBeUndefined();
});
test("an incorrect password is rejected", async () => {
  const account = registration();
  await request(app).post("/api/auth/register").send(account).expect(201);
  await request(app).post("/api/auth/login").send({ ...account, password: randomUUID() }).expect(401);
});
test("missing authorization is rejected", () => request(app).get("/api/documents").expect(401));
test("invalid token is rejected", () => request(app).get("/api/auth/me").set("Authorization", "Bearer invalid").expect(401));
test("expired token is rejected", () => {
  const token = jwt.sign({ userId: owner.id }, process.env.JWT_SECRET, { expiresIn: -1 });
  return request(app).get("/api/auth/me").set("Authorization", "Bearer " + token).expect(401);
});
test("a valid token for a deleted account is rejected", () =>
  request(app).get("/api/auth/me").set("Authorization", "Bearer " + generateToken(new mongoose.Types.ObjectId().toString())).expect(401));
test("the owner can read metadata", async () => {
  const response = await request(app).get(route("")).set("Authorization", auth).expect(200);
  expect(response.body.document.fileName).toBe("cabinet.pdf");
});
test("the listing is scoped to the authenticated owner", async () => {
  const response = await request(app).get("/api/documents").set("Authorization", otherAuth).expect(200);
  expect(response.body.documents).toEqual([]);
});
test("another user cannot read a document", () => request(app).get(route("")).set("Authorization", otherAuth).expect(404));
test("another user cannot delete the document or its object", async () => {
  await request(app).delete(route("")).set("Authorization", otherAuth).expect(404);
  expect(deleteFileFromS3).not.toHaveBeenCalled();
  expect(await Document.exists({ _id: doc.id })).toBeTruthy();
});
test("missing upload is rejected", () => request(app).post("/api/documents").set("Authorization", auth).expect(400));
test("non-PDF content type is rejected", () => request(app).post("/api/documents").set("Authorization", auth)
  .attach("file", Buffer.from("notes"), { filename: "notes.txt", contentType: "text/plain" }).expect(400));
test("PDF metadata alone is insufficient for upload", () => request(app).post("/api/documents").set("Authorization", auth)
  .attach("file", Buffer.from("plain text"), { filename: "notes.pdf", contentType: "application/pdf" }).expect(400));
test("an upload above ten MiB is rejected", () => request(app).post("/api/documents").set("Authorization", auth)
  .attach("file", Buffer.alloc(10 * 1024 * 1024 + 1), { filename: "oversize.pdf", contentType: "application/pdf" }).expect(400));
test("whitespace-only semantic query is rejected before retrieval", () => request(app).post(route("/search")).set("Authorization", auth).send({ query: " " }).expect(400));
test("a blank question is rejected", () => request(app).post(route("/ask")).set("Authorization", auth).send({ question: " " }).expect(400));
test("streaming validates the question before sending event headers", async () => {
  const response = await request(app).post(route("/ask/stream")).set("Authorization", auth).send({ question: 7 }).expect(400);
  expect(response.type).toBe("application/json");
});
test("Redis expires a cached value", async () => {
  const key = "expiry:" + suite;
  await setCache(key, "test value", 1);
  expect(await getCache(key)).toBe("test value");
  await delay(1150);
  expect(await getCache(key)).toBeNull();
});
test("streaming a cached answer preserves citations in the completion event", async () => {
  const question = "What is in Aspen?";
  const sources = [{ pageNumber: 1, chunkIndex: 0 }];
  await setCache(generateRagCacheKey(owner.id, doc.id, question), JSON.stringify({ answer: "Sensors", sources }), 60);
  const reply = await request(app).post(route("/ask/stream")).set("Authorization", auth).send({ question }).expect(200);
  expect(reply.type).toBe("text/event-stream");
  const events = reply.text.trim().split("\n\n").map(line => JSON.parse(line.slice(6)));
  expect(events).toEqual([{ type: "token", token: "Sensors" }, { type: "complete", answer: "Sensors", sources, cached: true }]);
  expect(await getCache(generateRagCacheKey(other.id, doc.id, question))).toBeNull();
});
test("the eleventh question for a fresh user hits the shared rate limit", async () => {
  const fresh = await User.create(registration());
  const header = "Bearer " + generateToken(fresh.id);
  for (let i = 0; i < 10; i++) {
    await request(app).post(route("/ask")).set("Authorization", header).send({ question: "example" }).expect(404);
  }
  await request(app).post(route("/ask/stream")).set("Authorization", header).send({ question: "example" }).expect(429);
  expect(await redis.ttl("rate-limit:" + fresh.id)).toBeGreaterThan(0);
});
test("keyword retrieval limits hits to the selected owner and document", async () => {
  const second = await Document.create({ userId: owner.id, fileName: "other.pdf" });
  const base = { text: "cobalt", embedding: [0.1], chunkIndex: 0, pageNumber: 1 };
  await Chunk.create([{ ...base, userId: owner.id, documentId: doc.id }, { ...base, userId: owner.id, documentId: second.id },
    { ...base, userId: other.id, documentId: doc.id }]);
  const hits = await searchKeywordChunks("cobalt", owner.id, doc.id);
  expect(hits).toHaveLength(1);
  expect(hits[0].documentId.toString()).toBe(doc.id);
  expect(hits[0].userId.toString()).toBe(owner.id);
});
test("question requests fail closed when the Redis limiter rejects a command", async () => {
  jest.spyOn(httpRedis, "eval").mockRejectedValueOnce(new Error("connection unavailable"));
  await request(app).post(route("/ask")).set("Authorization", auth).send({ question: "question" }).expect(503);
});
test("owner deletion removes the object, metadata, chunks and conversation history", async () => {
  const target = await Document.create({ userId: owner.id, fileName: "delete.pdf", fileUrl: "local/test.pdf" });
  const conversation = await Conversation.create({ userId: owner.id, documentId: target.id });
  await Message.create({ conversationId: conversation.id, role: "user", content: "question" });
  await Chunk.create({ userId: owner.id, documentId: target.id, text: "text", embedding: [1], pageNumber: 1, chunkIndex: 0 });
  await request(app).delete("/api/documents/" + target.id).set("Authorization", auth).expect(200);
  expect(deleteFileFromS3).toHaveBeenCalledWith("local/test.pdf");
  expect(await Promise.all([Document.exists({ _id: target.id }), Chunk.exists({ documentId: target.id }),
    Conversation.exists({ _id: conversation.id }), Message.exists({ conversationId: conversation.id })])).toEqual([null, null, null, null]);
});
