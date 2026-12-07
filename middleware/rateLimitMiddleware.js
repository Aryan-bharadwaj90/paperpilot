const redisConnection = require("../config/httpRedis");

const incrementWindow = `
  local count = redis.call('INCR', KEYS[1])
  if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
  return count
`;

const rateLimit = (limit = 10, windowSeconds = 60) => {
  return async (req, res, next) => {
    try {
      const userId = req.user._id.toString();

      const key = `rate-limit:${userId}`;

      const currentCount = await redisConnection.eval(incrementWindow, 1, key, windowSeconds);

      if (currentCount > limit) {
        return res.status(429).json({
          message:
            "Too many requests. Please try again later."
        });
      }

      next();

    } catch (error) {
      return res.status(503).json({ message: "Question service temporarily unavailable" });
    }
  };
};

module.exports = rateLimit;
