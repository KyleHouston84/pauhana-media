import { useState, useEffect, useRef, useMemo, useCallback } from "react";

interface CueDevice {
  name: string;
  effect: string;
}

interface Cue {
  startMs: number;
  endMs: number;
  devices?: CueDevice[];
}

interface CueWithId extends Cue {
  id: string;
}

type DragOp =
  | { type: "none" }
  | { type: "new"; anchorMs: number; currentMs: number }
  | { type: "move"; id: string; origStart: number; origEnd: number; anchorMs: number; currentMs: number }
  | { type: "resize-left"; id: string; origEnd: number; currentMs: number }
  | { type: "resize-right"; id: string; origStart: number; currentMs: number };

interface CueTimelineProps {
  cues: Cue[];
  durationMs: number;
  audioSrc?: string;
  // device name → list of compatible effects (should always include "STORM_FLASH" as first entry)
  deviceEffects?: Record<string, string[]>;
  onChange: (cues: Cue[]) => void;
  disabled?: boolean;
}

const NUM_BINS = 600;
const MIN_CUE_MS = 300;
const HANDLE_PX = 8;

function formatMs(ms: number): string {
  const totalSec = ms / 1000;
  const m = Math.floor(totalSec / 60);
  const s = (totalSec % 60).toFixed(1).padStart(4, "0");
  return `${m}:${s}`;
}

let _idCounter = 0;
function nextId(): string {
  return `cue-${++_idCounter}`;
}

export function CueTimeline({ cues, durationMs, audioSrc, deviceEffects, onChange, disabled }: CueTimelineProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  const [localCues, setLocalCues] = useState<CueWithId[]>(() =>
    cues.map((c) => ({ ...c, id: nextId() }))
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragOp, setDragOp] = useState<DragOp>({ type: "none" });
  const [waveformBins, setWaveformBins] = useState<Float32Array | null>(null);
  const [waveformLoading, setWaveformLoading] = useState(false);
  const [trackWidth, setTrackWidth] = useState(0);
  const [hoverCursor, setHoverCursor] = useState<string>("crosshair");

  // Load waveform
  useEffect(() => {
    if (!audioSrc) return;
    let cancelled = false;
    let ctx: AudioContext | null = null;

    setWaveformLoading(true);
    setWaveformBins(null);

    (async () => {
      try {
        const res = await fetch(audioSrc);
        if (cancelled) return;
        const buf = await res.arrayBuffer();
        if (cancelled) return;
        ctx = new AudioContext();
        const audio = await ctx.decodeAudioData(buf);
        if (cancelled) return;
        const raw = audio.getChannelData(0);
        const bins = new Float32Array(NUM_BINS);
        const step = raw.length / NUM_BINS;
        for (let i = 0; i < NUM_BINS; i++) {
          const start = Math.floor(i * step);
          const end = Math.floor((i + 1) * step);
          let peak = 0;
          for (let j = start; j < end; j++) peak = Math.max(peak, Math.abs(raw[j]));
          bins[i] = peak;
        }
        if (!cancelled) setWaveformBins(bins);
      } catch {
        // waveform optional — silent failure
      } finally {
        ctx?.close();
        if (!cancelled) setWaveformLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [audioSrc]);

  // Track width via ResizeObserver
  useEffect(() => {
    if (!trackRef.current) return;
    const ro = new ResizeObserver((entries) => {
      setTrackWidth(entries[0].contentRect.width);
    });
    ro.observe(trackRef.current);
    return () => ro.disconnect();
  }, []);

  // Draw waveform on canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = trackWidth || canvas.offsetWidth;
    canvas.width = w;
    canvas.height = 80;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;
    ctx2d.clearRect(0, 0, w, 80);
    if (!waveformBins) return;
    ctx2d.fillStyle = "#3a6b96";
    const barW = Math.max(1, w / NUM_BINS);
    for (let i = 0; i < NUM_BINS; i++) {
      const h = Math.max(1, waveformBins[i] * 80 * 0.9);
      ctx2d.fillRect(i * barW, (80 - h) / 2, Math.max(barW - 0.5, 0.5), h);
    }
  }, [waveformBins, trackWidth]);

  // Compute displayCues from localCues + dragOp
  const displayCues = useMemo((): CueWithId[] => {
    if (dragOp.type === "none" || dragOp.type === "new") return localCues;
    return localCues.map((c) => {
      if (dragOp.type === "move" && c.id === dragOp.id) {
        const delta = dragOp.currentMs - dragOp.anchorMs;
        const dur = dragOp.origEnd - dragOp.origStart;
        const start = Math.max(0, Math.min(durationMs - dur, dragOp.origStart + delta));
        return { ...c, startMs: start, endMs: start + dur };
      }
      if (dragOp.type === "resize-left" && c.id === dragOp.id) {
        const start = Math.max(0, Math.min(dragOp.origEnd - MIN_CUE_MS, dragOp.currentMs));
        return { ...c, startMs: start };
      }
      if (dragOp.type === "resize-right" && c.id === dragOp.id) {
        const end = Math.min(durationMs, Math.max(dragOp.origStart + MIN_CUE_MS, dragOp.currentMs));
        return { ...c, endMs: end };
      }
      return c;
    });
  }, [localCues, dragOp, durationMs]);

  const xToMs = useCallback((x: number) => Math.max(0, Math.min(durationMs, (x / trackWidth) * durationMs)), [durationMs, trackWidth]);

  const getEventMs = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = trackRef.current!.getBoundingClientRect();
    return xToMs(e.clientX - rect.left);
  };

  const hitTest = (ms: number): { type: "handle-left" | "handle-right" | "body"; cue: CueWithId } | null => {
    const threshMs = (HANDLE_PX / trackWidth) * durationMs;
    for (let i = displayCues.length - 1; i >= 0; i--) {
      const c = displayCues[i];
      if (ms >= c.startMs - threshMs && ms <= c.startMs + threshMs) return { type: "handle-left", cue: c };
      if (ms >= c.endMs - threshMs && ms <= c.endMs + threshMs) return { type: "handle-right", cue: c };
      if (ms > c.startMs && ms < c.endMs) return { type: "body", cue: c };
    }
    return null;
  };

  const emit = (cues: CueWithId[]) =>
    onChange(cues.map(({ startMs, endMs, devices }) => ({ startMs, endMs, devices })));

  const commit = (op: DragOp) => {
    if (op.type === "none") return;

    if (op.type === "new") {
      const start = Math.min(op.anchorMs, op.currentMs);
      const end = Math.max(op.anchorMs, op.currentMs);
      if (end - start >= MIN_CUE_MS) {
        // New cues start with no devices — user adds them via the detail panel
        const newCue: CueWithId = { id: nextId(), startMs: Math.round(start), endMs: Math.round(end) };
        const updated = [...localCues, newCue];
        setLocalCues(updated);
        setSelectedId(newCue.id);
        emit(updated);
      }
      return;
    }

    const updated = localCues.map((c) => {
      if (op.type === "move" && c.id === op.id) {
        const delta = op.currentMs - op.anchorMs;
        const dur = op.origEnd - op.origStart;
        const start = Math.round(Math.max(0, Math.min(durationMs - dur, op.origStart + delta)));
        return { ...c, startMs: start, endMs: start + dur };
      }
      if (op.type === "resize-left" && c.id === op.id) {
        return { ...c, startMs: Math.round(Math.max(0, Math.min(op.origEnd - MIN_CUE_MS, op.currentMs))) };
      }
      if (op.type === "resize-right" && c.id === op.id) {
        return { ...c, endMs: Math.round(Math.min(durationMs, Math.max(op.origStart + MIN_CUE_MS, op.currentMs))) };
      }
      return c;
    });
    setLocalCues(updated);
    emit(updated);
  };

  const toggleDevice = (cueId: string, deviceName: string) => {
    const updated = localCues.map((c) => {
      if (c.id !== cueId) return c;
      const devices = c.devices ?? [];
      const isOn = devices.some((d) => d.name === deviceName);
      if (isOn) {
        return { ...c, devices: devices.filter((d) => d.name !== deviceName) };
      } else {
        const defaultEffect = deviceEffects?.[deviceName]?.[0] ?? "STORM_FLASH";
        return { ...c, devices: [...devices, { name: deviceName, effect: defaultEffect }] };
      }
    });
    setLocalCues(updated);
    emit(updated);
  };

  const setDeviceEffect = (cueId: string, deviceName: string, effect: string) => {
    const updated = localCues.map((c) => {
      if (c.id !== cueId) return c;
      return {
        ...c,
        devices: (c.devices ?? []).map((d) => d.name === deviceName ? { ...d, effect } : d),
      };
    });
    setLocalCues(updated);
    emit(updated);
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    const ms = getEventMs(e);
    const hit = hitTest(ms);
    if (!hit) {
      setSelectedId(null);
      setDragOp({ type: "new", anchorMs: ms, currentMs: ms });
      return;
    }
    setSelectedId(hit.cue.id);
    if (hit.type === "handle-left") {
      setDragOp({ type: "resize-left", id: hit.cue.id, origEnd: hit.cue.endMs, currentMs: ms });
    } else if (hit.type === "handle-right") {
      setDragOp({ type: "resize-right", id: hit.cue.id, origStart: hit.cue.startMs, currentMs: ms });
    } else {
      setDragOp({ type: "move", id: hit.cue.id, origStart: hit.cue.startMs, origEnd: hit.cue.endMs, anchorMs: ms, currentMs: ms });
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const ms = getEventMs(e);
    if (dragOp.type === "none") {
      const hit = hitTest(ms);
      setHoverCursor(!hit ? "crosshair" : hit.type === "body" ? "pointer" : "ew-resize");
      return;
    }
    setDragOp((prev) => {
      if (prev.type === "none") return prev;
      return { ...prev, currentMs: ms } as DragOp;
    });
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragOp.type === "none") return;
    commit({ ...dragOp, currentMs: getEventMs(e) } as DragOp);
    setDragOp({ type: "none" });
  };

  const handleMouseLeave = () => {
    if (dragOp.type === "none") return;
    commit(dragOp);
    setDragOp({ type: "none" });
  };

  const deleteCue = (id: string) => {
    const updated = localCues.filter((c) => c.id !== id);
    setLocalCues(updated);
    setSelectedId(null);
    emit(updated);
  };

  // Cursor
  const cursor = dragOp.type === "move" ? "grabbing"
    : dragOp.type === "resize-left" || dragOp.type === "resize-right" ? "ew-resize"
    : dragOp.type === "new" ? "crosshair"
    : hoverCursor;

  // Time axis ticks
  const tickIntervalSec = durationMs <= 60000 ? 5 : durationMs <= 150000 ? 10 : 30;
  const ticks: number[] = [];
  for (let t = 0; t <= durationMs / 1000; t += tickIntervalSec) ticks.push(t * 1000);

  // Preview cue during "new" drag
  const previewCue = dragOp.type === "new" ? {
    startMs: Math.min(dragOp.anchorMs, dragOp.currentMs),
    endMs: Math.max(dragOp.anchorMs, dragOp.currentMs),
  } : null;

  const selectedCue = displayCues.find((c) => c.id === selectedId) ?? null;
  const availableDeviceNames = deviceEffects ? Object.keys(deviceEffects) : [];

  return (
    <div className="cue-timeline" ref={containerRef}>
      <div
        className="cue-timeline__track"
        ref={trackRef}
        style={{ cursor }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
      >
        <canvas className="cue-timeline__canvas" ref={canvasRef} />
        {waveformLoading && <div className="cue-timeline__loading">Loading waveform…</div>}
        <div className="cue-timeline__cues">
          {previewCue && trackWidth > 0 && (
            <div
              className="cue-block cue-block--preview"
              style={{
                left: `${(previewCue.startMs / durationMs) * 100}%`,
                width: `${((previewCue.endMs - previewCue.startMs) / durationMs) * 100}%`,
              }}
            />
          )}
          {displayCues.map((cue) => {
            const isSelected = cue.id === selectedId;
            return (
              <div
                key={cue.id}
                className={`cue-block${isSelected ? " cue-block--selected" : ""}`}
                style={{
                  left: `${(cue.startMs / durationMs) * 100}%`,
                  width: `${((cue.endMs - cue.startMs) / durationMs) * 100}%`,
                }}
              >
                <div className="cue-block__handle cue-block__handle--left" />
                <div className="cue-block__handle cue-block__handle--right" />
                {isSelected && (
                  <button
                    className="cue-block__delete"
                    onMouseDown={(e) => { e.stopPropagation(); deleteCue(cue.id); }}
                    title="Delete cue"
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="cue-timeline__axis">
        {ticks.map((ms) => (
          <div
            key={ms}
            className="cue-timeline__tick"
            style={{ left: `${(ms / durationMs) * 100}%` }}
          >
            <span className="cue-timeline__tick-label">{formatMs(ms)}</span>
          </div>
        ))}
      </div>

      {selectedCue ? (
        <div className="cue-detail-panel">
          <div className="cue-detail-header">
            <div className="cue-info">
              <span>{formatMs(selectedCue.startMs)}</span>
              <span className="cue-info__sep">→</span>
              <span>{formatMs(selectedCue.endMs)}</span>
              <span className="cue-info__dur">({((selectedCue.endMs - selectedCue.startMs) / 1000).toFixed(1)}s)</span>
            </div>
            <button
              className="cue-detail-delete"
              onMouseDown={(e) => { e.stopPropagation(); deleteCue(selectedCue.id); }}
              title="Delete cue"
            >
              Delete
            </button>
          </div>
          {availableDeviceNames.length > 0 && (
            <div className="cue-devices">
              <span className="cue-devices__label">Devices:</span>
              <div className="cue-device-rows">
                {availableDeviceNames.map((name) => {
                  const activeDevice = selectedCue.devices?.find((d) => d.name === name);
                  const isActive = !!activeDevice;
                  const effects = deviceEffects?.[name] ?? ["STORM_FLASH"];
                  return (
                    <div key={name} className="cue-device-row">
                      <button
                        className={`cue-device-chip${isActive ? " cue-device-chip--active" : ""}`}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={() => toggleDevice(selectedCue.id, name)}
                      >
                        {name}
                      </button>
                      {isActive && (
                        <select
                          className="cue-device-effect"
                          value={activeDevice.effect}
                          onMouseDown={(e) => e.stopPropagation()}
                          onChange={(e) => setDeviceEffect(selectedCue.id, name, e.target.value)}
                        >
                          {effects.map((eff) => (
                            <option key={eff} value={eff}>{eff}</option>
                          ))}
                        </select>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : localCues.length === 0 ? (
        <p className="cue-timeline__hint">Click and drag on the timeline to add a cue</p>
      ) : null}
    </div>
  );
}
