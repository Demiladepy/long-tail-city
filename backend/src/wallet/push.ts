// Crack alerts to watchers and holders through the Expo push service.
// Text states measurements only. Never "rug", "scam", never "instant".
import { randomUUID } from "node:crypto";
import type { Device, Store } from "./store.js";

export const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
export const ALERT_CHANNEL = "building-alerts"; // high importance, created by the app
export const ALERT_CATEGORY = "crack"; // carries the "Review and sell" / "Mute this building" actions

export type CrackInput = {
  building_id: string;
  liquidity_change_pct: number;
  window_min: number;
  ts: string;
  symbol?: string | null;
};

export type PushData = {
  kind: "crack";
  building_id: string;
  symbol: string | null;
  liquidity_change_pct: number;
  alert_id: string;
  crack_ts: string;
  sent_at: string;
  action: "exit";
  test: boolean;
};

export type PushDeps = {
  store: Store;
  fetch: typeof fetch;
  now: () => Date;
  accessToken?: string;
  log?: (m: string) => void;
};

export function crackText(c: CrackInput, test: boolean) {
  const pct = Math.round(c.liquidity_change_pct);
  const who = c.symbol ? `$${c.symbol}` : "A building on your block";
  const minutes = Math.max(1, Math.round(c.window_min));
  return {
    title: `${test ? "Test alert · " : ""}${who} · liquidity ${pct < 0 ? "−" : "+"}${Math.abs(pct)}% in ${minutes} min`,
    body: test
      ? "This is a test alert you asked for. No market event happened. Tap to see the sell sheet."
      : "Tap to review a prepared sell. You confirm it in your wallet.",
  };
}

export function createPusher(deps: PushDeps) {
  const log = deps.log ?? (() => {});

  async function send(devices: Device[], c: CrackInput, test: boolean) {
    if (!devices.length) return { alert_id: null, sent: 0 };
    const alertId = randomUUID();
    const sentAt = deps.now().toISOString();
    const { title, body } = crackText(c, test);
    const messages = devices.map((d) => {
      const data: PushData = {
        kind: "crack",
        building_id: c.building_id,
        symbol: c.symbol ?? null,
        liquidity_change_pct: c.liquidity_change_pct,
        alert_id: alertId,
        crack_ts: c.ts,
        sent_at: sentAt,
        action: "exit",
        test,
      };
      return {
        to: d.expo_push_token,
        title,
        body,
        data,
        sound: "default",
        priority: "high",
        channelId: ALERT_CHANNEL,
        categoryId: ALERT_CATEGORY,
      };
    });

    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
    if (deps.accessToken) headers.authorization = `Bearer ${deps.accessToken}`;
    // Expo accepts up to 100 messages per request.
    for (let i = 0; i < messages.length; i += 100) {
      const res = await deps.fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers,
        body: JSON.stringify(messages.slice(i, i + 100)),
      });
      if (!res.ok) log(`expo push failed: ${res.status}`);
    }
    for (const d of devices) {
      deps.store.addTiming({
        alert_id: alertId,
        device_id: d.device_id,
        building_id: c.building_id,
        sent_at: sentAt,
        opened_at: null,
        signed_at: null,
        signature: null,
        test,
      });
    }
    log(`${test ? "test " : ""}alert ${alertId} for ${c.building_id} -> ${devices.length} device(s)`);
    return { alert_id: alertId, sent: devices.length };
  }

  return {
    /** A real crack from the detector: alert everyone watching or holding it. */
    crack(c: CrackInput, holderWallets?: Set<string>) {
      return send(deps.store.audience(c.building_id, holderWallets), c, false);
    },
    /** "Send a test alert": labelled as a test everywhere, never counted in usage numbers. */
    test(deviceId: string, c: CrackInput) {
      const dev = deps.store.device(deviceId);
      if (!dev?.expo_push_token) throw new Error("no_push_token");
      return send([dev], c, true);
    },
  };
}

export type Pusher = ReturnType<typeof createPusher>;
