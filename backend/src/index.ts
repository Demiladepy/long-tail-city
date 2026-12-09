import "dotenv/config";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { creditStats, topSolanaPools } from "./coingecko.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const mocksDir = path.resolve(here, "../../docs/mocks");
const mock = async (name: string) =>
  JSON.parse(await readFile(path.join(mocksDir, name), "utf8"));

const app = Fastify({ logger: true });
await app.register(cors, { origin: true });

app.get("/health", async () => ({ ok: true, ...creditStats() }));

// Mock endpoints: the app and wallet people build against these first.
app.get("/city", async () => mock("city.json"));
app.get("/building/:id/check", async () => mock("building-check.json"));
app.get("/block/:wallet", async () => mock("block.json"));

// First real call, to prove the key and call logging work.
app.get("/debug/pools", async () => topSolanaPools());

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: "0.0.0.0" });
