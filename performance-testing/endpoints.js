import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";

const target = __ENV.ENDPOINT || "health";
const vus = Number(__ENV.VUS || 5);
const allowed = ["health", "listing", "metadata", "search", "cached-ask", "uncached-ask"];
if (!allowed.includes(target)) throw new Error("Unknown ENDPOINT");
if (target === "uncached-ask" ? vus !== 1 : ![5, 10, 25, 50, 100].includes(vus)) {
  throw new Error("Use the documented VU steps, or 1 for uncached-ask");
}
const origin = __ENV.BASE_URL || "http://127.0.0.1:5000";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw new Error("Use the local isolated API");
if (target !== "health" && !__ENV.TEST_TOKEN) throw new Error("A disposable test user token is required");
if (!["health", "listing"].includes(target) && !/^[a-f\d]{24}$/i.test(__ENV.DOCUMENT_ID || "")) {
  throw new Error("Provide a ready fixture document ID");
}

const allowedHttp = http.expectedStatuses(200, 429);
const throttled = new Counter("rate_limited");
const rejected = new Rate("throttled_fraction");
const unexpected = new Rate("unexpected_failure");
const successful = new Trend("successful_latency", true);
export const options = {
  scenarios: { endpoint: target === "uncached-ask"
    ? { executor: "shared-iterations", vus: 1, iterations: 1, maxDuration: "5m" }
    : { executor: "constant-vus", vus, duration: __ENV.DURATION || "30s" } },
  maxRedirects: 0,
  summaryTrendStats: ["avg", "med", "p(90)", "p(95)", "p(99)", "max"],
  thresholds: { unexpected_failure: ["rate==0"], throttled_fraction: ["rate==0"] }
};
export default function () {
  const path = "/api/documents";
  const doc = path + "/" + __ENV.DOCUMENT_ID;
  const paths = { health: "/", listing: path, metadata: doc, search: doc + "/search",
    "cached-ask": doc + "/ask", "uncached-ask": doc + "/ask" };
  const question = __ENV.QUESTION || "How many blue sensors are in cabinet Aspen?";
  let body;
  if (target === "search") body = { query: question };
  if (target === "cached-ask") body = { question };
  if (target === "uncached-ask") body = { question: question + " (request " + Date.now() + ")" };
  const headers = { "Content-Type": "application/json" };
  if (__ENV.TEST_TOKEN) headers.Authorization = "Bearer " + __ENV.TEST_TOKEN;
  const params = { headers, timeout: "4m", tags: { name: target }, responseCallback: allowedHttp };
  const res = body ? http.post(origin + paths[target], JSON.stringify(body), params) : http.get(origin + paths[target], params);
  const limited = res.status === 429 && target.endsWith("-ask");
  throttled.add(limited ? 1 : 0);
  rejected.add(limited);
  let valid = res.status === 200;
  if (valid && target.endsWith("-ask")) valid = res.json("cached") === (target === "cached-ask") && Boolean(res.json("answer"));
  if (valid && target === "search") valid = Boolean(res.json("results").length);
  unexpected.add(!valid && !limited);
  check(res, { "success or expected throttle": () => valid || limited });
  if (valid) successful.add(res.timings.duration);
  sleep(1);
}
