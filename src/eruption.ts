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

export async function startEruption(): Promise<void> {
  const { volume, durationSec, videoSeekTime, flashCues, cueOffsetSec } = getEventSettings().ERUPTION;

  if (videoSeekTime) await seekVideo(videoSeekTime);

  pauhanaWLED.assignZones({ volcano: getEventSettings().ERUPTION.wled.devices.map((d) => d.name) });

  const snap = await snapshotSonos();
  const eventVolume = Math.max(snap.volume, volume);

  await Promise.all([pauhanaWLED.saveSnapshot(), pauhanaGovee.saveSnapshot()]);

  const { uri } = EVENTS.ERUPTION;
  await playEffect(uri, snap, eventVolume);

  const SONOS_LATENCY_MS = 600;
  const audioStartTime = Date.now() + SONOS_LATENCY_MS + (cueOffsetSec ?? 0) * 1000;

  try {
    await Promise.all([
      flashCues?.length
        ? pauhanaWLED.runEffectsAtCues(flashCues, durationSec * 1000, getEventSettings().ERUPTION.wled.devices, audioStartTime)
        : pauhanaWLED.volcanoGlow(),
      pauhanaGovee.triggerForEvent("ERUPTION"),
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
  await fadeVolume(eventVolume, snap.volume, 3000);
}
