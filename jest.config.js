module.exports = {

    testEnvironment: "node",

    testMatch: [
        "**/tests/**/*.test.js"
    ],

    clearMocks: true,

    restoreMocks: true,

    verbose: true,

    collectCoverageFrom: [
        "controllers/**/*.js",
        "middleware/**/*.js",
        "services/**/*.js",
        "utils/**/*.js",
        "evaluation/metric.js"
    ],

    coverageDirectory: "coverage",

    coverageReporters: [
        "text",
        "html",
        "lcov"
    ],

    testTimeout: 10000
};