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
  const { volume, durationSec, videoSeekTime } = getEventSettings().ERUPTION;

  if (videoSeekTime) await seekVideo(videoSeekTime);

  pauhanaWLED.assignZones({ volcano: getEventSettings().ERUPTION.wled.devices.map((d) => d.name) });

  const snap = await snapshotSonos();
  const eventVolume = Math.max(snap.volume, volume);

  const { uri } = EVENTS.ERUPTION;
  await playEffect(uri, snap, eventVolume);

  await pauhanaGovee.saveSnapshot();
  await Promise.all([
    pauhanaWLED.volcanoGlow(),
    pauhanaGovee.triggerForEvent("ERUPTION"),
  ]);

  try {
    await sleep(durationSec * 1000);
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
