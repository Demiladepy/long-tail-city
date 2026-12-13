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
// One source for the city, so Your Block maps holdings to the same buildings the app draws.
// Seat B: swap this for the live snapshot builder and the block follows automatically.
const snapshot = () => mock("snapshot.json");
app.get("/v1/city/snapshot", async () => snapshot());
app.get("/v1/building/:id/check", async () => mock("building-check.json"));

// Debug only. Remove or protect before this is deployed publicly.
app.get("/debug/pools", async () => topSolanaPools());
app.get("/debug/relay", async () => relayStats());

// Seat C: watch, push, flag (devnet), swap (Jupiter, mainnet).
// Also serves /v1/block/:wallet (holdings + watched + Seeker ID).
const wallet = await registerWallet(app, { buildings: async () => (await snapshot()).buildings });

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: "0.0.0.0" });

if (process.env.RELAY_ENABLED === "true") void startRelay({ onDetection: alertOnDetection(wallet.pusher, wallet.block) });
