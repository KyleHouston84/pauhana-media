import axios from "axios";
import { readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { discoverWLED } from "./utils/discoverWLED.js";
import { RED, STORM_FLASH } from "./json/wledStates.js";
import { getEffect } from "./effectLibrary.js";
import { getEventSettings } from "./eventSettings.js";
import { sleep } from "./common/helpers.js";
import type {
  WLEDDevice,
  WLEDState,
  WLEDZoneType,
  WLEDZones,
} from "./types/wled.js";

const DEVICE_STORE_PATH = join(process.cwd(), "wled-devices.json");

function loadStoredDevices(): WLEDDevice[] {
  try {
    return JSON.parse(readFileSync(DEVICE_STORE_PATH, "utf8")) as WLEDDevice[];
  } catch {
    return [];
  }
}

function saveDevices(devices: WLEDDevice[]): void {
  try {
    writeFileSync(DEVICE_STORE_PATH, JSON.stringify(devices, null, 2));
  } catch (err) {
    console.error("Failed to save WLED device list:", err);
  }
}

interface WLEDSnapshotEntry {
  device: WLEDDevice;
  state: WLEDState;
}

export class PauHanaWLED {
  devices: WLEDDevice[];
  zones: WLEDZones;
  snapshot: Record<string, WLEDSnapshotEntry>;

  constructor() {
    this.devices = loadStoredDevices(); // seed from last known device list
    this.zones = {
      volcano: [],
      storm: [],
      ambient: [],
    };
    this.snapshot = {};
  }

  async discover(): Promise<WLEDDevice[]> {
    const fresh = await discoverWLED();

    // Merge: fresh discovery wins for any device it found by IP or name.
    // Stored devices are kept as fallback only if neither their IP nor their
    // name appears in the fresh scan — this handles both transient WiFi blips
    // (same IP, temporarily offline) and IP address changes (same name, new IP).
    const freshIPs = new Set(fresh.map((d) => d.ip));
    const freshNames = new Set(fresh.map((d) => d.name));
    const stored = loadStoredDevices();
    const fallback = stored.filter((d) => !freshIPs.has(d.ip) && !freshNames.has(d.name));
    this.devices = [...fresh, ...fallback];

    if (this.devices.length > 0) {
      console.log("WLED devices:", this.devices);
    } else {
      console.log("No WLED devices found");
    }

    saveDevices(this.devices);
    return this.devices;
  }

  persistDevices(): void {
    saveDevices(this.devices);
  }

  // Assign devices to zones by name (or manually)
  assignZones(zoneMapping: Record<string, string[]> = {}): void {
    // Reset zones
    Object.keys(this.zones).forEach(
      (zone) => (this.zones[zone as WLEDZoneType] = []),
    );

    this.devices.forEach((device) => {
      for (const [zone, names] of Object.entries(zoneMapping)) {
        if (names.includes(device.name)) {
          this.zones[zone as WLEDZoneType].push(device);
        }
      }
    });
  }

  // Send command to a single WLED device
  async sendCommand(device: WLEDDevice, command: string): Promise<void> {
    try {
      await axios.get(`http://${device.ip}/win&T=${command}`, { timeout: 500 });
    } catch (e) {
      console.error(`Failed to send command to ${device.name} at ${device.ip}`);
    }
  }

  // Send json command to a single WLED device
  async sendJSON(device: WLEDDevice, json: WLEDState, timeoutMs = 3000): Promise<void> {
    try {
      await axios.post<WLEDState>(`http://${device.ip}/json/state`, json, { timeout: timeoutMs });
    } catch (error) {
      console.error(`Failed to send JSON to ${device.name} (${device.ip}):`, error);
    }
  }

  async saveSnapshot(): Promise<boolean> {
    for (const device of this.devices) {
      try {
        const res = await axios.get<WLEDState>(
          `http://${device.ip}/json/state`,
          { timeout: 3000 },
        );
        if (res.data) {
          this.snapshot[device.ip] = { device: device, state: res.data };
        }
      } catch (error) {
        console.error("Error saving snapshot", error);
      }
    }
    return true;
  }

  // Trigger storm effect on ALL devices in parallel so they flash in unison.
  // Devices with a storm assignment use their configured effect; unassigned devices
  // get STORM_FLASH (white strobe) so the whole bar participates.
  async triggerStorm(): Promise<void> {
    await this.saveSnapshot();
    const assignments = getEventSettings().STORM.wled.devices;
    await Promise.allSettled(
      this.devices.map((device) => {
        const assignment = assignments.find((a) => a.name === device.name);
        const effectState = (
          assignment
            ? (getEffect(assignment.effect)?.state ?? STORM_FLASH)
            : STORM_FLASH
        ) as unknown as WLEDState;
        return this.sendJSON(device, effectState);
      }),
    );
    console.log("WLED Storm triggered!");
  }

  // Strobe all devices in unison during specified intervals (ms from event start).
  // startTime should be recorded right when audio begins so cue timing is anchored
  // to audio start rather than snapshot/setup time.
  async flashAtCues(
    intervals: Array<{ startMs: number; endMs: number; devices?: string[] }>,
    durationMs: number,
    startTime = Date.now(),
  ): Promise<void> {
    // Fire-and-forget sends — sleep() controls timing, not HTTP round-trips.
    // Each device gets ~20ms on and 60-180ms off, giving crisp camera-flash pops.
    const FLASH_ON_MS = 20;
    const MIN_OFF_MS = 60;
    const MAX_OFF_MS = 180;

    // Solid black via color rather than on:false or bri:0 — keeps device in
    // "on" state so WLED never triggers its saved-effect restore on power cycle.
    const dark: WLEDState = {
      on: true, bri: 255, transition: 0,
      seg: [
        { id: 0, fx: 0, col: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]] },
        { id: 1, fx: 0, col: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]] },
        { id: 2, fx: 0, col: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]] },
      ],
    };
    const white: WLEDState = {
      on: true, bri: 255, transition: 0,
      seg: [
        { id: 0, fx: 0, col: [[255, 255, 255, 0], [0, 0, 0, 0], [0, 0, 0, 0]] },
        { id: 1, fx: 0, col: [[255, 255, 255, 0], [0, 0, 0, 0], [0, 0, 0, 0]] },
        { id: 2, fx: 0, col: [[255, 255, 255, 0], [0, 0, 0, 0], [0, 0, 0, 0]] },
      ],
    };

    const deadline = startTime + durationMs;
    const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs);

    await Promise.allSettled(this.devices.map((d) => this.sendJSON(d, dark, 500)));

    for (const { startMs, endMs, devices } of sorted) {
      const waitUntilStart = startTime + startMs - Date.now();
      if (waitUntilStart > 0) await sleep(Math.min(waitUntilStart, deadline - Date.now()));
      if (Date.now() >= deadline) break;

      const intervalDeadline = Math.min(startTime + endMs, deadline);
      // undefined devices = all; named devices = filter to those only
      const targets = devices?.length
        ? this.devices.filter((d) => devices.includes(d.name))
        : this.devices;

      while (Date.now() + FLASH_ON_MS < intervalDeadline) {
        void Promise.allSettled(targets.map((d) => this.sendJSON(d, white, 500)));
        await sleep(FLASH_ON_MS);
        void Promise.allSettled(targets.map((d) => this.sendJSON(d, dark, 500)));
        const offMs = MIN_OFF_MS + Math.random() * (MAX_OFF_MS - MIN_OFF_MS);
        const remaining = intervalDeadline - Date.now();
        if (remaining > 0) await sleep(Math.min(offMs, remaining));
      }
    }

    const remaining = deadline - Date.now();
    if (remaining > 0) await sleep(remaining);
    console.log("WLED interval flash complete");
  }

  // Apply assigned effects during cue windows (e.g. eruption glow on/off).
  // Devices run their effect during each interval and go dark between intervals.
  async runEffectsAtCues(
    intervals: Array<{ startMs: number; endMs: number; devices?: string[] }>,
    durationMs: number,
    deviceEffects: Array<{ name: string; effect: string }>,
    startTime = Date.now(),
  ): Promise<void> {
    const dark: WLEDState = {
      on: true, bri: 255, transition: 0,
      seg: [
        { id: 0, fx: 0, col: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]] },
        { id: 1, fx: 0, col: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]] },
        { id: 2, fx: 0, col: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]] },
      ],
    };

    const deadline = startTime + durationMs;
    const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs);

    await Promise.allSettled(this.devices.map((d) => this.sendJSON(d, dark, 500)));

    for (const { startMs, endMs, devices } of sorted) {
      const waitUntilStart = startTime + startMs - Date.now();
      if (waitUntilStart > 0) await sleep(Math.min(waitUntilStart, deadline - Date.now()));
      if (Date.now() >= deadline) break;

      const targets = devices?.length
        ? this.devices.filter((d) => devices.includes(d.name))
        : this.devices;

      await Promise.allSettled(targets.map((d) => {
        const assignment = deviceEffects.find((a) => a.name === d.name);
        if (!assignment) return this.sendJSON(d, dark, 500);
        const effectState = (getEffect(assignment.effect)?.state ?? RED) as unknown as WLEDState;
        return this.sendJSON(d, effectState, 500);
      }));

      const intervalDeadline = Math.min(startTime + endMs, deadline);
      const waitUntilEnd = intervalDeadline - Date.now();
      if (waitUntilEnd > 0) await sleep(waitUntilEnd);

      if (Date.now() < deadline) {
        await Promise.allSettled(targets.map((d) => this.sendJSON(d, dark, 500)));
      }
    }

    const remaining = deadline - Date.now();
    if (remaining > 0) await sleep(remaining);
    console.log("WLED effect cues complete");
  }

  // Trigger volcano glow (per-device effect lookup)
  async volcanoGlow(): Promise<void> {
    await this.saveSnapshot();
    const assignments = getEventSettings().ERUPTION.wled.devices;
    for (const assignment of assignments) {
      const device = this.zones.volcano.find((d) => d.name === assignment.name);
      if (!device) continue;
      const effectState = (getEffect(assignment.effect)?.state ?? RED) as unknown as WLEDState;
      await this.sendJSON(device, effectState);
    }
    console.log("WLED Volcano glow triggered!");
  }

  // Reset to snapshot state
  async reset(): Promise<void> {
    for (const snap in this.snapshot) {
      const { device, state } = this.snapshot[snap];
      await this.sendJSON(device, state);
    }
    console.log("WLED snapshot reset complete");
  }
}

export const pauhanaWLED = new PauHanaWLED();
