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
  const { volume, durationSec, videoSeekTime, flashCues } = getEventSettings().STORM;

  if (videoSeekTime) await seekVideo(videoSeekTime);

  pauhanaWLED.assignZones({ storm: getEventSettings().STORM.wled.devices.map((d) => d.name) });

  const snap = await snapshotSonos();
  const eventVolume = Math.max(snap.volume, volume);

  // Take snapshots before audio starts so they don't delay the cue timer
  await Promise.all([pauhanaWLED.saveSnapshot(), pauhanaGovee.saveSnapshot()]);

  const { uri } = EVENTS.STORM;
  await playEffect(uri, snap, eventVolume);

  // Sonos buffers ~500-700ms between the API call returning and audio actually
  // coming out of the speakers. Shift the cue reference forward to compensate.
  const SONOS_LATENCY_MS = 600;
  const audioStartTime = Date.now() + SONOS_LATENCY_MS;

  try {
    await Promise.all([
      flashCues?.length
        ? pauhanaWLED.flashAtCues(flashCues, durationSec * 1000, audioStartTime)
        : pauhanaWLED.triggerStorm(),
      pauhanaGovee.triggerForEvent("STORM"),
    ]);

    if (!flashCues?.length) await sleep(durationSec * 1000);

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
