import type { EventType } from '../types/events.js';

export const SONOS_STEPS = 20;
export const STORM_VOLUME = 10;
export const ERUPTION_VOLUME = 15;
export const MIN_EVENT_INTERVAL_MINUTES = 30;
export const MAX_EVENT_INTERVAL_MINUTES = 90;

interface EventDetails {
  startLog: string;
  errorLog: string;
  endLog: string;
  uri: string;
  adminOnly?: boolean;  // if true, excluded from random event scheduler
}

export const EVENTS: Record<EventType, EventDetails> = {
  STORM: {
    startLog: "🌩️ Storm summoned",
    errorLog: "Storm error",
    endLog: "🌴 Storm ended",
    uri: "http://pauhana-pi.local:9001/audio/thunderstorm.mp3",
  },
  ERUPTION: {
    startLog: "🌋 The volcano is erupting!",
    errorLog: "Eruption error",
    endLog: "🌴 Eruption ended",
    uri: "http://pauhana-pi.local:9001/audio/eruption.mp3",
  },
  TIKI_FINALE: {
    startLog: "🌺 Enchanted Tiki Finale started",
    errorLog: "Tiki Finale error",
    endLog: "🌴 Tiki Finale ended",
    uri: "http://pauhana-pi.local:9001/audio/EnchantedTikiEnding.mp3",
    adminOnly: true,
  },
};
