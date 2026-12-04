import { Sonos } from "sonos";
import { SONOS_STEPS } from "./common/constants.js";
import { config } from "./config.js";
import type { SonosSnapshot } from "./types/events.js";
import type { Track } from "sonos";

export const sonos = new Sonos(config.sonos.mainIp);
export const sonos2 = new Sonos(config.sonos.secondaryIp);
export const kitchen = new Sonos(config.sonos.kitchenIp);
export const porch = new Sonos(config.sonos.porchIp);
export const livingRoom = new Sonos(config.sonos.livingRoomIp);
export const NON_TIKI_SONOS = [kitchen, porch, livingRoom];

let tempMutedDevices: { device: Sonos; originalVolume: number }[] = [];

export async function snapshotSonos(device?: Sonos): Promise<SonosSnapshot> {
  const volume = await sonos.getVolume();
  const state = await sonos.getCurrentState();
  const queue = await sonos.getQueue();

  let track: Track | null = null;
  try {
    track = device ? await device.currentTrack() : await sonos.currentTrack();
  } catch {
    // Track might not be available
  }

  return {
    volume,
    state,
    track: track
      ? {
          uri: track.uri,
          position: track.position,
          queuePosition: track.queuePosition,
          artist: track.artist,
          title: track.title,
          album: track.album,
          albumArtURI: track.albumArtURI,
        }
      : null,
    queue,
  };
}

export async function isDevicePlayingTikiMusic(
  targetDevice: Sonos,
  track: Track,
): Promise<boolean> {
  const deviceCurrentTrack = await targetDevice.currentTrack();
  if (!deviceCurrentTrack) return false;
  return deviceCurrentTrack.uri === track.uri;
}

export async function muteNonTikiSonos() {
  console.log("Muting non tiki sonos devices");
  const currentTrack = await sonos.currentTrack();
  NON_TIKI_SONOS.forEach(async (device) => {
    const playingTiki = await isDevicePlayingTikiMusic(device, currentTrack);
    const originalVolume = await device.getVolume();
    if (playingTiki) {
      tempMutedDevices.push({ device, originalVolume });
      device.setVolume(1);
    }
  });
  console.log(`muted devices: ${tempMutedDevices}`);
}

export async function resetNonTikiSonos() {
  console.log("Resuming muted devices");
  tempMutedDevices.forEach(async (sonos) => {
    const { device, originalVolume } = sonos;
    device.setVolume(originalVolume);
  });
  tempMutedDevices = [];
}

export async function fadeVolume(
  from: number,
  to: number,
  durationMs: number,
): Promise<void> {
  const stepTime = durationMs / SONOS_STEPS;
  const delta = (to - from) / SONOS_STEPS;

  let vol = from;
  for (let index = 0; index < SONOS_STEPS; index++) {
    await sonos.setVolume(Math.round(vol));
    await sonos2.setVolume(Math.round(vol));
    vol += delta;
    await new Promise((r) => setTimeout(r, stepTime));
  }
}

export async function playEffect(
  uri: string,
  snap: SonosSnapshot,
  eventVolume: number,
): Promise<void> {
  await fadeVolume(snap.volume, 1, 3000);
  await sonos.setAVTransportURI(uri);
  await fadeVolume(1, eventVolume, 1500);
}
