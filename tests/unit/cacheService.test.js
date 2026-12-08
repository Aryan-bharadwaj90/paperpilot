jest.mock("../../config/redis", () => ({
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn()
}));

const redisConnection = require("../../config/redis");

const {
    getCache,
    setCache,
    deleteCache
} = require("../../services/cacheService");

describe("Redis cache service", () => {

    const key = "rag:user-1:doc-1:test";

    beforeEach(() => {
        jest.resetAllMocks();
    });

    test("Should return cached data on cache hit", async () => {

        redisConnection.get.mockResolvedValue(
            "Cached answer"
        );

        const result = await getCache(key);

        expect(result).toBe("Cached answer");

        expect(redisConnection.get)
            .toHaveBeenCalledWith(key);
    });

    test("Should return null on cache miss", async () => {

        redisConnection.get.mockResolvedValue(null);

        const result = await getCache(key);

        expect(result).toBeNull();
    });

    test("Should store cache with default TTL of 300 seconds", async () => {

        redisConnection.set.mockResolvedValue("OK");

        await setCache(key, "Test answer");

        expect(redisConnection.set)
            .toHaveBeenCalledWith(
                key,
                "Test answer",
                "EX",
                300
            );
    });

    test("Should support custom TTL", async () => {

        redisConnection.set.mockResolvedValue("OK");

        await setCache(key, "Test answer", 60);

        expect(redisConnection.set)
            .toHaveBeenCalledWith(
                key,
                "Test answer",
                "EX",
                60
            );
    });

    test("Should delete the requested cache key", async () => {

        redisConnection.del.mockResolvedValue(1);

        await deleteCache(key);

        expect(redisConnection.del)
            .toHaveBeenCalledWith(key);
    });

    test("Should propagate Redis GET failures", async () => {

        redisConnection.get.mockRejectedValue(
            new Error("Redis unavailable")
        );

        await expect(getCache(key))
            .rejects.toThrow("Redis unavailable");
    });

    test("Should propagate Redis SET failures", async () => {

        redisConnection.set.mockRejectedValue(
            new Error("Redis write failed")
        );

        await expect(
            setCache(key, "Test answer")
        ).rejects.toThrow("Redis write failed");
    });

    test("Should propagate Redis DELETE failures", async () => {

        redisConnection.del.mockRejectedValue(
            new Error("Redis delete failed")
        );

        await expect(deleteCache(key))
            .rejects.toThrow("Redis delete failed");
    });

});