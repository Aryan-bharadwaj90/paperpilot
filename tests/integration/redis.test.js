const crypto = require("node:crypto");

const redis = require("../../config/redis");

const rateLimit = require(
    "../../middleware/rateLimitMiddleware"
);

const {
    getCache,
    setCache,
    deleteCache
} = require("../../services/cacheService");

describe("Real Redis integration tests", () => {

    const prefix =
        `paperpilot-test:${crypto.randomUUID()}`;

    const keys = new Set();

    function testKey(name) {

        const key = `${prefix}:${name}`;

        keys.add(key);

        return key;
    }

    afterAll(async () => {

        if (keys.size > 0) {
            await redis.del(...keys);
        }

        await redis.quit();
    });

    test("Should store and retrieve cached data", async () => {

        const key = testKey("storage");

        await setCache(key, "Test answer", 60);

        const result = await getCache(key);

        expect(result).toBe("Test answer");
    });

    test("Should delete cached data", async () => {

        const key = testKey("deletion");

        await setCache(key, "Test answer", 60);

        await deleteCache(key);

        expect(await getCache(key)).toBeNull();
    });

    test("Should apply default TTL", async () => {

        const key = testKey("default-ttl");

        await setCache(key, "Test answer");

        const ttl = await redis.ttl(key);

        expect(ttl).toBeGreaterThan(0);

        expect(ttl).toBeLessThanOrEqual(300);
    });

    test("Should expire cached data automatically", async () => {

        const key = testKey("expiration");

        await setCache(key, "Temporary answer", 1);

        expect(await getCache(key))
            .toBe("Temporary answer");

        await new Promise(
            resolve => setTimeout(resolve, 1500)
        );

        expect(await getCache(key)).toBeNull();
    });

    test("Should allow only 10 out of 20 concurrent requests", async () => {

        const userId = `${prefix}:concurrent-user`;

        keys.add(`rate-limit:${userId}`);

        const middleware = rateLimit(10, 60);

        const requests = Array.from(
            { length: 20 },
            async () => {

                const req = {
                    user: { _id: userId }
                };

                const res = {
                    status: jest.fn().mockReturnThis(),
                    json: jest.fn()
                };

                const next = jest.fn();

                await middleware(req, res, next);

                return {
                    allowed: next.mock.calls.length === 1,
                    blocked: res.status.mock.calls.some(
                        call => call[0] === 429
                    )
                };
            }
        );

        const results = await Promise.all(requests);

        expect(
            results.filter(r => r.allowed)
        ).toHaveLength(10);

        expect(
            results.filter(r => r.blocked)
        ).toHaveLength(10);

        const count = await redis.get(
            `rate-limit:${userId}`
        );

        expect(Number(count)).toBe(20);

        expect(
            await redis.ttl(`rate-limit:${userId}`)
        ).toBeGreaterThan(0);
    });

    test("Should repair a counter without expiration", async () => {

        const userId = `${prefix}:repair-user`;

        const key = `rate-limit:${userId}`;

        keys.add(key);

        await redis.set(key, "3");

        expect(await redis.ttl(key)).toBe(-1);

        const req = {
            user: { _id: userId }
        };

        const res = {
            status: jest.fn().mockReturnThis(),
            json: jest.fn()
        };

        const next = jest.fn();

        await rateLimit(10, 60)(req, res, next);

        expect(next).toHaveBeenCalledTimes(1);

        expect(Number(await redis.get(key))).toBe(4);

        expect(await redis.ttl(key)).toBeGreaterThan(0);
    });

    test("Should reset the rate limit after expiration", async () => {

        const userId = `${prefix}:reset-user`;

        const key = `rate-limit:${userId}`;

        keys.add(key);

        const middleware = rateLimit(1, 1);

        async function sendRequest() {

            const req = {
                user: { _id: userId }
            };

            const res = {
                status: jest.fn().mockReturnThis(),
                json: jest.fn()
            };

            const next = jest.fn();

            await middleware(req, res, next);

            return { res, next };
        }

        const first = await sendRequest();

        expect(first.next).toHaveBeenCalledTimes(1);

        const second = await sendRequest();

        expect(second.res.status)
            .toHaveBeenCalledWith(429);

        await new Promise(
            resolve => setTimeout(resolve, 1500)
        );

        const third = await sendRequest();

        expect(third.next).toHaveBeenCalledTimes(1);
    });

});