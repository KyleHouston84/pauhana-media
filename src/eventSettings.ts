import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

export interface EventWLEDDeviceAssignment {
  name: string;
  effect: string;
}

export interface EventWLEDConfig {
  devices: EventWLEDDeviceAssignment[];
}

export interface EventGoveeDeviceAssignment {
  name: string;
  effect: string;
}

export interface EventGoveeConfig {
  devices: EventGoveeDeviceAssignment[];
}

export interface CueEntry {
  startMs: number;
  endMs: number;
  effect: string;
}

export interface DeviceTrack {
  deviceName: string;
  cues: CueEntry[];
}

export interface RuntimeEventConfig {
  volume: number;
  durationSec: number;
  videoSeekTime: string | null;
  enabled: boolean;
  wled: EventWLEDConfig;
  govee?: EventGoveeConfig;
  deviceTracks?: DeviceTrack[];
  cueOffsetSec?: number;
}

const DEFAULTS: Record<string, RuntimeEventConfig> = {
  STORM: {
    volume: 10,
    durationSec: 60,
    videoSeekTime: null,
    enabled: true,
    wled: { devices: [] },
  },
  ERUPTION: {
    volume: 15,
    durationSec: 86,
    videoSeekTime: "30:41",
    enabled: true,
    wled: { devices: [] },
  },
  TIKI_FINALE: {
    volume: 10,
    durationSec: 202,
    videoSeekTime: null,
    enabled: true,
    wled: { devices: [] },
  },
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SETTINGS_PATH = path.join(__dirname, "../event-settings.json");

export function migrateWLED(wled: unknown): EventWLEDConfig {
  if (wled && typeof wled === "object") {
    const w = wled as Record<string, unknown>;
    if (Array.isArray(w.deviceNames)) {
      return {
        devices: (w.deviceNames as string[]).map((name) => ({
          name,
          effect: typeof w.effect === "string" ? w.effect : "LIGHTING",
        })),
      };
    }
    if (Array.isArray(w.devices)) {
      return w as unknown as EventWLEDConfig;
    }
  }
  return { devices: [] };
}

function migrateToDeviceTracks(raw: unknown): DeviceTrack[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const first = raw[0] as Record<string, unknown>;
  // New format: array of objects with deviceName field
  if (typeof first.deviceName === "string") {
    return raw as DeviceTrack[];
  }
  // Old flashCues format: array of objects with startMs/endMs/devices
  if (typeof first.startMs === "number") {
    const trackMap = new Map<string, CueEntry[]>();
    for (const cue of raw as Array<{ startMs: number; endMs: number; devices?: Array<{ name: string; effect: string }> }>) {
      if (!cue.devices?.length) continue;
      for (const d of cue.devices) {
        if (!trackMap.has(d.name)) trackMap.set(d.name, []);
        trackMap.get(d.name)!.push({ startMs: cue.startMs, endMs: cue.endMs, effect: d.effect });
      }
    }
    if (trackMap.size === 0) return undefined;
    return Array.from(trackMap.entries()).map(([deviceName, cues]) => ({ deviceName, cues }));
  }
  return undefined;
}

let settings: Record<string, RuntimeEventConfig> = structuredClone(DEFAULTS);

try {
  const raw = fs.readFileSync(SETTINGS_PATH, "utf8");
  const saved = JSON.parse(raw) as Record<string, Record<string, unknown>>;
  for (const [type, defaults] of Object.entries(DEFAULTS)) {
    const savedType = (saved[type] ?? {}) as Record<string, unknown>;
    const wledConfig = migrateWLED(savedType.wled ?? defaults.wled);
    settings[type] = {
      ...defaults,
      ...savedType,
      wled: wledConfig,
      deviceTracks: migrateToDeviceTracks(savedType.deviceTracks ?? savedType.flashCues),
    } as RuntimeEventConfig;
  }
} catch {
  // File doesn't exist yet — use defaults
}

export function getEventSettings(): Record<string, RuntimeEventConfig> {
  return settings;
}

export function updateEventSetting(
  type: string,
  patch: Partial<RuntimeEventConfig>,
): RuntimeEventConfig {
  settings[type] = {
    ...settings[type],
    ...patch,
    wled: patch.wled ?? settings[type].wled,
    govee: patch.govee ?? settings[type].govee,
  };
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), "utf8");
  return settings[type];
}
