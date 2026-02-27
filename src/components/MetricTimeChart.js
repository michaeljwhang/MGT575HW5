import { useRef, useState } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import html2canvas from 'html2canvas';

function CustomTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const p = payload[0];
  return (
    <div className="metric-tooltip">
      <div className="metric-tooltip-title">{label}</div>
      <div className="metric-tooltip-value">
        {p.value?.toLocaleString?.() ?? p.value}
      </div>
      {p.payload?.title && <div className="metric-tooltip-sub">{p.payload.title}</div>}
    </div>
  );
}

export default function MetricTimeChart({ chart }) {
  const containerRef = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [downloading, setDownloading] = useState(false);

  if (!chart?.points?.length) return null;

  const handleDownload = async () => {
    if (!containerRef.current) return;
    setDownloading(true);
    try {
      const canvas = await html2canvas(containerRef.current);
      const dataUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `${chart.metricField}_vs_${chart.dateField}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setDownloading(false);
    }
  };

  const inner = (
    <div className="metric-chart-inner" ref={containerRef}>
      <ResponsiveContainer width="100%" height={300}>
        <LineChart data={chart.points}>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.07)" />
          <XAxis
            dataKey="date"
            tick={{ fill: 'rgba(255,255,255,0.6)', fontSize: 11 }}
            tickLine={false}
          />
          <YAxis
            tick={{ fill: 'rgba(255,255,255,0.6)', fontSize: 11 }}
            tickLine={false}
          />
          <Tooltip content={<CustomTooltip />} />
          <Line
            type="monotone"
            dataKey="value"
            stroke="#4ade80"
            strokeWidth={2}
            dot={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );

  return (
    <>
      <div
        className="metric-chart-wrapper"
        onClick={() => setExpanded(true)}
        role="button"
        tabIndex={0}
      >
        <p className="metric-chart-label">
          {chart.metricField} vs {chart.dateField}
        </p>
        {inner}
        <p className="metric-chart-hint">Click to enlarge and download</p>
      </div>
      {expanded && (
        <div className="metric-modal" onClick={() => setExpanded(false)}>
          <div
            className="metric-modal-content"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>
              {chart.metricField} vs {chart.dateField}
            </h3>
            <div className="metric-modal-chart">{inner}</div>
            <div className="metric-modal-actions">
              <button type="button" onClick={handleDownload} disabled={downloading}>
                {downloading ? 'Downloading…' : 'Download PNG'}
              </button>
              <button type="button" onClick={() => setExpanded(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

