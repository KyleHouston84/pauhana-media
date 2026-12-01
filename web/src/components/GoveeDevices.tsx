import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { getGoveeDevices, setGoveePower } from "../api";
import type { GoveeDevice } from "../api";

export function GoveeDevices() {
  const [devices, setDevices] = useState<GoveeDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [powering, setPowering] = useState(false);
  const [allOn, setAllOn] = useState(false);
  const [message, setMessage] = useState("");

  const showMessage = (msg: string) => {
    setMessage(msg);
    setTimeout(() => setMessage(""), 3000);
  };

  useEffect(() => {
    getGoveeDevices()
      .then((data) => setDevices(data.devices))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handlePowerAll = async (on: boolean) => {
    if (devices.length === 0) return;
    setPowering(true);
    setAllOn(on);
    try {
      const results = await Promise.allSettled(devices.map((d) => setGoveePower(d.device, on)));
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed > 0) showMessage(`${failed} device${failed > 1 ? "s" : ""} didn't respond`);
    } finally {
      setPowering(false);
    }
  };

  return (
    <div className="card">
      <h2>💡 Govee Lights {!loading && `(${devices.length})`}</h2>

      {loading ? (
        <p className="placeholder-text">Loading…</p>
      ) : devices.length === 0 ? (
        <p className="placeholder-text">No Govee devices found</p>
      ) : (
        <div className="status-grid">
          {devices.map((device) => (
            <div key={device.device} className="status-item">
              <span className="status-label">{device.deviceName}</span>
              <span className="status-value status-mono" style={{ fontSize: "0.8em" }}>{device.model}</span>
            </div>
          ))}
        </div>
      )}

      <div className="all-lights-row">
        <span className="all-lights-label">All Lights</span>
        <label className="toggle-switch" title={allOn ? "Turn all off" : "Turn all on"}>
          <input
            type="checkbox"
            checked={allOn}
            onChange={(e) => handlePowerAll(e.target.checked)}
            disabled={powering || devices.length === 0}
          />
          <span className="toggle-slider"></span>
        </label>
      </div>

      <div className="card-actions">
        <Link to="/admin/govee" className="trigger-button">
          ⚙️ Configure
        </Link>
      </div>

      {message && <div className="warning-message">{message}</div>}
    </div>
  );
}
