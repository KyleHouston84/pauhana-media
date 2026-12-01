import { validateEnv } from "./config.js";
import "./api.js";
import { onButtonPress } from "./button.js";
import { triggerEvent } from "./effectController.js";
import { scheduleRandomEvent } from "./randomEventScheduler.js";
import { pauhanaWLED } from "./wled.js";
import { pauhanaGovee } from "./govee.js";

// Validate environment variables at startup
validateEnv();

onButtonPress(async () => {
  await triggerEvent("STORM");
});

pauhanaWLED.discover();
pauhanaGovee.discover().catch((err) => console.error("Govee discovery failed:", err));

scheduleRandomEvent();

console.log("🍹 Pau Hana Event System ready");
