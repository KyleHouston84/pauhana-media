import { getEventSettings } from "./eventSettings.js";
import { getGoveeEffect } from "./goveeEffects.js";

const API_BASE = "https://developer-api.govee.com/v1";

export interface GoveeDevice {
  device: string;
  model: string;
  deviceName: string;
  controllable: boolean;
  retrievable: boolean;
  supportCmds: string[];
}

export interface GoveeDeviceState {
  online: boolean;
  on: boolean;
  brightness: number;
  color: { r: number; g: number; b: number };
  colorTem?: number;
}

interface GoveeSnapshot {
  device: GoveeDevice;
  state: GoveeDeviceState;
}

export class PauHanaGovee {
  devices: GoveeDevice[] = [];
  snapshot: Record<string, GoveeSnapshot> = {};

  private apiKey(): string {
    return process.env.GOVEE_API_KEY ?? "";
  }

  private async request<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        "Govee-API-Key": this.apiKey(),
        "Content-Type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Govee API ${response.status}: ${await response.text()}`);
    return response.json() as T;
  }

  async discover(): Promise<GoveeDevice[]> {
    const data = await this.request<{ data: { devices: GoveeDevice[] } }>("GET", "/devices");
    this.devices = data.data.devices;
    console.log("Govee devices:", this.devices.map((d) => `${d.deviceName} (${d.model})`));
    return this.devices;
  }

  async getDeviceState(device: GoveeDevice): Promise<GoveeDeviceState> {
    const data = await this.request<{ data: { properties: Record<string, unknown>[] } }>(
      "GET",
      `/devices/state?device=${encodeURIComponent(device.device)}&model=${device.model}`,
    );
    const props = data.data.properties;
    const online = (props.find((p) => "online" in p) as { online: boolean } | undefined)?.online ?? false;
    const on = (props.find((p) => "powerState" in p) as { powerState: string } | undefined)?.powerState === "on";
    const brightness = (props.find((p) => "brightness" in p) as { brightness: number } | undefined)?.brightness ?? 100;
    const color = (props.find((p) => "color" in p) as { color: { r: number; g: number; b: number } } | undefined)?.color ?? { r: 255, g: 255, b: 255 };
    const colorTem = (props.find((p) => "colorTemInKelvin" in p) as { colorTemInKelvin: number } | undefined)?.colorTemInKelvin;
    return { online, on, brightness, color, colorTem };
  }

  private async control(device: GoveeDevice, cmd: { name: string; value: unknown }) {
    await this.request("PUT", "/devices/control", { device: device.device, model: device.model, cmd });
  }

  async setPower(device: GoveeDevice, on: boolean) {
    await this.control(device, { name: "turn", value: on ? "on" : "off" });
  }

  async setBrightness(device: GoveeDevice, brightness: number) {
    await this.control(device, { name: "brightness", value: Math.max(1, Math.min(100, brightness)) });
  }

  async setColor(device: GoveeDevice, r: number, g: number, b: number) {
    await this.control(device, { name: "color", value: { r, g, b } });
  }

  async setColorTem(device: GoveeDevice, colorTem: number) {
    await this.control(device, { name: "colorTem", value: colorTem });
  }

  async applyEffect(device: GoveeDevice, effectName: string) {
    const effect = getGoveeEffect(effectName);
    if (!effect) { console.error(`Govee effect "${effectName}" not found`); return; }
    if (effect.color) await this.setColor(device, effect.color.r, effect.color.g, effect.color.b);
    if (effect.brightness !== undefined) await this.setBrightness(device, effect.brightness);
    if (effect.colorTem !== undefined) await this.setColorTem(device, effect.colorTem);
  }

  async saveSnapshot(): Promise<void> {
    for (const device of this.devices) {
      try {
        const state = await this.getDeviceState(device);
        this.snapshot[device.device] = { device, state };
      } catch (err) {
        console.error(`Failed to snapshot Govee ${device.deviceName}:`, err);
      }
    }
  }

  async reset(): Promise<void> {
    for (const snap of Object.values(this.snapshot)) {
      try {
        const { device, state } = snap;
        if (state.color) await this.setColor(device, state.color.r, state.color.g, state.color.b);
        if (state.colorTem) await this.setColorTem(device, state.colorTem);
        await this.setBrightness(device, state.brightness);
        await this.setPower(device, state.on);
      } catch (err) {
        console.error(`Failed to reset Govee device:`, err);
      }
    }
    console.log("Govee snapshot reset complete");
  }

  async triggerForEvent(eventType: string): Promise<void> {
    const assignments = getEventSettings()[eventType]?.govee?.devices ?? [];
    for (const assignment of assignments) {
      const device = this.devices.find((d) => d.deviceName === assignment.name);
      if (!device) { console.warn(`Govee device "${assignment.name}" not found`); continue; }
      try {
        await this.applyEffect(device, assignment.effect);
      } catch (err) {
        console.error(`Failed to apply Govee effect to ${assignment.name}:`, err);
      }
    }
  }
}

export const pauhanaGovee = new PauHanaGovee();
