import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { getEvents, updateEvent, getWLEDDevices, getEffectLibrary, getGoveeDevices, getGoveeEffects } from "../api";
import type { RuntimeEventConfig, WLEDDevice, StoredEffect, EventWLEDDeviceAssignment, GoveeDevice, GoveeEffect, EventGoveeDeviceAssignment } from "../api";
import "../App.css";

const EVENT_META: Record<string, { emoji: string; label: string }> = {
  STORM: { emoji: "🌩️", label: "Storm" },
  ERUPTION: { emoji: "🌋", label: "Eruption" },
};

interface EventCardProps {
  type: string;
  config: RuntimeEventConfig;
  allDevices: WLEDDevice[];
  allEffects: Record<string, StoredEffect>;
  goveeDevices: GoveeDevice[];
  goveeEffects: Record<string, GoveeEffect>;
  onSave: (type: string, patch: Partial<RuntimeEventConfig>) => Promise<void>;
}

function EventCard({ type, config, allDevices, allEffects, goveeDevices, goveeEffects, onSave }: EventCardProps) {
  const meta = EVENT_META[type] ?? { emoji: "⚡", label: type };

  const [enabled, setEnabled] = useState(config.enabled);
  const [volume, setVolume] = useState(String(config.volume));
  const [durationSec, setDurationSec] = useState(String(config.durationSec));
  const [videoSeekTime, setVideoSeekTime] = useState(config.videoSeekTime ?? "");
  const [videoSeekEnabled, setVideoSeekEnabled] = useState(config.videoSeekTime !== null);
  const [assignments, setAssignments] = useState<EventWLEDDeviceAssignment[]>(config.wled?.devices ?? []);
  const [goveeAssignments, setGoveeAssignments] = useState<EventGoveeDeviceAssignment[]>(config.govee?.devices ?? []);
  const [flashCuesInput, setFlashCuesInput] = useState(
    (config.flashCues ?? []).map((c) => `${c.startMs / 1000}-${c.endMs / 1000}`).join(", ")
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    setEnabled(config.enabled);
    setVolume(String(config.volume));
    setDurationSec(String(config.durationSec));
    setVideoSeekTime(config.videoSeekTime ?? "");
    setVideoSeekEnabled(config.videoSeekTime !== null);
    setAssignments(config.wled?.devices ?? []);
    setGoveeAssignments(config.govee?.devices ?? []);
    setFlashCuesInput((config.flashCues ?? []).map((c) => `${c.startMs / 1000}-${c.endMs / 1000}`).join(", "));
  }, [config]);

  const showMessage = (msg: string) => {
    setMessage(msg);
    setTimeout(() => setMessage(""), 3000);
  };

  const getCompatibleEffects = (deviceName: string): string[] => {
    const device = allDevices.find((d) => d.name === deviceName);
    return Object.entries(allEffects)
      .filter(([, e]) => !e.capturedFromIp || e.capturedFromIp === device?.ip)
      .map(([name]) => name);
  };

  const handleAddDevice = (deviceName: string) => {
    if (!deviceName || assignments.some((a) => a.name === deviceName)) return;
    const compatible = getCompatibleEffects(deviceName);
    setAssignments((prev) => [...prev, { name: deviceName, effect: compatible[0] ?? "" }]);
  };

  const handleRemoveDevice = (deviceName: string) => {
    setAssignments((prev) => prev.filter((a) => a.name !== deviceName));
  };

  const handleChangeEffect = (deviceName: string, effect: string) => {
    setAssignments((prev) =>
      prev.map((a) => (a.name === deviceName ? { ...a, effect } : a)),
    );
  };

  const handleSave = async () => {
    const vol = Number(volume);
    const dur = Number(durationSec);
    if (isNaN(vol) || vol < 0 || vol > 100) { showMessage("Volume must be 0–100"); return; }
    if (isNaN(dur) || dur < 1) { showMessage("Duration must be at least 1 second"); return; }

    const flashCues = flashCuesInput.trim()
      ? flashCuesInput.split(",").map((s) => {
          const [start, end] = s.trim().split("-").map((v) => parseFloat(v.trim()));
          return { startMs: Math.round(start * 1000), endMs: Math.round(end * 1000) };
        }).filter((c) => !isNaN(c.startMs) && !isNaN(c.endMs) && c.endMs > c.startMs)
      : undefined;

    setSaving(true);
    try {
      await onSave(type, {
        enabled,
        volume: vol,
        durationSec: dur,
        videoSeekTime: videoSeekEnabled ? (videoSeekTime.trim() || null) : null,
        wled: { devices: assignments },
        govee: { devices: goveeAssignments },
        flashCues,
      });
      showMessage("Saved");
    } catch {
      showMessage("Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const unassignedDevices = allDevices.filter((d) => !assignments.some((a) => a.name === d.name));
  const unassignedGoveeDevices = goveeDevices.filter((d) => !goveeAssignments.some((a) => a.name === d.deviceName));
  const goveeEffectNames = Object.keys(goveeEffects);

  return (
    <div className="card">
      <div className="event-card-header">
        <h2 className="event-card-title">
          {meta.emoji} {meta.label}
        </h2>
        <label className="toggle-switch" title={enabled ? "Disable event" : "Enable event"}>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            disabled={saving}
          />
          <span className="toggle-slider"></span>
        </label>
      </div>

      <div className="settings-section">
        <div className="setting-item">
          <div className="setting-info">
            <h3>Volume</h3>
            <p className="setting-description">Target audio level (0–100)</p>
          </div>
          <input
            type="number"
            min={0}
            max={100}
            value={volume}
            onChange={(e) => setVolume(e.target.value)}
            disabled={saving}
            className="number-input"
          />
        </div>

        <div className="setting-item">
          <div className="setting-info">
            <h3>Duration</h3>
            <p className="setting-description">How long the event runs (seconds)</p>
          </div>
          <input
            type="number"
            min={1}
            value={durationSec}
            onChange={(e) => setDurationSec(e.target.value)}
            disabled={saving}
            className="number-input"
          />
        </div>

        <div className="setting-item">
          <div className="setting-info">
            <h3>Video Seek Time</h3>
            <p className="setting-description">Timestamp to jump to (MM:SS or HH:MM:SS)</p>
          </div>
          <div className="seek-time-row">
            <label className="toggle-switch" title={videoSeekEnabled ? "Disable seek" : "Enable seek"}>
              <input
                type="checkbox"
                checked={videoSeekEnabled}
                onChange={(e) => setVideoSeekEnabled(e.target.checked)}
                disabled={saving}
              />
              <span className="toggle-slider"></span>
            </label>
            <input
              type="text"
              placeholder="30:41"
              value={videoSeekTime}
              onChange={(e) => setVideoSeekTime(e.target.value)}
              disabled={saving || !videoSeekEnabled}
              className={`number-input seek-time-input${videoSeekEnabled ? "" : " seek-time-input--dimmed"}`}
            />
          </div>
        </div>
      </div>

      {type === "STORM" && (
        <div className="settings-section" style={{ marginTop: "1rem" }}>
          <div className="setting-item setting-item--stacked">
            <div className="setting-info">
              <h3>Lightning Cues</h3>
              <p className="setting-description">Seconds from audio start when all lights flash white (comma-separated). Leave empty to use strobe effect instead.</p>
            </div>
            <input
              type="text"
              placeholder="e.g. 6-9, 15-18, 27-28, 49-52"
              value={flashCuesInput}
              onChange={(e) => setFlashCuesInput(e.target.value)}
              disabled={saving}
              className="full-width-input"
            />
          </div>
        </div>
      )}

      <div className="wled-section">
        <h3 className="wled-section-title">💡 WLED Devices</h3>

        {assignments.length === 0 ? (
          <p className="placeholder-text">No devices assigned</p>
        ) : (
          <div className="assignment-list">
            {assignments.map((assignment) => {
              const compatibleEffects = getCompatibleEffects(assignment.name);
              const isIncompatible = assignment.effect && !compatibleEffects.includes(assignment.effect);
              return (
              <div key={assignment.name} className="assignment-item">
                <span className="assignment-name">💡 {assignment.name}</span>
                <select
                  value={assignment.effect}
                  onChange={(e) => handleChangeEffect(assignment.name, e.target.value)}
                  disabled={saving}
                  className="assignment-select"
                >
                  {compatibleEffects.length === 0 && !isIncompatible && (
                    <option value="">No compatible effects — capture one first</option>
                  )}
                  {isIncompatible && (
                    <option value={assignment.effect}>{assignment.effect} (incompatible)</option>
                  )}
                  {compatibleEffects.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
                <button
                  onClick={() => handleRemoveDevice(assignment.name)}
                  disabled={saving}
                  className="assignment-remove"
                  title="Remove device"
                >
                  ×
                </button>
              </div>
            );
            })}
          </div>
        )}

        {unassignedDevices.length > 0 && (
          <select
            defaultValue=""
            onChange={(e) => { handleAddDevice(e.target.value); e.target.value = ""; }}
            disabled={saving}
            className="add-device-select"
          >
            <option value="" disabled>+ Add device…</option>
            {unassignedDevices.map((d) => (
              <option key={d.ip} value={d.name}>{d.name} ({d.ip})</option>
            ))}
          </select>
        )}
      </div>

      {goveeDevices.length > 0 && (
        <div className="wled-section">
          <h3 className="wled-section-title">💡 Govee Lights</h3>

          {goveeAssignments.length === 0 ? (
            <p className="placeholder-text">No Govee lights assigned</p>
          ) : (
            <div className="assignment-list">
              {goveeAssignments.map((assignment) => (
                <div key={assignment.name} className="assignment-item">
                  <span className="assignment-name">💡 {assignment.name}</span>
                  <select
                    value={assignment.effect}
                    onChange={(e) => setGoveeAssignments((prev) => prev.map((a) => a.name === assignment.name ? { ...a, effect: e.target.value } : a))}
                    disabled={saving}
                    className="assignment-select"
                  >
                    {goveeEffectNames.length === 0 ? (
                      <option value="">No effects — create one first</option>
                    ) : (
                      goveeEffectNames.map((name) => <option key={name} value={name}>{name}</option>)
                    )}
                  </select>
                  <button
                    onClick={() => setGoveeAssignments((prev) => prev.filter((a) => a.name !== assignment.name))}
                    disabled={saving}
                    className="assignment-remove"
                    title="Remove"
                  >×</button>
                </div>
              ))}
            </div>
          )}

          {unassignedGoveeDevices.length > 0 && (
            <select
              defaultValue=""
              onChange={(e) => {
                const name = e.target.value;
                if (!name) return;
                setGoveeAssignments((prev) => [...prev, { name, effect: goveeEffectNames[0] ?? "" }]);
                e.target.value = "";
              }}
              disabled={saving}
              className="add-device-select"
            >
              <option value="" disabled>+ Add Govee light…</option>
              {unassignedGoveeDevices.map((d) => (
                <option key={d.device} value={d.deviceName}>{d.deviceName}</option>
              ))}
            </select>
          )}
        </div>
      )}

      <button
        className="trigger-button btn-full"
        onClick={handleSave}
        disabled={saving}
      >
        {saving ? "Saving…" : "💾 Save"}
      </button>

      {message && <div className="warning-message">{message}</div>}
    </div>
  );
}

export function EventsConfig() {
  const [events, setEvents] = useState<Record<string, RuntimeEventConfig>>({});
  const [allDevices, setAllDevices] = useState<WLEDDevice[]>([]);
  const [allEffects, setAllEffects] = useState<Record<string, StoredEffect>>({});
  const [goveeDevices, setGoveeDevices] = useState<GoveeDevice[]>([]);
  const [goveeEffects, setGoveeEffects] = useState<Record<string, GoveeEffect>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      getEvents(),
      getWLEDDevices().catch(() => ({ devices: [] as WLEDDevice[] })),
      getEffectLibrary().catch(() => ({ effects: {} as Record<string, StoredEffect> })),
      getGoveeDevices().catch(() => ({ devices: [] as GoveeDevice[] })),
      getGoveeEffects().catch(() => ({ effects: {} as Record<string, GoveeEffect> })),
    ]).then(([eventsData, wledData, effectsData, goveeDevData, goveeEffData]) => {
      setEvents(eventsData.events);
      setAllDevices(wledData.devices);
      setAllEffects(effectsData.effects);
      setGoveeDevices(goveeDevData.devices);
      setGoveeEffects(goveeEffData.effects);
    }).catch((err) => {
      console.error("Failed to load events:", err);
    }).finally(() => {
      setLoading(false);
    });
  }, []);

  const handleSave = async (type: string, patch: Partial<RuntimeEventConfig>) => {
    const { config } = await updateEvent(type, patch);
    setEvents((prev) => ({ ...prev, [type]: config }));
  };

  return (
    <div>
      <div className="page-toolbar">
        <Link to="/admin" className="page-back-link">
          ← Back to Admin
        </Link>
      </div>

      {loading ? (
        <p className="placeholder-text">Loading events…</p>
      ) : (
        <div className="card-container">
          {Object.entries(events).map(([type, cfg]) => (
            <EventCard key={type} type={type} config={cfg} allDevices={allDevices} allEffects={allEffects} goveeDevices={goveeDevices} goveeEffects={goveeEffects} onSave={handleSave} />
          ))}
        </div>
      )}
    </div>
  );
}
