import { useState } from 'react';

const YT_API_BASE = '/api/youtube/channel';

export default function YouTubeChannelDownload({ onLoaded }) {
  const [url, setUrl] = useState('https://www.youtube.com/@veritasium');
  const [maxVideos, setMaxVideos] = useState(10);
  const [progress, setProgress] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState(null);

  const handleDownload = async (e) => {
    e.preventDefault();
    setError('');
    setSummary(null);

    const n = Math.min(100, Math.max(1, Number(maxVideos) || 10));
    setMaxVideos(n);

    setLoading(true);
    setProgress(5);

    // Fake progress bar while the request is in flight
    let pct = 5;
    const timer = setInterval(() => {
      pct = Math.min(90, pct + 5);
      setProgress(pct);
    }, 400);

    try {
      const res = await fetch(YT_API_BASE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelUrl: url.trim(), maxVideos: n }),
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(text || res.statusText);
      }
      const data = text ? JSON.parse(text) : {};
      clearInterval(timer);
      setProgress(100);
      setLoading(false);

      const videos = data.videos || [];
      setSummary({
        channelTitle: data.channelTitle || 'Unknown channel',
        count: videos.length,
      });

      // Trigger client-side download of the JSON file
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      });
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = `${(data.channelTitle || 'channel').replace(/\s+/g, '_').toLowerCase()}_${videos.length}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(href);

      if (onLoaded && videos.length) {
        onLoaded(data);
      }
    } catch (err) {
      clearInterval(timer);
      setLoading(false);
      setProgress(0);
      try {
        const j = JSON.parse(err.message);
        setError(j.error || err.message);
      } catch {
        setError(err.message || 'Failed to download channel data');
      }
    }
  };

  return (
    <div className="yt-download">
      <header className="yt-download-header">
        <h2>YouTube Channel Download</h2>
        <p>Fetch structured JSON data for a channel&apos;s recent videos.</p>
      </header>

      <form className="yt-download-form" onSubmit={handleDownload}>
        <label className="yt-field">
          <span>Channel URL</span>
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://www.youtube.com/@veritasium"
            required
          />
        </label>

        <label className="yt-field inline">
          <span>Max videos (1–100)</span>
          <input
            type="number"
            min={1}
            max={100}
            value={maxVideos}
            onChange={(e) => setMaxVideos(e.target.value)}
          />
        </label>

        <button type="submit" disabled={loading}>
          {loading ? 'Downloading…' : 'Download Channel Data'}
        </button>
      </form>

      {loading && (
        <div className="yt-progress">
          <div className="yt-progress-bar">
            <div className="yt-progress-fill" style={{ width: `${progress}%` }} />
          </div>
          <span className="yt-progress-label">Downloading channel data…</span>
        </div>
      )}

      {summary && !loading && (
        <div className="yt-summary">
          <p>
            Downloaded <strong>{summary.count}</strong> videos from{' '}
            <strong>{summary.channelTitle}</strong>.
          </p>
          <p>You can now drag this JSON file into the chat to analyze it.</p>
        </div>
      )}

      {error && <p className="yt-error">{error}</p>}
    </div>
  );
}

