async function registerTestUser(
    user = testUser
) {

    return request(app)
        .post("/api/auth/register")
        .send(user);
}

async function loginTestUser(
    credentials = {
        email: testUser.email,
        password: testUser.password
    }
) {

    return request(app)
        .post("/api/auth/login")
        .send(credentials);
}

async function createAuthenticatedUser() {

    const registration = await registerTestUser();

    expect(registration.status).toBe(201);

    const login = await loginTestUser();

    expect(login.status).toBe(200);

    expect(typeof login.body.token).toBe("string");

    return login.body.token;
}

require("dotenv").config({
    path: ".env.test",
    override: true
});

const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const User = require("../../models/User");
const authRoutes = require("../../routes/authRoutes");

const app = express();

app.use(express.json());
app.use("/api/auth", authRoutes);

const TEST_URI =
    "mongodb://127.0.0.1:27028/paperpilot_test";

const testUser = {
    name: "Test User",
    email: "integration@example.com",
    password: "TestPassword123"
};

beforeAll(async () => {

    // Safety check: never connect tests to Atlas.

    if (process.env.MONGO_URI !== TEST_URI) {
        throw new Error(
            "Unsafe test database configuration"
        );
    }

    await mongoose.connect(TEST_URI, {
        serverSelectionTimeoutMS: 5000
    });

    // Ensure the unique email index exists.

    await User.init();
});

beforeEach(async () => {

    if (mongoose.connection.name !== "paperpilot_test") {
        throw new Error("Unsafe database cleanup");
    }

    await User.deleteMany({});
});

afterAll(async () => {

    try {

        if (
            mongoose.connection.readyState === 1 &&
            mongoose.connection.name === "paperpilot_test"
        ) {
            await User.deleteMany({});
        }

    } finally {

        await mongoose.disconnect();
    }
});

describe("POST /api/auth/register", () => {

    test("Should register a new user successfully", async () => {

        const response = await registerTestUser();

        expect(response.status).toBe(201);

        expect(response.body.message)
            .toBe("User registered successfully");

        expect(response.body.user).toMatchObject({
            name: testUser.name,
            email: testUser.email
        });

        expect(response.body.user.id).toBeDefined();

        expect(response.body.user.password)
            .toBeUndefined();

        const user = await User.findOne({
            email: testUser.email
        });

        expect(user).not.toBeNull();

        expect(String(user._id))
            .toBe(response.body.user.id);
    });


    test("Should reject duplicate email registration", async () => {

        const first = await registerTestUser();

        expect(first.status).toBe(201);

        const response = await registerTestUser();

        expect(response.status).toBe(409);

        expect(response.body.message)
            .toBe("User already exists");

        expect(
            await User.countDocuments({
                email: testUser.email
            })
        ).toBe(1);
    });


    test("Should reject registration without name", async () => {

        const response = await registerTestUser({
            email: testUser.email,
            password: testUser.password
        });

        expect(response.status).toBe(400);

        expect(await User.countDocuments()).toBe(0);
    });


    test("Should reject registration without email", async () => {

        const response = await registerTestUser({
            name: testUser.name,
            password: testUser.password
        });

        expect(response.status).toBe(400);

        expect(await User.countDocuments()).toBe(0);
    });


    test("Should reject registration without password", async () => {

        const response = await registerTestUser({
            name: testUser.name,
            email: testUser.email
        });

        expect(response.status).toBe(400);

        expect(await User.countDocuments()).toBe(0);
    });


    test("Should reject invalid email format", async () => {

        const response = await registerTestUser({
            ...testUser,
            email: "invalid-email"
        });

        expect(response.status).toBe(400);

        expect(response.body.message)
            .toBe("Invalid email format");

        expect(await User.countDocuments()).toBe(0);
    });


    test("Should store a hashed password in MongoDB", async () => {

        const response = await registerTestUser();

        expect(response.status).toBe(201);

        const user = await User.findOne({
            email: testUser.email
        });

        expect(user).not.toBeNull();

        expect(user.password)
            .not.toBe(testUser.password);

        const passwordMatches = await bcrypt.compare(
            testUser.password,
            user.password
        );

        expect(passwordMatches).toBe(true);
    });

});


describe("POST /api/auth/login", () => {

    test("Should login with valid credentials", async () => {

        const registration = await registerTestUser();

        expect(registration.status).toBe(201);

        const response = await loginTestUser();

        expect(response.status).toBe(200);

        expect(response.body.message)
            .toBe("login successful");

        expect(typeof response.body.token)
            .toBe("string");

        expect(response.body.user.email)
            .toBe(testUser.email);

        expect(response.body.user.password)
            .toBeUndefined();
    });


    test("Should reject incorrect password", async () => {

        const registration = await registerTestUser();

        expect(registration.status).toBe(201);

        const response = await loginTestUser({
            email: testUser.email,
            password: "WrongPassword123"
        });

        expect(response.status).toBe(401);

        expect(response.body.message)
            .toBe("invalid email or password");

        expect(response.body.token).toBeUndefined();
    });


    test("Should reject nonexistent email", async () => {

        const response = await loginTestUser({
            email: "unknown@example.com",
            password: "TestPassword123"
        });

        expect(response.status).toBe(401);

        expect(response.body.message)
            .toBe("invalid email or password");
    });


    test("Should reject login without email", async () => {

        const response = await loginTestUser({
            password: testUser.password
        });

        expect(response.status).toBe(400);

        expect(response.body.message)
            .toBe("Email and password are required");
    });


    test("Should reject login without password", async () => {

        const response = await loginTestUser({
            email: testUser.email
        });

        expect(response.status).toBe(400);

        expect(response.body.message)
            .toBe("Email and password are required");
    });


    test("Should generate a valid JWT with correct user ID", async () => {

        const registration = await registerTestUser();

        expect(registration.status).toBe(201);

        const response = await loginTestUser();

        expect(response.status).toBe(200);

        const decoded = jwt.verify(
            response.body.token,
            process.env.JWT_SECRET
        );

        expect(decoded.userId)
            .toBe(response.body.user.id);

        expect(decoded.exp).toBeDefined();

        expect(decoded.exp - decoded.iat)
            .toBe(7 * 24 * 60 * 60);
    });

});


describe("GET /api/auth/me", () => {

    test("Should return the authenticated user profile", async () => {

        const token = await createAuthenticatedUser();

        const response = await request(app)
            .get("/api/auth/me")
            .set("Authorization", `Bearer ${token}`);

        expect(response.status).toBe(200);

        expect(response.body.user.email)
            .toBe(testUser.email);

        expect(response.body.user.name)
            .toBe(testUser.name);
    });


    test("Should reject request without JWT", async () => {

        const response = await request(app)
            .get("/api/auth/me");

        expect(response.status).toBe(401);

        expect(response.body.message)
            .toBe("you are not authorized");
    });


    test("Should reject an invalid JWT", async () => {

        const response = await request(app)
            .get("/api/auth/me")
            .set(
                "Authorization",
                "Bearer invalid-token"
            );

        expect(response.status).toBe(401);

        expect(response.body.message)
            .toBe("invalid or expired token");
    });


    test("Should reject a tampered JWT signature", async () => {

        const token = await createAuthenticatedUser();

        const parts = token.split(".");

        // Modify the first character of the signature.

        const firstCharacter =
            parts[2][0] === "A" ? "B" : "A";

        parts[2] =
            firstCharacter + parts[2].slice(1);

        const tamperedToken = parts.join(".");

        const response = await request(app)
            .get("/api/auth/me")
            .set(
                "Authorization",
                `Bearer ${tamperedToken}`
            );

        expect(response.status).toBe(401);
    });


    test("Should exclude password from profile response", async () => {

        const token = await createAuthenticatedUser();

        const response = await request(app)
            .get("/api/auth/me")
            .set("Authorization", `Bearer ${token}`);

        expect(response.status).toBe(200);

        expect(response.body.user.password)
            .toBeUndefined();
    });


    test("Should reject an expired JWT", async () => {

        const registration = await registerTestUser();

        expect(registration.status).toBe(201);

        const expiredToken = jwt.sign(
            {
                userId: registration.body.user.id
            },
            process.env.JWT_SECRET,
            {
                expiresIn: -1
            }
        );

        const response = await request(app)
            .get("/api/auth/me")
            .set(
                "Authorization",
                `Bearer ${expiredToken}`
            );

        expect(response.status).toBe(401);

        expect(response.body.message)
            .toBe("invalid or expired token");
    });


    test("Should reject valid JWT belonging to a deleted user", async () => {

        const token = await createAuthenticatedUser();

        await User.deleteOne({
            email: testUser.email
        });

        const response = await request(app)
            .get("/api/auth/me")
            .set("Authorization", `Bearer ${token}`);

        expect(response.status).toBe(401);

        expect(response.body.message)
            .toBe("User no longer exists");
    });

});