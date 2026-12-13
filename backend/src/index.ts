import "dotenv/config";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { creditStats, topSolanaPools } from "./coingecko.js";
import { relayStats, startRelay } from "./relay.js";
import { alertOnDetection, registerWallet } from "./wallet/routes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const mocksDir = path.resolve(here, "../../docs/mocks");
const mock = async (name: string) =>
  JSON.parse(await readFile(path.join(mocksDir, name), "utf8"));

const app = Fastify({ logger: true });
await app.register(cors, { origin: true });

app.get("/health", async () => ({ ok: true, ...creditStats() }));

// Mock endpoints: the app and wallet people build against these first.
app.get("/v1/city/snapshot", async () => mock("snapshot.json"));
app.get("/v1/building/:id/check", async () => mock("building-check.json"));
app.get("/v1/block/:wallet", async () => mock("block.json"));

// Debug only. Remove or protect before this is deployed publicly.
app.get("/debug/pools", async () => topSolanaPools());
app.get("/debug/relay", async () => relayStats());

// Seat C: watch, push, flag (devnet), swap (Jupiter, mainnet).
const wallet = await registerWallet(app);

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: "0.0.0.0" });

if (process.env.RELAY_ENABLED === "true") void startRelay({ onDetection: alertOnDetection(wallet.pusher) });
