import { readFileSync, writeFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EFFECTS_PATH = path.join(__dirname, "../govee-effects.json");

export interface GoveeEffect {
  name: string;
  color?: { r: number; g: number; b: number };
  brightness?: number;
  colorTem?: number;
  capturedFromDevice?: string;
  createdAt: string;
}

type GoveeEffectLibrary = Record<string, GoveeEffect>;

let library: GoveeEffectLibrary = {};

try {
  library = JSON.parse(readFileSync(EFFECTS_PATH, "utf-8")) as GoveeEffectLibrary;
  console.log(`Loaded ${Object.keys(library).length} Govee effect(s)`);
} catch {
  // file doesn't exist yet
}

function persist() {
  writeFileSync(EFFECTS_PATH, JSON.stringify(library, null, 2));
}

export function getGoveeEffects(): GoveeEffectLibrary { return library; }
export function getGoveeEffect(name: string): GoveeEffect | undefined { return library[name]; }

export function saveGoveeEffect(
  name: string,
  effect: Omit<GoveeEffect, "name" | "createdAt">,
): GoveeEffect {
  library[name] = { name, ...effect, createdAt: new Date().toISOString() };
  persist();
  return library[name];
}

export function updateGoveeEffect(
  oldName: string,
  updates: Partial<Omit<GoveeEffect, "createdAt">> & { name?: string },
): GoveeEffect | null {
  if (!library[oldName]) return null;
  const newName = updates.name?.trim() || oldName;
  const existing = library[oldName];
  const updated: GoveeEffect = { ...existing, ...updates, name: newName };
  if (newName !== oldName) delete library[oldName];
  library[newName] = updated;
  persist();
  return updated;
}

export function deleteGoveeEffect(name: string): boolean {
  if (!library[name]) return false;
  delete library[name];
  persist();
  return true;
}
