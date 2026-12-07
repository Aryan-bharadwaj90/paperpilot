module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/tests/**/*.test.js"],
  clearMocks: true,
  restoreMocks: true,
  modulePathIgnorePatterns: ["<rootDir>/.venv/", "<rootDir>/.local/"],
  collectCoverageFrom: [
    "{app,server}.js",
    "{config,controllers,middleware,models,queues,services,utils,workers}/**/*.js"
  ],
  coverageReporters: ["text-summary", "json-summary", "lcov"]
};
