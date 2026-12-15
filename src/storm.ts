import { sonos, snapshotSonos, fadeVolume, playEffect } from "./sonos.js";
import { EVENTS } from "./common/constants.js";
import { sleep } from "./common/helpers.js";
import { pauhanaWLED } from "./wled.js";
import { pauhanaGovee } from "./govee.js";
import { seekVideo } from "./video.js";
import { getEventSettings } from "./eventSettings.js";

// Hue lightning effects commented out in original code (lines 30-32)
// import { setLights } from "./hue.js";
// const ALL_LIGHTS = [1, 2, 3, 4];

export async function summonStorm(): Promise<void> {
  const { volume, durationSec, videoSeekTime, deviceTracks, cueOffsetSec } = getEventSettings().STORM;

  if (videoSeekTime) await seekVideo(videoSeekTime);

  pauhanaWLED.assignZones({ storm: (deviceTracks ?? []).map((t) => t.deviceName) });

  const snap = await snapshotSonos();
  const eventVolume = Math.max(snap.volume, volume);

  // Take snapshots before audio starts so they don't delay the cue timer
  await Promise.all([pauhanaWLED.saveSnapshot(), pauhanaGovee.saveSnapshot()]);

  const { uri } = EVENTS.STORM;
  await playEffect(uri, snap, eventVolume);

  // SONOS_LATENCY_MS compensates for Sonos audio buffer delay (~600ms).
  // cueOffsetSec is a user-configurable per-event nudge on top of that.
  const SONOS_LATENCY_MS = 600;
  const audioStartTime = Date.now() + SONOS_LATENCY_MS + (cueOffsetSec ?? 0) * 1000;
  const hasCues = deviceTracks?.some((t) => t.cues.length > 0);

  try {
    await Promise.all([
      hasCues
        ? pauhanaWLED.playEffectsAtCues(deviceTracks!, durationSec * 1000, audioStartTime)
        : pauhanaWLED.triggerStorm(),
      pauhanaGovee.triggerForEvent("STORM"),
    ]);

    if (!hasCues) await sleep(durationSec * 1000);

    await sonos.selectQueue();
    if (snap.track?.uri) {
      await sonos.selectTrack(snap.track.queuePosition);
      await sonos.seek(snap.track.position);
    }
  } finally {
    await Promise.all([pauhanaWLED.reset(), pauhanaGovee.reset()]);
  }

  await sonos.play();
  await fadeVolume(eventVolume, snap.volume, 5000);
}
