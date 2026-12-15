import { sonos, snapshotSonos, fadeVolume, playEffect } from "./sonos.js";
import { EVENTS } from "./common/constants.js";
import { sleep } from "./common/helpers.js";
import { pauhanaWLED } from "./wled.js";
import { pauhanaGovee } from "./govee.js";
import { seekVideo } from "./video.js";
import { getEventSettings } from "./eventSettings.js";

export async function startTikiFinale(): Promise<void> {
  const { volume, durationSec, videoSeekTime, deviceTracks, cueOffsetSec } = getEventSettings().TIKI_FINALE;

  if (videoSeekTime) await seekVideo(videoSeekTime);

  pauhanaWLED.assignZones({ ambient: (deviceTracks ?? []).map((t) => t.deviceName) });

  const snap = await snapshotSonos();
  const eventVolume = Math.max(snap.volume, volume);

  await Promise.all([pauhanaWLED.saveSnapshot(), pauhanaGovee.saveSnapshot()]);

  const { uri } = EVENTS.TIKI_FINALE;
  await playEffect(uri, snap, eventVolume);

  const SONOS_LATENCY_MS = 600;
  const audioStartTime = Date.now() + SONOS_LATENCY_MS + (cueOffsetSec ?? 0) * 1000;
  const hasCues = deviceTracks?.some((t) => t.cues.length > 0);

  try {
    await Promise.all([
      hasCues
        ? pauhanaWLED.playEffectsAtCues(deviceTracks!, durationSec * 1000, audioStartTime)
        : sleep(durationSec * 1000),
      pauhanaGovee.triggerForEvent("TIKI_FINALE"),
    ]);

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
