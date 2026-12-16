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
        return this.sendJSON(device, { ...effectState, transition: 0 });
      }),
    );
    console.log("WLED Storm triggered!");
  }

  // Run per-device-track cue effects.
  // STORM_FLASH devices are synchronized via a single global coordinator loop so
  // all actively-flashing devices receive white/dark signals in the same
  // Promise.allSettled call. Non-STORM_FLASH cues run per-device independently.
  async playEffectsAtCues(
    tracks: Array<{ deviceName: string; cues: Array<{ startMs: number; endMs: number; effect: string }> }>,
    durationMs: number,
    startTime = Date.now(),
  ): Promise<void> {
    const FLASH_ON_MS = 20;
    const MIN_OFF_MS = 60;
    const MAX_OFF_MS = 180;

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
    const activeTracks = tracks.filter((t) => t.cues.length > 0);

    if (activeTracks.length === 0) {
      const remaining = deadline - Date.now();
      if (remaining > 0) await sleep(remaining);
      return;
    }

    // Pre-darken all participating devices upfront
    const participants = activeTracks
      .map((t) => this.devices.find((d) => d.name === t.deviceName))
      .filter((d): d is WLEDDevice => d !== undefined);
    if (participants.length > 0) {
      await Promise.allSettled(participants.map((d) => this.sendJSON(d, dark, 500)));
    }

    // Global STORM_FLASH coordinator — all devices that have an active STORM_FLASH
    // cue at the current moment receive white/dark in the same allSettled call so
    // they flash in unison regardless of when their individual cue intervals started.
    const flashCoordinator = async () => {
      while (Date.now() < deadline) {
        const elapsed = Date.now() - startTime;
        const flashDevices = activeTracks
          .filter((t) =>
            t.cues.some(
              (c) => c.effect === "STORM_FLASH" && elapsed >= c.startMs && elapsed < c.endMs,
            ),
          )
          .map((t) => this.devices.find((d) => d.name === t.deviceName))
          .filter((d): d is WLEDDevice => d !== undefined);

        if (flashDevices.length === 0) {
          await sleep(50);
          continue;
        }

        void Promise.allSettled(flashDevices.map((d) => this.sendJSON(d, white, 500)));
        await sleep(FLASH_ON_MS);
        void Promise.allSettled(flashDevices.map((d) => this.sendJSON(d, dark, 500)));
        const offMs = MIN_OFF_MS + Math.random() * (MAX_OFF_MS - MIN_OFF_MS);
        const rem = deadline - Date.now();
        if (rem > 0) await sleep(Math.min(offMs, rem));
      }
    };

    // Per-device loops for non-STORM_FLASH cues only — independent, no sync needed
    const deviceLoops = activeTracks.map(async (track) => {
      const device = this.devices.find((d) => d.name === track.deviceName);
      if (!device) return;

      const nonFlashCues = track.cues
        .filter((c) => c.effect !== "STORM_FLASH")
        .sort((a, b) => a.startMs - b.startMs);

      for (const cue of nonFlashCues) {
        const waitUntilStart = startTime + cue.startMs - Date.now();
        if (waitUntilStart > 0) await sleep(Math.min(waitUntilStart, deadline - Date.now()));
        if (Date.now() >= deadline) break;

        const effectState = (getEffect(cue.effect)?.state ?? RED) as unknown as WLEDState;
        await this.sendJSON(device, { ...effectState, transition: 0 }, 500);

        const cueDeadline = Math.min(startTime + cue.endMs, deadline);
        const rem = cueDeadline - Date.now();
        if (rem > 0) await sleep(rem);

        if (Date.now() < deadline) {
          void this.sendJSON(device, dark, 500);
        }
      }
    });

    await Promise.all([flashCoordinator(), ...deviceLoops]);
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
      await this.sendJSON(device, { ...effectState, transition: 0 });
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
