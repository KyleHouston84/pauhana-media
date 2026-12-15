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
  deviceEffects?: Record<string, string[]>;
  onChange: (cues: Cue[]) => void;
  disabled?: boolean;
}

const NUM_BINS = 600;
const MIN_CUE_MS = 300;
const HANDLE_PX = 8;
const INLINE_HEIGHT = 80;
const MODAL_HEIGHT = 220;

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

  const inlineTrackRef = useRef<HTMLDivElement>(null);
  const inlineCanvasRef = useRef<HTMLCanvasElement>(null);
  const modalTrackRef = useRef<HTMLDivElement>(null);
  const modalCanvasRef = useRef<HTMLCanvasElement>(null);

  const [localCues, setLocalCues] = useState<CueWithId[]>(() =>
    cues.map((c) => ({ ...c, id: nextId() }))
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragOp, setDragOp] = useState<DragOp>({ type: "none" });
  const [waveformBins, setWaveformBins] = useState<Float32Array | null>(null);
  const [waveformLoading, setWaveformLoading] = useState(false);
  const [inlineTrackWidth, setInlineTrackWidth] = useState(0);
  const [modalTrackWidth, setModalTrackWidth] = useState(0);
  const [hoverCursor, setHoverCursor] = useState<string>("crosshair");
  const [expanded, setExpanded] = useState(false);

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

  // Draw waveform to a canvas
  const drawToCanvas = useCallback((canvas: HTMLCanvasElement | null, width: number, height: number) => {
    if (!canvas || !width) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    if (!waveformBins) return;
    ctx.fillStyle = "#3a6b96";
    const barW = Math.max(1, width / NUM_BINS);
    for (let i = 0; i < NUM_BINS; i++) {
      const h = Math.max(1, waveformBins[i] * height * 0.9);
      ctx.fillRect(i * barW, (height - h) / 2, Math.max(barW - 0.5, 0.5), h);
    }
  }, [waveformBins]);

  useEffect(() => {
    drawToCanvas(inlineCanvasRef.current, inlineTrackWidth, INLINE_HEIGHT);
  }, [drawToCanvas, inlineTrackWidth]);

  useEffect(() => {
    if (expanded) drawToCanvas(modalCanvasRef.current, modalTrackWidth, MODAL_HEIGHT);
  }, [drawToCanvas, modalTrackWidth, expanded]);

  // ResizeObserver for inline track
  useEffect(() => {
    if (!inlineTrackRef.current) return;
    const ro = new ResizeObserver((entries) => {
      setInlineTrackWidth(entries[0].contentRect.width);
    });
    ro.observe(inlineTrackRef.current);
    return () => ro.disconnect();
  }, []);

  // ResizeObserver for modal track (re-runs when expanded opens)
  useEffect(() => {
    if (!expanded || !modalTrackRef.current) return;
    const ro = new ResizeObserver((entries) => {
      setModalTrackWidth(entries[0].contentRect.width);
    });
    ro.observe(modalTrackRef.current);
    return () => ro.disconnect();
  }, [expanded]);

  // Lock body scroll and handle Escape when modal is open
  useEffect(() => {
    document.body.style.overflow = expanded ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setExpanded(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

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
        return { ...c, startMs: Math.max(0, Math.min(dragOp.origEnd - MIN_CUE_MS, dragOp.currentMs)) };
      }
      if (dragOp.type === "resize-right" && c.id === dragOp.id) {
        return { ...c, endMs: Math.min(durationMs, Math.max(dragOp.origStart + MIN_CUE_MS, dragOp.currentMs)) };
      }
      return c;
    });
  }, [localCues, dragOp, durationMs]);

  // expanded state drives which track ref/width is "active" for mouse events
  const activeTrackRef = expanded ? modalTrackRef : inlineTrackRef;
  const activeTrackWidth = expanded ? modalTrackWidth : inlineTrackWidth;

  const getEventMs = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = activeTrackRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(durationMs, ((e.clientX - rect.left) / activeTrackWidth) * durationMs));
  };

  const hitTest = (ms: number): { type: "handle-left" | "handle-right" | "body"; cue: CueWithId } | null => {
    const threshMs = (HANDLE_PX / activeTrackWidth) * durationMs;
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
      return { ...c, devices: (c.devices ?? []).map((d) => d.name === deviceName ? { ...d, effect } : d) };
    });
    setLocalCues(updated);
    emit(updated);
  };

  const updateCueTime = (cueId: string, field: "start" | "end", valueSec: number) => {
    if (isNaN(valueSec)) return;
    const ms = Math.round(valueSec * 1000);
    const updated = localCues.map((c) => {
      if (c.id !== cueId) return c;
      if (field === "start") {
        return { ...c, startMs: Math.max(0, Math.min(c.endMs - MIN_CUE_MS, ms)) };
      } else {
        return { ...c, endMs: Math.min(durationMs, Math.max(c.startMs + MIN_CUE_MS, ms)) };
      }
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

  const cursor = dragOp.type === "move" ? "grabbing"
    : dragOp.type === "resize-left" || dragOp.type === "resize-right" ? "ew-resize"
    : dragOp.type === "new" ? "crosshair"
    : hoverCursor;

  const tickIntervalSec = durationMs <= 60000 ? 5 : durationMs <= 150000 ? 10 : 30;
  const ticks: number[] = [];
  for (let t = 0; t <= durationMs / 1000; t += tickIntervalSec) ticks.push(t * 1000);

  const previewCue = dragOp.type === "new" ? {
    startMs: Math.min(dragOp.anchorMs, dragOp.currentMs),
    endMs: Math.max(dragOp.anchorMs, dragOp.currentMs),
  } : null;

  const selectedCue = displayCues.find((c) => c.id === selectedId) ?? null;
  const availableDeviceNames = deviceEffects ? Object.keys(deviceEffects) : [];

  // Shared track + cue block renderer
  const renderTrack = (trackRef: React.RefObject<HTMLDivElement | null>, canvasRef: React.RefObject<HTMLCanvasElement | null>, trackWidth: number, trackHeight: number) => (
    <>
      <div
        className="cue-timeline__track"
        ref={trackRef}
        style={{ cursor }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
      >
        <canvas className="cue-timeline__canvas" ref={canvasRef} style={{ height: trackHeight }} />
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
                  >×</button>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="cue-timeline__axis">
        {ticks.map((ms) => (
          <div key={ms} className="cue-timeline__tick" style={{ left: `${(ms / durationMs) * 100}%` }}>
            <span className="cue-timeline__tick-label">{formatMs(ms)}</span>
          </div>
        ))}
      </div>
    </>
  );

  // Shared cue detail panel renderer
  const renderDetailPanel = (alwaysShow: boolean) => {
    if (!selectedCue) {
      return alwaysShow
        ? <p className="cue-timeline__hint" style={{ marginTop: "0.75rem" }}>Click a cue to edit it</p>
        : null;
    }
    return (
      <div className="cue-detail-panel">
        <div className="cue-detail-header">
          <div className="cue-time-inputs">
            <input
              key={`${selectedCue.id}-start`}
              type="number"
              className="cue-time-input"
              defaultValue={+(selectedCue.startMs / 1000).toFixed(2)}
              step="0.1"
              min="0"
              onBlur={(e) => updateCueTime(selectedCue.id, "start", parseFloat(e.target.value))}
              onMouseDown={(e) => e.stopPropagation()}
            />
            <span className="cue-time-unit">s →</span>
            <input
              key={`${selectedCue.id}-end`}
              type="number"
              className="cue-time-input"
              defaultValue={+(selectedCue.endMs / 1000).toFixed(2)}
              step="0.1"
              min="0"
              onBlur={(e) => updateCueTime(selectedCue.id, "end", parseFloat(e.target.value))}
              onMouseDown={(e) => e.stopPropagation()}
            />
            <span className="cue-time-unit">s</span>
            <span className="cue-info__dur">({((selectedCue.endMs - selectedCue.startMs) / 1000).toFixed(1)}s)</span>
          </div>
          <button
            className="cue-detail-delete"
            onMouseDown={(e) => { e.stopPropagation(); deleteCue(selectedCue.id); }}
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
    );
  };

  return (
    <div className="cue-timeline" ref={containerRef}>
      {/* Inline timeline */}
      <div className="cue-timeline__inline-wrapper">
        {renderTrack(inlineTrackRef, inlineCanvasRef, inlineTrackWidth, INLINE_HEIGHT)}
        <button
          className="cue-timeline__expand-btn"
          onClick={() => setExpanded(true)}
          title="Expand editor"
        >
          ⤢ Expand
        </button>
      </div>

      {localCues.length === 0 && !selectedCue && (
        <p className="cue-timeline__hint">Click and drag on the timeline to add a cue</p>
      )}
      {renderDetailPanel(false)}

      {/* Modal */}
      {expanded && (
        <div
          className="cue-timeline__modal-overlay"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setExpanded(false); }}
        >
          <div className="cue-timeline__modal">
            <div className="cue-timeline__modal-header">
              <span className="cue-timeline__modal-title">Lighting Cues</span>
              <button className="cue-timeline__modal-close" onClick={() => setExpanded(false)}>×</button>
            </div>
            <div className="cue-timeline__modal-body">
              {renderTrack(modalTrackRef, modalCanvasRef, modalTrackWidth, MODAL_HEIGHT)}
              {renderDetailPanel(true)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
