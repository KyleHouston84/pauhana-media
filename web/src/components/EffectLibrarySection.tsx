import { useState, useEffect } from "react";
import {
  getEffectLibrary,
  captureDeviceEffect,
  updateEffectInLibrary,
  deleteEffectFromLibrary,
} from "../api";
import type { StoredEffect, WLEDDeviceInfo } from "../api";

interface EffectLibrarySectionProps {
  devices: WLEDDeviceInfo[];
}

export function EffectLibrarySection({ devices }: EffectLibrarySectionProps) {
  const [effects, setEffects] = useState<Record<string, StoredEffect>>({});
  const [loading, setLoading] = useState(true);
  const [captureIp, setCaptureIp] = useState("");
  const [captureName, setCaptureName] = useState("");
  const [capturing, setCapturing] = useState(false);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [editNameInput, setEditNameInput] = useState("");
  const [editIp, setEditIp] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const [message, setMessage] = useState("");

  // JSON editor state
  const [jsonEditName, setJsonEditName] = useState<string | null>(null);
  const [jsonText, setJsonText] = useState("");
  const [jsonError, setJsonError] = useState("");
  const [jsonSaving, setJsonSaving] = useState(false);

  const showMessage = (msg: string) => {
    setMessage(msg);
    setTimeout(() => setMessage(""), 3000);
  };

  const loadEffects = async () => {
    try {
      const data = await getEffectLibrary();
      setEffects(data.effects);
    } catch {
      // silently fail
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEffects();
    if (devices.length > 0 && !captureIp) {
      setCaptureIp(devices[0].ip);
    }
  }, [devices]);

  // Lock scroll and handle Escape when JSON modal is open
  useEffect(() => {
    document.body.style.overflow = jsonEditName ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [jsonEditName]);

  useEffect(() => {
    if (!jsonEditName) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setJsonEditName(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [jsonEditName]);

  const handleCapture = async () => {
    if (!captureName.trim() || !captureIp) return;
    setCapturing(true);
    try {
      const { effect } = await captureDeviceEffect(captureIp, captureName.trim());
      setEffects((prev) => ({ ...prev, [effect.name]: effect }));
      setCaptureName("");
      showMessage(`Saved effect "${effect.name}"`);
    } catch {
      showMessage("Failed to capture effect — is the device reachable?");
    } finally {
      setCapturing(false);
    }
  };

  const startEdit = (effect: StoredEffect) => {
    setEditingName(effect.name);
    setEditNameInput(effect.name);
    setEditIp("");
  };

  const handleEditSave = async () => {
    if (!editingName) return;
    const updates: { name?: string; ip?: string } = {};
    if (editNameInput.trim() && editNameInput.trim() !== editingName) updates.name = editNameInput.trim();
    if (editIp) updates.ip = editIp;
    if (!updates.name && !updates.ip) { setEditingName(null); return; }
    setEditSaving(true);
    try {
      const { effect } = await updateEffectInLibrary(editingName, updates);
      setEffects((prev) => {
        const next = { ...prev };
        if (updates.name && updates.name !== editingName) delete next[editingName];
        next[effect.name] = effect;
        return next;
      });
      setEditingName(null);
      showMessage(`Updated "${effect.name}"`);
    } catch {
      showMessage("Failed to update effect");
    } finally {
      setEditSaving(false);
    }
  };

  const handleDelete = async (name: string) => {
    try {
      await deleteEffectFromLibrary(name);
      setEffects((prev) => {
        const next = { ...prev };
        delete next[name];
        return next;
      });
    } catch {
      showMessage("Failed to delete effect");
    }
  };

  const openJsonEditor = (effect: StoredEffect) => {
    setJsonText(JSON.stringify(effect.state, null, 2));
    setJsonError("");
    setJsonEditName(effect.name);
  };

  const handleJsonChange = (value: string) => {
    setJsonText(value);
    try {
      JSON.parse(value);
      setJsonError("");
    } catch (e) {
      setJsonError(String(e));
    }
  };

  const handleJsonSave = async () => {
    if (!jsonEditName || jsonError) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(jsonText) as Record<string, unknown>;
    } catch {
      return;
    }
    setJsonSaving(true);
    try {
      const { effect } = await updateEffectInLibrary(jsonEditName, { state: parsed });
      setEffects((prev) => ({ ...prev, [effect.name]: effect }));
      setJsonEditName(null);
      showMessage(`State updated for "${effect.name}"`);
    } catch {
      showMessage("Failed to save JSON state");
    } finally {
      setJsonSaving(false);
    }
  };

  const effectList = Object.values(effects);

  return (
    <div className="card effect-library">
      <h2>✨ Effect Library</h2>

      {loading ? (
        <p className="placeholder-text">Loading effects…</p>
      ) : effectList.length === 0 ? (
        <p className="placeholder-text effect-placeholder">
          No effects saved yet. Configure an effect in WLED, then capture it below.
        </p>
      ) : (
        <div className="effect-list">
          {effectList.map((effect) => (
            <div key={effect.name}>
              {editingName === effect.name ? (
                <div className="effect-edit-form">
                  <div className="effect-form-row">
                    <input
                      autoFocus
                      value={editNameInput}
                      onChange={(e) => setEditNameInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") handleEditSave(); if (e.key === "Escape") setEditingName(null); }}
                      disabled={editSaving}
                      className="effect-form-input"
                    />
                  </div>
                  <div className="effect-form-row">
                    <select
                      value={editIp}
                      onChange={(e) => setEditIp(e.target.value)}
                      disabled={editSaving || devices.length === 0}
                      className={`effect-form-select${editIp ? "" : " effect-form-select--empty"}`}
                    >
                      <option value="">Re-capture from device (optional)</option>
                      {devices.map((d) => (
                        <option key={d.ip} value={d.ip}>{d.name} ({d.ip})</option>
                      ))}
                    </select>
                  </div>
                  <div className="effect-form-actions">
                    <button className="logs-button" onClick={handleEditSave} disabled={editSaving}>
                      {editSaving ? "Saving…" : "Save"}
                    </button>
                    <button className="logs-button" onClick={() => setEditingName(null)} disabled={editSaving}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="effect-item">
                  <div>
                    <div className="effect-item-name">{effect.name}</div>
                    <div className="effect-item-meta">
                      {effect.capturedFromIp ?? "built-in"} · {new Date(effect.capturedAt).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="effect-item-actions">
                    <button
                      onClick={() => openJsonEditor(effect)}
                      className="logs-button btn-icon"
                      title="Edit state JSON"
                    >
                      {"{ }"}
                    </button>
                    <button
                      onClick={() => startEdit(effect)}
                      className="logs-button btn-icon"
                      title="Rename / re-capture"
                    >
                      ✏️
                    </button>
                    <button
                      onClick={() => handleDelete(effect.name)}
                      className="btn-ghost"
                      title="Delete effect"
                    >
                      ×
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="effect-capture-section">
        <p className="effect-capture-hint">
          Set your WLED device to the desired effect using its web UI, then capture it here.
        </p>
        <div className="effect-capture-row">
          <select
            value={captureIp}
            onChange={(e) => setCaptureIp(e.target.value)}
            disabled={capturing || devices.length === 0}
            className="effect-capture-select"
          >
            {devices.length === 0 ? (
              <option value="">No devices found</option>
            ) : (
              devices.map((d) => (
                <option key={d.ip} value={d.ip}>{d.name} ({d.ip})</option>
              ))
            )}
          </select>
          <input
            type="text"
            placeholder="Effect name…"
            value={captureName}
            onChange={(e) => setCaptureName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleCapture(); }}
            disabled={capturing}
            className="effect-capture-input"
          />
          <button
            className="logs-button"
            onClick={handleCapture}
            disabled={capturing || !captureName.trim() || !captureIp}
          >
            {capturing ? "Capturing…" : "📸 Capture"}
          </button>
        </div>
      </div>

      {message && <div className="warning-message">{message}</div>}

      {/* JSON editor modal */}
      {jsonEditName && (
        <div
          className="effect-json-overlay"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setJsonEditName(null); }}
        >
          <div className="effect-json-modal">
            <div className="effect-json-header">
              <span className="effect-json-title">Edit State JSON — {jsonEditName}</span>
              <button className="effect-json-close" onClick={() => setJsonEditName(null)}>×</button>
            </div>
            <div className="effect-json-body">
              <textarea
                className={`effect-json-textarea${jsonError ? " effect-json-textarea--error" : ""}`}
                value={jsonText}
                onChange={(e) => handleJsonChange(e.target.value)}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
              />
              {jsonError && (
                <div className="effect-json-error">{jsonError}</div>
              )}
            </div>
            <div className="effect-json-footer">
              <button
                className="logs-button"
                onClick={handleJsonSave}
                disabled={!!jsonError || jsonSaving}
              >
                {jsonSaving ? "Saving…" : "Save"}
              </button>
              <button className="logs-button" onClick={() => setJsonEditName(null)} disabled={jsonSaving}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
