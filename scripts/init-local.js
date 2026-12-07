const { randomBytes } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");

const template = readFileSync(".env.example", "utf8");
const values = {
  JWT_SECRET: randomBytes(32).toString("hex"),
  AWS_ACCESS_KEY_ID: "paperpilot-local",
  AWS_SECRET_ACCESS_KEY: randomBytes(24).toString("hex")
};
const config = template.replace(/^(JWT_SECRET|AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY)=(?=\r?$)/gm,
  (_, name) => name + "=" + values[name]);
try {
  writeFileSync(".env", config, { flag: "wx", mode: 0o600 });
  console.log("Created .env for the isolated local stack.");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.log("Existing .env retained.");
}
