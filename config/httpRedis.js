const queueConnection = require("./redis");

// HTTP requests need a bounded wait. BullMQ uses a separate persistent connection.
const httpRedis = queueConnection.duplicate({
  maxRetriesPerRequest: 1,
  commandTimeout: 2000,
  enableOfflineQueue: false
});
httpRedis.on("error", () => console.error("Redis unavailable for HTTP requests"));
module.exports = httpRedis;
