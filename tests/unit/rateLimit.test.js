jest.mock("../../config/redis", () => ({
    eval: jest.fn()
}));

const redisConnection = require("../../config/redis");

const rateLimit = require(
    "../../middleware/rateLimitMiddleware"
);

describe("Atomic Redis rate limiter", () => {

    let req;
    let res;
    let next;

    beforeEach(() => {

        jest.resetAllMocks();

        req = {
            user: {
                _id: "user-1"
            }
        };

        res = {
            status: jest.fn().mockReturnThis(),
            json: jest.fn()
        };

        next = jest.fn();
    });

    test("Should allow first request", async () => {

        redisConnection.eval.mockResolvedValue(1);

        await rateLimit()(req, res, next);

        expect(next).toHaveBeenCalledTimes(1);

        expect(res.status).not.toHaveBeenCalled();
    });

    test("Should allow tenth request", async () => {

        redisConnection.eval.mockResolvedValue(10);

        await rateLimit()(req, res, next);

        expect(next).toHaveBeenCalledTimes(1);
    });

    test("Should reject eleventh request", async () => {

        redisConnection.eval.mockResolvedValue(11);

        await rateLimit()(req, res, next);

        expect(res.status).toHaveBeenCalledWith(429);

        expect(res.json).toHaveBeenCalledWith({
            message:
                "Too many requests. Please try again later."
        });

        expect(next).not.toHaveBeenCalled();
    });

    test("Should execute Redis Lua script with correct arguments", async () => {

        redisConnection.eval.mockResolvedValue(1);

        await rateLimit()(req, res, next);

        expect(redisConnection.eval)
            .toHaveBeenCalledTimes(1);

        expect(redisConnection.eval)
            .toHaveBeenCalledWith(
                expect.any(String),
                1,
                "rate-limit:user-1",
                60
            );
    });

    test("Should support custom request limit", async () => {

        redisConnection.eval.mockResolvedValue(4);

        await rateLimit(3, 30)(req, res, next);

        expect(res.status).toHaveBeenCalledWith(429);

        expect(next).not.toHaveBeenCalled();
    });

    test("Should support custom expiration window", async () => {

        redisConnection.eval.mockResolvedValue(1);

        await rateLimit(5, 30)(req, res, next);

        expect(redisConnection.eval)
            .toHaveBeenCalledWith(
                expect.any(String),
                1,
                "rate-limit:user-1",
                30
            );
    });

    test("Should isolate rate limit counters between users", async () => {

        redisConnection.eval.mockResolvedValue(1);

        await rateLimit()(req, res, next);

        req.user._id = "user-2";

        await rateLimit()(req, res, next);

        expect(redisConnection.eval)
            .toHaveBeenNthCalledWith(
                1,
                expect.any(String),
                1,
                "rate-limit:user-1",
                60
            );

        expect(redisConnection.eval)
            .toHaveBeenNthCalledWith(
                2,
                expect.any(String),
                1,
                "rate-limit:user-2",
                60
            );
    });

    test("Should return 503 when Redis is unavailable", async () => {

        redisConnection.eval.mockRejectedValue(
            new Error("Redis unavailable")
        );

        await rateLimit()(req, res, next);

        expect(res.status).toHaveBeenCalledWith(503);

        expect(res.json).toHaveBeenCalledWith({
            message:
                "Rate limiting service temporarily unavailable"
        });

        expect(next).not.toHaveBeenCalled();
    });

    test("Should allow requests below the configured limit", async () => {

        redisConnection.eval.mockResolvedValue(4);

        await rateLimit(5, 60)(req, res, next);

        expect(next).toHaveBeenCalledTimes(1);

        expect(res.status).not.toHaveBeenCalled();
    });

});