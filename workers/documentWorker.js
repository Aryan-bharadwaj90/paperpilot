require("dotenv").config();
const { Worker } = require("bullmq");
const redisConnection = require("../config/redis");
const connectDB = require("../config/db");
const processDocument = require("./processDocument");

connectDB().then(() => {
  const worker = new Worker("document-processing", processDocument, {
    connection: redisConnection,
    concurrency: 1
  });
  worker.on("completed", (job, result) => {
    console.log(`Job ${job.id} completed in ${result.timings.workerMs} ms`);
  });
  worker.on("failed", (job, error) => {
    console.error(`Job ${job?.id} failed:`, error.message);
  });
  worker.on("error", error => console.error("Document worker error:", error.message));
}).catch(() => {
  console.error("Document worker could not start.");
  process.exit(1);
});
