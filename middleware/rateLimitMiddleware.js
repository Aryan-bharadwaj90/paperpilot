const redisConnection = require("../config/redis");

const RATE_LIMIT_SCRIPT = `
    local count = redis.call("INCR", KEYS[1])

    if redis.call("TTL", KEYS[1]) == -1 then
        redis.call("EXPIRE", KEYS[1], ARGV[1])
    end

    return count
`;

const rateLimit = (limit = 10, windowSeconds = 60) => {

    return async (req, res, next) => {

        try {

            const userId = req.user._id.toString();

            const key = `rate-limit:${userId}`;

            const currentCount = await redisConnection.eval(
                RATE_LIMIT_SCRIPT,
                1,
                key,
                windowSeconds
            );

            if (currentCount > limit) {

                return res.status(429).json({
                    message:
                        "Too many requests. Please try again later."
                });
            }

            return next();

        } catch (error) {

            console.error(
                "Rate limiter error:",
                error.message
            );

            return res.status(503).json({
                message:
                    "Rate limiting service temporarily unavailable"
            });
        }
    };
};

module.exports = rateLimit;