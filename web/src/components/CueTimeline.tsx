import { useState, useEffect, useRef, useCallback } from "react";

interface DeviceCue {
  startMs: number;
  endMs: number;
  effect: string;
}

interface DeviceTrackData {
  deviceName: string;
  cues: DeviceCue[];
}

interface CueTimelineProps {
  tracks: DeviceTrackData[];
  durationMs: number;
  audioSrc?: string;
  availableDevices: string[];
  allEffects: string[];
  onChange: (tracks: DeviceTrackData[]) => void;
  disabled?: boolean;
}

interface DeviceCueWithId extends DeviceCue {
  id: string;
}

interface LocalTrack {
  deviceName: string;
  cues: DeviceCueWithId[];
}

type DragOp =
  | { type: "none" }
  | { type: "new"; deviceName: string; anchorMs: number; currentMs: number }
  | { type: "move"; deviceName: string; id: string; origStart: number; origEnd: number; anchorMs: number; currentMs: number }
  | { type: "resize-left"; deviceName: string; id: string; origEnd: number; currentMs: number }
  | { type: "resize-right"; deviceName: string; id: string; origStart: number; currentMs: number };

const TRACK_HEIGHT = 64;
const MODAL_TRACK_HEIGHT = 120;
const LABEL_WIDTH = 128;
const REMOVE_BTN_WIDTH = 28;
const MIN_CUE_MS = 300;
const HANDLE_PX = 8;
const NUM_BINS = 600;

let _idCounter = 0;
function nextId(): string {
  return `cue-${++_idCounter}`;
}

function formatMs(ms: number): string {
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  const sec = (s % 60).toFixed(1).padStart(4, "0");
  return `${m}:${sec}`;
}

export function CueTimeline({ tracks, durationMs, audioSrc, availableDevices, allEffects, onChange, disabled }: CueTimelineProps) {
  const [localTracks, setLocalTracks] = useState<LocalTrack[]>(() =>
    tracks.map((t) => ({ deviceName: t.deviceName, cues: t.cues.map((c) => ({ ...c, id: nextId() })) }))
  );
  const [dragOp, setDragOp] = useState<DragOp>({ type: "none" });
  const [selectedCue, setSelectedCue] = useState<{ deviceName: string; cueId: string } | null>(null);
  const [waveformBins, setWaveformBins] = useState<Float32Array | null>(null);
  const [waveformLoading, setWaveformLoading] = useState(false);
  const [trackWidth, setTrackWidth] = useState(0);
  const [modalTrackWidth, setModalTrackWidth] = useState(0);
  const [expanded, setExpanded] = useState(false);

  // Refs for canvas drawing
  const canvasRefs = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const modalCanvasRefs = useRef<Map<string, HTMLCanvasElement>>(new Map());

  // Sizing refs — hidden divs that mirror the flex:1 track layout
  const sizeRef = useRef<HTMLDivElement>(null);
  const modalSizeRef = useRef<HTMLDivElement>(null);

  // Ref to the dragged track element, for position calculations in container handlers
  const draggedTrackEl = useRef<HTMLDivElement | null>(null);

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
        // waveform optional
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

  // Redraw all inline canvases
  useEffect(() => {
    for (const [, canvas] of canvasRefs.current) {
      drawToCanvas(canvas, trackWidth, TRACK_HEIGHT);
    }
  }, [drawToCanvas, trackWidth]);

  // Redraw all modal canvases
  useEffect(() => {
    if (!expanded) return;
    for (const [, canvas] of modalCanvasRefs.current) {
      drawToCanvas(canvas, modalTrackWidth, MODAL_TRACK_HEIGHT);
    }
  }, [drawToCanvas, modalTrackWidth, expanded]);

  // ResizeObserver for inline track width sizer
  useEffect(() => {
    if (!sizeRef.current) return;
    const ro = new ResizeObserver((entries) => setTrackWidth(entries[0].contentRect.width));
    ro.observe(sizeRef.current);
    return () => ro.disconnect();
  }, []);

  // ResizeObserver for modal track width sizer
  useEffect(() => {
    if (!expanded || !modalSizeRef.current) return;
    const ro = new ResizeObserver((entries) => setModalTrackWidth(entries[0].contentRect.width));
    ro.observe(modalSizeRef.current);
    return () => ro.disconnect();
  }, [expanded]);

  // Body scroll lock + Escape when modal open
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

  const emit = (lt: LocalTrack[]) => {
    onChange(lt.map(({ deviceName, cues }) => ({
      deviceName,
      cues: cues.map(({ startMs, endMs, effect }) => ({ startMs, endMs, effect })),
    })));
  };

  const activeTrackWidth = expanded ? modalTrackWidth : trackWidth;

  const getEventMsFromEl = (clientX: number, el: HTMLDivElement, w: number): number => {
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(durationMs, ((clientX - rect.left) / w) * durationMs));
  };

  const hitTest = (ms: number, cues: DeviceCueWithId[], w: number) => {
    const threshMs = (HANDLE_PX / w) * durationMs;
    for (let i = cues.length - 1; i >= 0; i--) {
      const c = cues[i];
      if (ms >= c.startMs - threshMs && ms <= c.startMs + threshMs) return { type: "handle-left" as const, cue: c };
      if (ms >= c.endMs - threshMs && ms <= c.endMs + threshMs) return { type: "handle-right" as const, cue: c };
      if (ms > c.startMs && ms < c.endMs) return { type: "body" as const, cue: c };
    }
    return null;
  };

  const displayCuesFor = (deviceName: string): DeviceCueWithId[] => {
    const track = localTracks.find((t) => t.deviceName === deviceName);
    if (!track) return [];
    if (dragOp.type === "none" || dragOp.deviceName !== deviceName) return track.cues;
    return track.cues.map((c) => {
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
  };

  const commitDrag = (op: DragOp) => {
    if (op.type === "none") return;
    if (op.type === "new") {
      const start = Math.min(op.anchorMs, op.currentMs);
      const end = Math.max(op.anchorMs, op.currentMs);
      if (end - start < MIN_CUE_MS) return;
      const newCue: DeviceCueWithId = {
        id: nextId(),
        startMs: Math.round(start),
        endMs: Math.round(end),
        effect: allEffects[0] ?? "STORM_FLASH",
      };
      const updated = localTracks.map((t) =>
        t.deviceName === op.deviceName ? { ...t, cues: [...t.cues, newCue] } : t
      );
      setLocalTracks(updated);
      setSelectedCue({ deviceName: op.deviceName, cueId: newCue.id });
      emit(updated);
      return;
    }
    const updated = localTracks.map((t) => {
      if (t.deviceName !== op.deviceName) return t;
      return {
        ...t,
        cues: t.cues.map((c) => {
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
        }),
      };
    });
    setLocalTracks(updated);
    emit(updated);
  };

  // Track mouse down — fires on each track div
  const handleTrackMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    const trackEl = e.currentTarget;
    const deviceName = trackEl.dataset.deviceName!;
    draggedTrackEl.current = trackEl;
    const ms = getEventMsFromEl(e.clientX, trackEl, activeTrackWidth);
    const track = localTracks.find((t) => t.deviceName === deviceName);
    const hit = track ? hitTest(ms, displayCuesFor(deviceName), activeTrackWidth) : null;

    if (!hit) {
      setSelectedCue(null);
      setDragOp({ type: "new", deviceName, anchorMs: ms, currentMs: ms });
    } else {
      setSelectedCue({ deviceName, cueId: hit.cue.id });
      if (hit.type === "handle-left") {
        setDragOp({ type: "resize-left", deviceName, id: hit.cue.id, origEnd: hit.cue.endMs, currentMs: ms });
      } else if (hit.type === "handle-right") {
        setDragOp({ type: "resize-right", deviceName, id: hit.cue.id, origStart: hit.cue.startMs, currentMs: ms });
      } else {
        setDragOp({ type: "move", deviceName, id: hit.cue.id, origStart: hit.cue.startMs, origEnd: hit.cue.endMs, anchorMs: ms, currentMs: ms });
      }
    }
  };

  // Container mouse move/up/leave — handle drag completion
  const handleContainerMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragOp.type === "none" || !draggedTrackEl.current) return;
    const ms = getEventMsFromEl(e.clientX, draggedTrackEl.current, activeTrackWidth);
    setDragOp((prev) => prev.type === "none" ? prev : { ...prev, currentMs: ms } as DragOp);
  };

  const handleContainerMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragOp.type === "none" || !draggedTrackEl.current) return;
    const ms = getEventMsFromEl(e.clientX, draggedTrackEl.current, activeTrackWidth);
    commitDrag({ ...dragOp, currentMs: ms } as DragOp);
    setDragOp({ type: "none" });
    draggedTrackEl.current = null;
  };

  const handleContainerMouseLeave = () => {
    if (dragOp.type === "none") return;
    commitDrag(dragOp);
    setDragOp({ type: "none" });
    draggedTrackEl.current = null;
  };

  const deleteCue = (deviceName: string, cueId: string) => {
    const updated = localTracks.map((t) =>
      t.deviceName === deviceName ? { ...t, cues: t.cues.filter((c) => c.id !== cueId) } : t
    );
    setLocalTracks(updated);
    setSelectedCue(null);
    emit(updated);
  };

  const removeTrack = (deviceName: string) => {
    const updated = localTracks.filter((t) => t.deviceName !== deviceName);
    setLocalTracks(updated);
    if (selectedCue?.deviceName === deviceName) setSelectedCue(null);
    emit(updated);
  };

  const addTrack = (deviceName: string) => {
    if (!deviceName || localTracks.some((t) => t.deviceName === deviceName)) return;
    const updated = [...localTracks, { deviceName, cues: [] }];
    setLocalTracks(updated);
    emit(updated);
  };

  const updateCueTime = (deviceName: string, cueId: string, field: "start" | "end", valueSec: number) => {
    if (isNaN(valueSec)) return;
    const ms = Math.round(valueSec * 1000);
    const updated = localTracks.map((t) => {
      if (t.deviceName !== deviceName) return t;
      return {
        ...t,
        cues: t.cues.map((c) => {
          if (c.id !== cueId) return c;
          if (field === "start") return { ...c, startMs: Math.max(0, Math.min(c.endMs - MIN_CUE_MS, ms)) };
          return { ...c, endMs: Math.min(durationMs, Math.max(c.startMs + MIN_CUE_MS, ms)) };
        }),
      };
    });
    setLocalTracks(updated);
    emit(updated);
  };

  const setCueEffect = (deviceName: string, cueId: string, effect: string) => {
    const updated = localTracks.map((t) => {
      if (t.deviceName !== deviceName) return t;
      return { ...t, cues: t.cues.map((c) => c.id === cueId ? { ...c, effect } : c) };
    });
    setLocalTracks(updated);
    emit(updated);
  };

  const dragCursor = dragOp.type === "move" ? "grabbing"
    : dragOp.type === "resize-left" || dragOp.type === "resize-right" ? "ew-resize"
    : dragOp.type === "new" ? "crosshair"
    : "crosshair";

  const tickIntervalSec = durationMs <= 60000 ? 5 : durationMs <= 150000 ? 10 : 30;
  const ticks: number[] = [];
  for (let t = 0; t <= durationMs / 1000; t += tickIntervalSec) ticks.push(t * 1000);

  const unaddedDevices = availableDevices.filter((d) => !localTracks.some((t) => t.deviceName === d));

  const selTrack = selectedCue ? localTracks.find((t) => t.deviceName === selectedCue.deviceName) : null;
  const selCue = selTrack ? displayCuesFor(selectedCue!.deviceName).find((c) => c.id === selectedCue!.cueId) : null;

  const renderDetailPanel = (alwaysShow: boolean) => {
    if (!selCue || !selectedCue) {
      return alwaysShow ? <p className="cue-timeline__hint" style={{ marginTop: "0.75rem" }}>Click a cue to edit it</p> : null;
    }
    return (
      <div className="cue-detail-panel">
        <div className="cue-detail-header">
          <div className="cue-time-inputs">
            <input
              key={`${selectedCue.cueId}-start`}
              type="number"
              className="cue-time-input"
              defaultValue={+(selCue.startMs / 1000).toFixed(2)}
              step="0.1"
              min="0"
              onBlur={(e) => updateCueTime(selectedCue.deviceName, selectedCue.cueId, "start", parseFloat(e.target.value))}
              onMouseDown={(e) => e.stopPropagation()}
            />
            <span className="cue-time-unit">s →</span>
            <input
              key={`${selectedCue.cueId}-end`}
              type="number"
              className="cue-time-input"
              defaultValue={+(selCue.endMs / 1000).toFixed(2)}
              step="0.1"
              min="0"
              onBlur={(e) => updateCueTime(selectedCue.deviceName, selectedCue.cueId, "end", parseFloat(e.target.value))}
              onMouseDown={(e) => e.stopPropagation()}
            />
            <span className="cue-time-unit">s</span>
            <span className="cue-info__dur">({((selCue.endMs - selCue.startMs) / 1000).toFixed(1)}s)</span>
          </div>
          <button
            className="cue-detail-delete"
            onMouseDown={(e) => { e.stopPropagation(); deleteCue(selectedCue.deviceName, selectedCue.cueId); }}
          >
            Delete
          </button>
        </div>
        <div style={{ marginTop: "0.4rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <span className="cue-devices__label">Effect:</span>
          <select
            className="cue-effect-select"
            value={selCue.effect}
            onChange={(e) => setCueEffect(selectedCue.deviceName, selectedCue.cueId, e.target.value)}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {allEffects.map((eff) => <option key={eff} value={eff}>{eff}</option>)}
          </select>
        </div>
      </div>
    );
  };

  const renderTrackRows = (isModal: boolean) => {
    const refs = isModal ? modalCanvasRefs : canvasRefs;
    const height = isModal ? MODAL_TRACK_HEIGHT : TRACK_HEIGHT;
    const sr = isModal ? modalSizeRef : sizeRef;

    return (
      <div
        className="cue-track-rows"
        style={{ cursor: dragCursor }}
        onMouseMove={handleContainerMouseMove}
        onMouseUp={handleContainerMouseUp}
        onMouseLeave={handleContainerMouseLeave}
      >
        {/* Hidden width sizer — same flex:1 layout as track rows */}
        <div style={{ display: "flex", position: "absolute", width: "100%", visibility: "hidden", pointerEvents: "none" }}>
          <div style={{ width: LABEL_WIDTH, flexShrink: 0 }} />
          <div ref={sr} style={{ flex: 1 }} />
          <div style={{ width: REMOVE_BTN_WIDTH, flexShrink: 0 }} />
        </div>

        {localTracks.map((track) => {
          const displayCues = displayCuesFor(track.deviceName);
          const previewCue = dragOp.type === "new" && dragOp.deviceName === track.deviceName
            ? { startMs: Math.min(dragOp.anchorMs, dragOp.currentMs), endMs: Math.max(dragOp.anchorMs, dragOp.currentMs) }
            : null;

          return (
            <div key={track.deviceName} className="cue-track-row">
              <div className="cue-track-label" title={track.deviceName}>{track.deviceName}</div>
              <div
                className="cue-track"
                data-device-name={track.deviceName}
                onMouseDown={handleTrackMouseDown}
              >
                <canvas
                  className="cue-track__canvas"
                  style={{ height }}
                  ref={(el) => {
                    if (el) refs.current.set(track.deviceName, el);
                    else refs.current.delete(track.deviceName);
                  }}
                />
                {waveformLoading && <div className="cue-timeline__loading">Loading…</div>}
                <div className="cue-track__cues">
                  {previewCue && (
                    <div
                      className="cue-block cue-block--preview"
                      style={{
                        left: `${(previewCue.startMs / durationMs) * 100}%`,
                        width: `${((previewCue.endMs - previewCue.startMs) / durationMs) * 100}%`,
                      }}
                    />
                  )}
                  {displayCues.map((cue) => {
                    const isSelected = selectedCue?.cueId === cue.id && selectedCue?.deviceName === track.deviceName;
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
                      </div>
                    );
                  })}
                </div>
              </div>
              <button
                className="cue-track-remove"
                onClick={() => removeTrack(track.deviceName)}
                title={`Remove ${track.deviceName}`}
              >×</button>
            </div>
          );
        })}
      </div>
    );
  };

  const renderAxis = () => (
    <div className="cue-axis-wrapper">
      <div className="cue-timeline__axis">
        {ticks.map((ms) => (
          <div key={ms} className="cue-timeline__tick" style={{ left: `${(ms / durationMs) * 100}%` }}>
            <span className="cue-timeline__tick-label">{formatMs(ms)}</span>
          </div>
        ))}
      </div>
    </div>
  );

  const renderAddDevice = () => {
    if (unaddedDevices.length === 0) return null;
    return (
      <div className="cue-add-device" style={{ paddingLeft: LABEL_WIDTH }}>
        <select
          className="cue-add-device-select"
          value=""
          onChange={(e) => { addTrack(e.target.value); e.target.value = ""; }}
          disabled={disabled}
        >
          <option value="" disabled>+ Add device…</option>
          {unaddedDevices.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </div>
    );
  };

  return (
    <div className="cue-timeline">
      {/* Inline view */}
      <div className="cue-timeline__inline-wrapper">
        {renderAxis()}
        {renderTrackRows(false)}
        {renderAddDevice()}
        {renderDetailPanel(false)}
        {localTracks.length === 0 && (
          <p className="cue-timeline__hint">Add a device above to start placing cues</p>
        )}
        <button className="cue-timeline__expand-btn" onClick={() => setExpanded(true)} title="Expand editor">
          ⤢ Expand
        </button>
      </div>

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
              {renderAxis()}
              {renderTrackRows(true)}
              {renderAddDevice()}
              {localTracks.length === 0 && (
                <p className="cue-timeline__hint">Add a device above to start placing cues</p>
              )}
              {renderDetailPanel(true)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
