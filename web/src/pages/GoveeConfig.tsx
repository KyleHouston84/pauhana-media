import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import {
  getGoveeDevices,
  discoverGoveeDevices,
  getGoveeDeviceState,
  setGoveePower,
  setGoveeBrightness,
  setGoveeColor,
  getGoveeEffects,
  createGoveeEffect,
  updateGoveeEffect,
  deleteGoveeEffect,
} from "../api";
import type { GoveeDevice, GoveeDeviceState, GoveeEffect } from "../api";
import "../App.css";

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function rgbToHex(r: number, g: number, b: number): string {
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
}

function colorSwatch(color?: { r: number; g: number; b: number }) {
  if (!color) return "#888888";
  return rgbToHex(color.r, color.g, color.b);
}

// ── Device Card ──────────────────────────────────────────────────────────────

interface DeviceCardProps {
  device: GoveeDevice;
}

function GoveeDeviceCard({ device }: DeviceCardProps) {
  const [state, setState] = useState<GoveeDeviceState | null>(null);
  const [loadingState, setLoadingState] = useState(true);
  const [toggling, setToggling] = useState(false);
  const [brightnessValue, setBrightnessValue] = useState(100);
  const [message, setMessage] = useState("");

  const showMessage = (msg: string) => { setMessage(msg); setTimeout(() => setMessage(""), 3000); };

  useEffect(() => {
    getGoveeDeviceState(device.device)
      .then((data) => { setState(data.state); setBrightnessValue(data.state.brightness); })
      .catch(() => {})
      .finally(() => setLoadingState(false));
  }, [device.device]);

  const handlePower = async () => {
    if (!state) return;
    setToggling(true);
    try {
      await setGoveePower(device.device, !state.on);
      setState((s) => s ? { ...s, on: !s.on } : s);
    } catch { showMessage("Failed to toggle power"); }
    finally { setToggling(false); }
  };

  const handleBrightnessCommit = async (value: number) => {
    try { await setGoveeBrightness(device.device, value); }
    catch { showMessage("Failed to set brightness"); }
  };

  const handleColorChange = async (hex: string) => {
    const { r, g, b } = hexToRgb(hex);
    try {
      await setGoveeColor(device.device, r, g, b);
      setState((s) => s ? { ...s, color: { r, g, b } } : s);
    } catch { showMessage("Failed to set color"); }
  };

  const isOnline = state?.online ?? false;

  return (
    <div className="card">
      <div className="card-header">
        <span className="card-header-icon">💡</span>
        <span
          className={`status-dot ${isOnline ? "status-dot--online" : "status-dot--offline"}`}
          title={isOnline ? "Online" : "Offline"}
        />
        <h2 className="card-header-title">{device.deviceName}</h2>
      </div>

      <div className="status-grid">
        <div className="status-item">
          <span className="status-label">Model</span>
          <span className="status-value status-mono">{device.model}</span>
        </div>
        <div className="status-item">
          <span className="status-label">Power</span>
          {loadingState ? (
            <span className="status-value status-muted">—</span>
          ) : (
            <label className={`toggle-switch${toggling ? " is-toggling" : ""}`}>
              <input type="checkbox" checked={state?.on ?? false} onChange={handlePower} disabled={toggling} />
              <span className="toggle-slider"></span>
            </label>
          )}
        </div>
        <div className="status-item">
          <span className="status-label">Color</span>
          {loadingState || !state ? (
            <span className="status-value status-muted">—</span>
          ) : (
            <input
              type="color"
              value={state.color ? rgbToHex(state.color.r, state.color.g, state.color.b) : "#ffffff"}
              onChange={(e) => handleColorChange(e.target.value)}
              className="govee-color-picker"
              disabled={!state.on}
              title="Set color"
            />
          )}
        </div>
        <div className="status-item status-item--full">
          <span className="status-label">Brightness</span>
          {loadingState || !state ? (
            <span className="status-value status-muted">—</span>
          ) : (
            <div className="brightness-control">
              <input
                type="range"
                min={1}
                max={100}
                value={brightnessValue}
                onChange={(e) => setBrightnessValue(Number(e.target.value))}
                onMouseUp={(e) => handleBrightnessCommit(Number((e.target as HTMLInputElement).value))}
                onTouchEnd={(e) => handleBrightnessCommit(Number((e.target as HTMLInputElement).value))}
                className="brightness-slider"
                disabled={!state.on}
              />
              <span className="brightness-pct">{brightnessValue}%</span>
            </div>
          )}
        </div>
      </div>

      {message && <div className="warning-message">{message}</div>}
    </div>
  );
}

// ── Effect Library ────────────────────────────────────────────────────────────

interface EffectLibraryProps {
  devices: GoveeDevice[];
}

function GoveeEffectLibrary({ devices }: EffectLibraryProps) {
  const [effects, setEffects] = useState<Record<string, GoveeEffect>>({});
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState("#ff6600");
  const [newBrightness, setNewBrightness] = useState(100);
  const [captureDevice, setCaptureDevice] = useState("");
  const [message, setMessage] = useState("");

  const showMessage = (msg: string) => { setMessage(msg); setTimeout(() => setMessage(""), 3000); };

  useEffect(() => {
    getGoveeEffects()
      .then((data) => setEffects(data.effects))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handleCreate = async () => {
    if (!newName.trim()) { showMessage("Effect name required"); return; }
    setCreating(true);
    try {
      const { r, g, b } = hexToRgb(newColor);
      const data = await createGoveeEffect(newName.trim(), { color: { r, g, b }, brightness: newBrightness });
      setEffects((prev) => ({ ...prev, [data.effect.name]: data.effect }));
      setNewName("");
      showMessage("Effect created");
    } catch { showMessage("Failed to create effect"); }
    finally { setCreating(false); }
  };

  const handleCapture = async () => {
    if (!newName.trim()) { showMessage("Effect name required"); return; }
    if (!captureDevice) { showMessage("Select a device to capture from"); return; }
    setCreating(true);
    try {
      const data = await createGoveeEffect(newName.trim(), { captureFrom: captureDevice });
      setEffects((prev) => ({ ...prev, [data.effect.name]: data.effect }));
      setNewName("");
      setCaptureDevice("");
      showMessage("Effect captured");
    } catch { showMessage("Failed to capture effect"); }
    finally { setCreating(false); }
  };

  const handleDelete = async (name: string) => {
    try {
      await deleteGoveeEffect(name);
      setEffects((prev) => { const n = { ...prev }; delete n[name]; return n; });
    } catch { showMessage("Failed to delete effect"); }
  };

  const handleRename = async (oldName: string, newEffectName: string) => {
    if (!newEffectName.trim() || newEffectName === oldName) return;
    try {
      const data = await updateGoveeEffect(oldName, { name: newEffectName.trim() });
      setEffects((prev) => {
        const n = { ...prev };
        delete n[oldName];
        n[data.effect.name] = data.effect;
        return n;
      });
    } catch { showMessage("Failed to rename effect"); }
  };

  return (
    <div className="effect-library-section">
      <h2>🎨 Govee Effect Library</h2>

      {loading ? (
        <p className="placeholder-text">Loading effects…</p>
      ) : Object.keys(effects).length === 0 ? (
        <p className="placeholder-text">No effects saved yet</p>
      ) : (
        <div className="effect-library-grid">
          {Object.values(effects).map((effect) => (
            <GoveeEffectRow
              key={effect.name}
              effect={effect}
              onDelete={handleDelete}
              onRename={handleRename}
            />
          ))}
        </div>
      )}

      <div className="card" style={{ marginTop: "1rem" }}>
        <h3>Create Effect</h3>
        <div className="settings-section">
          <div className="setting-item">
            <div className="setting-info"><h3>Name</h3></div>
            <input
              type="text"
              placeholder="e.g. Volcano Red"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="number-input"
              disabled={creating}
            />
          </div>
          <div className="setting-item">
            <div className="setting-info"><h3>Color</h3></div>
            <input type="color" value={newColor} onChange={(e) => setNewColor(e.target.value)} className="govee-color-picker" disabled={creating} />
          </div>
          <div className="setting-item">
            <div className="setting-info"><h3>Brightness</h3></div>
            <input type="number" min={1} max={100} value={newBrightness} onChange={(e) => setNewBrightness(Number(e.target.value))} className="number-input" disabled={creating} />
          </div>
        </div>
        <div className="card-actions">
          <button className="trigger-button" onClick={handleCreate} disabled={creating || !newName.trim()}>
            {creating ? "Saving…" : "💾 Save Effect"}
          </button>
          {devices.length > 0 && (
            <>
              <select
                value={captureDevice}
                onChange={(e) => setCaptureDevice(e.target.value)}
                className="add-device-select"
                disabled={creating}
              >
                <option value="">Capture from device…</option>
                {devices.map((d) => <option key={d.device} value={d.device}>{d.deviceName}</option>)}
              </select>
              <button className="trigger-button" onClick={handleCapture} disabled={creating || !captureDevice || !newName.trim()}>
                📸 Capture
              </button>
            </>
          )}
        </div>
        {message && <div className="warning-message">{message}</div>}
      </div>
    </div>
  );
}

interface EffectRowProps {
  effect: GoveeEffect;
  onDelete: (name: string) => void;
  onRename: (oldName: string, newName: string) => void;
}

function GoveeEffectRow({ effect, onDelete, onRename }: EffectRowProps) {
  const [editing, setEditing] = useState(false);
  const [nameInput, setNameInput] = useState(effect.name);

  const handleRename = () => {
    onRename(effect.name, nameInput);
    setEditing(false);
  };

  return (
    <div className="effect-item">
      <span className="govee-swatch" style={{ background: colorSwatch(effect.color) }} />
      {editing ? (
        <>
          <input
            autoFocus
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleRename(); if (e.key === "Escape") { setNameInput(effect.name); setEditing(false); } }}
            className="card-name-input"
          />
          <button onClick={handleRename} className="logs-button">Save</button>
          <button onClick={() => { setNameInput(effect.name); setEditing(false); }} className="logs-button">Cancel</button>
        </>
      ) : (
        <>
          <span className="effect-name">{effect.name}</span>
          {effect.capturedFromDevice && <span className="effect-source">{effect.capturedFromDevice}</span>}
          <button onClick={() => setEditing(true)} className="logs-button" title="Rename">✏️</button>
          <button onClick={() => onDelete(effect.name)} className="logs-button assignment-remove" title="Delete">×</button>
        </>
      )}
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export function GoveeConfig() {
  const [devices, setDevices] = useState<GoveeDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [message, setMessage] = useState("");

  const showMessage = (msg: string) => { setMessage(msg); setTimeout(() => setMessage(""), 3000); };

  useEffect(() => {
    getGoveeDevices()
      .then((data) => setDevices(data.devices))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handleDiscover = async () => {
    setDiscovering(true);
    try {
      const data = await discoverGoveeDevices();
      setDevices(data.devices);
      showMessage(`Found ${data.count} device(s)`);
    } catch { showMessage("Discovery failed"); }
    finally { setDiscovering(false); }
  };

  return (
    <div>
      <div className="page-toolbar">
        <Link to="/admin" className="page-back-link">← Back to Admin</Link>
        <div className="page-toolbar-right">
          <button className="logs-button" onClick={handleDiscover} disabled={discovering || loading}>
            {discovering ? "Refreshing…" : "🔄 Refresh"}
          </button>
        </div>
      </div>

      {message && <div className="warning-message">{message}</div>}

      {loading ? (
        <p className="placeholder-text">Loading…</p>
      ) : devices.length === 0 ? (
        <p className="placeholder-text">No Govee devices found. Check your GOVEE_API_KEY and try refreshing.</p>
      ) : (
        <div className="card-container">
          {devices.map((device) => (
            <GoveeDeviceCard key={device.device} device={device} />
          ))}
        </div>
      )}

      <GoveeEffectLibrary devices={devices} />
    </div>
  );
}
