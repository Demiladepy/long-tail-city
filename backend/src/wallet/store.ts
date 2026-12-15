// Watches, push tokens and exit timings. Kept in memory and saved to data/wallet.json
// (data/ is git-ignored) so a restart keeps every judge's watched buildings.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export type Device = {
  device_id: string;
  expo_push_token: string | null;
  wallet: string | null;
  muted: string[]; // building ids the user muted from a notification
  registered_at: string;
};

export type ExitTiming = {
  alert_id: string;
  device_id: string;
  building_id: string;
  sent_at: string | null;
  opened_at: string | null;
  signed_at: string | null;
  signature: string | null;
  test: boolean;
};

export type WalletState = {
  watches: Record<string, string[]>; // device_id -> building ids
  devices: Record<string, Device>;
  timings: ExitTiming[];
  flags: { wallet: string; building_id: string; signature: string; at: string; test?: boolean }[];
};

const empty = (): WalletState => ({ watches: {}, devices: {}, timings: [], flags: [] });

export const MAX_WATCHES_PER_DEVICE = 50;

export function createStore(file: string | null = path.resolve(process.cwd(), "data", "wallet.json")) {
  let state = empty();
  let saving: Promise<void> = Promise.resolve();

  async function load() {
    if (!file) return;
    try {
      state = { ...empty(), ...JSON.parse(await readFile(file, "utf8")) };
    } catch {
      state = empty();
    }
  }

  function save() {
    if (!file) return Promise.resolve();
    const snapshot = JSON.stringify(state);
    saving = saving.then(async () => {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, snapshot);
    });
    return saving;
  }

  return {
    load,
    state: () => state,

    watch(deviceId: string, buildingId: string) {
      const list = (state.watches[deviceId] ??= []);
      if (!list.includes(buildingId)) {
        if (list.length >= MAX_WATCHES_PER_DEVICE) throw new Error("watch_limit");
        list.push(buildingId);
      }
      // Watching again un-mutes it.
      const dev = state.devices[deviceId];
      if (dev) dev.muted = dev.muted.filter((b) => b !== buildingId);
      void save();
      return list;
    },

    unwatch(deviceId: string, buildingId: string) {
      state.watches[deviceId] = (state.watches[deviceId] ?? []).filter((b) => b !== buildingId);
      void save();
      return state.watches[deviceId];
    },

    watched: (deviceId: string) => state.watches[deviceId] ?? [],

    register(deviceId: string, token: string | null, wallet: string | null, now: string) {
      const prev = state.devices[deviceId];
      state.devices[deviceId] = {
        device_id: deviceId,
        expo_push_token: token ?? prev?.expo_push_token ?? null,
        wallet: wallet ?? prev?.wallet ?? null,
        muted: prev?.muted ?? [],
        registered_at: prev?.registered_at ?? now,
      };
      void save();
      return state.devices[deviceId];
    },

    mute(deviceId: string, buildingId: string) {
      const dev = state.devices[deviceId];
      if (dev && !dev.muted.includes(buildingId)) dev.muted.push(buildingId);
      void save();
    },

    device: (deviceId: string) => state.devices[deviceId] ?? null,

    /** Devices that should be alerted for this building: watchers, plus holders found by `holdsWallets`. */
    audience(buildingId: string, holderWallets: Set<string> = new Set()) {
      const out: Device[] = [];
      for (const dev of Object.values(state.devices)) {
        if (!dev.expo_push_token || dev.muted.includes(buildingId)) continue;
        const watching = (state.watches[dev.device_id] ?? []).includes(buildingId);
        const holding = dev.wallet != null && holderWallets.has(dev.wallet);
        if (watching || holding) out.push(dev);
      }
      return out;
    },

    addTiming(t: ExitTiming) {
      state.timings.push(t);
      if (state.timings.length > 5000) state.timings.shift();
      void save();
    },

    updateTiming(alertId: string, deviceId: string, patch: Partial<ExitTiming>) {
      let t = state.timings.find((x) => x.alert_id === alertId && x.device_id === deviceId);
      if (!t) {
        t = {
          alert_id: alertId,
          device_id: deviceId,
          building_id: patch.building_id ?? "",
          sent_at: null,
          opened_at: null,
          signed_at: null,
          signature: null,
          test: false,
        };
        state.timings.push(t);
      }
      Object.assign(t, Object.fromEntries(Object.entries(patch).filter(([, v]) => v != null)));
      void save();
      return t;
    },

    addFlag(f: WalletState["flags"][number]) {
      state.flags.push(f);
      void save();
    },

    flush: () => saving,
  };
}

export type Store = ReturnType<typeof createStore>;

/** Usage numbers for the README: real counts and measured alert-to-exit times, from logs. */
export function usageStats(state: WalletState) {
  const seconds = (a: string | null, b: string | null) =>
    a && b ? (Date.parse(b) - Date.parse(a)) / 1000 : null;
  const real = state.timings.filter((t) => !t.test);
  // Our own smoke runs (device ids "smoke-…", flags sent with x-ltc-smoke) are not usage.
  const isSmoke = (id: string) => id.startsWith("smoke-");
  const devices = Object.entries(state.devices).filter(([id]) => !isSmoke(id)).map(([, d]) => d);
  const watches = Object.entries(state.watches).filter(([id]) => !isSmoke(id)).map(([, w]) => w);
  const toOpen = real.map((t) => seconds(t.sent_at, t.opened_at)).filter((x): x is number => x != null && x >= 0);
  const toSign = real.map((t) => seconds(t.sent_at, t.signed_at)).filter((x): x is number => x != null && x >= 0);
  const median = (xs: number[]) => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  return {
    devices: devices.length,
    devices_with_push: devices.filter((d) => d.expo_push_token).length,
    watching_devices: watches.filter((w) => w.length > 0).length,
    watches: watches.reduce((n, w) => n + w.length, 0),
    flags_planted: state.flags.filter((f) => !f.test).length,
    alerts_sent: real.filter((t) => t.sent_at).length,
    alerts_opened: toOpen.length,
    exits_signed: toSign.length,
    median_alert_to_open_s: median(toOpen),
    median_alert_to_exit_s: median(toSign),
    test_alerts: state.timings.filter((t) => t.test).length,
  };
}
