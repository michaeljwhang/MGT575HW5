require('dotenv').config();
const express = require('express');
const { MongoClient, ObjectId } = require('mongodb');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const fetch = (...args) => import('node-fetch').then(({ default: f }) => f(...args));

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

const URI = process.env.REACT_APP_MONGODB_URI || process.env.MONGODB_URI || process.env.REACT_APP_MONGO_URI;
const DB = 'chatapp';

let client;
let dbPromise;

async function dohJson(url) {
  const resp = await fetch(url, { headers: { accept: 'application/dns-json' } });
  if (!resp.ok) throw new Error(`DoH request failed: ${resp.status}`);
  return resp.json();
}

function parseDnsTxtAnswers(answers) {
  const txts = (answers || [])
    .filter((a) => a && typeof a.data === 'string')
    .map((a) => a.data)
    .map((s) => s.replace(/^"|"$/g, '').replace(/\\"/g, '"'));
  // Atlas TXT often comes as one quoted string already containing &-joined params.
  return txts.join('');
}

function parseDnsSrvAnswers(answers) {
  // data format: "priority weight port target"
  return (answers || [])
    .filter((a) => a && typeof a.data === 'string')
    .map((a) => a.data.trim().split(/\s+/))
    .filter((parts) => parts.length === 4)
    .map(([, , port, target]) => ({
      host: target.endsWith('.') ? target.slice(0, -1) : target,
      port: Number(port),
    }))
    .filter((r) => r.host && r.port);
}

async function buildSeedlistUriFromSrv(mongodbSrvUri) {
  const u = new URL(mongodbSrvUri);
  const hostname = u.hostname; // e.g. cluster0.xxx.mongodb.net
  const username = decodeURIComponent(u.username || '');
  const password = decodeURIComponent(u.password || '');

  const srvName = `_mongodb._tcp.${hostname}`;

  // Google DNS-over-HTTPS
  const srvJson = await dohJson(
    `https://dns.google/resolve?name=${encodeURIComponent(srvName)}&type=SRV`
  );
  const txtJson = await dohJson(
    `https://dns.google/resolve?name=${encodeURIComponent(hostname)}&type=TXT`
  );

  const hosts = parseDnsSrvAnswers(srvJson.Answer);
  if (!hosts.length) throw new Error('DoH SRV lookup returned no hosts');

  const txt = parseDnsTxtAnswers(txtJson.Answer);
  // Atlas typically expects tls, replicaSet, authSource, retryWrites, w
  const baseParams = new URLSearchParams(txt || '');
  baseParams.set('tls', 'true');
  baseParams.set('retryWrites', baseParams.get('retryWrites') || 'true');
  baseParams.set('w', baseParams.get('w') || 'majority');
  baseParams.set('appName', 'chatapp_websearch_code');

  const auth =
    username || password
      ? `${encodeURIComponent(username)}:${encodeURIComponent(password)}@`
      : '';
  const seedlist = hosts.map((h) => `${h.host}:${h.port}`).join(',');
  const qs = baseParams.toString();
  return `mongodb://${auth}${seedlist}/?${qs}`;
}

async function getDb() {
  if (!URI) {
    throw new Error('MongoDB URI not configured');
  }

  if (!dbPromise) {
    const connectWithFallback = async () => {
      try {
        const c = await MongoClient.connect(URI, { serverSelectionTimeoutMS: 10000 });
        return c;
      } catch (err) {
        // Some environments block DNS SRV lookups used by mongodb+srv.
        // If that happens, resolve SRV/TXT via DNS-over-HTTPS and connect via seedlist.
        if (err.message && err.message.includes('querySrv') && URI.startsWith('mongodb+srv://')) {
          const seedUri = await buildSeedlistUriFromSrv(URI);
          console.error(
            'MongoDB SRV lookup failed, retrying with DoH seedlist URI:',
            seedUri.replace(/:\/\/[^@]+@/, '://***:***@')
          );
          const c = await MongoClient.connect(seedUri, { serverSelectionTimeoutMS: 10000 });
          return c;
        }
        throw err;
      }
    };

    dbPromise = connectWithFallback()
      .then((c) => {
        client = c;
        const db = c.db(DB);
        console.log('MongoDB connected');
        return db;
      })
      .catch((err) => {
        dbPromise = null;
        throw err;
      });
  }

  return dbPromise;
}

app.get('/', (req, res) => {
  res.send(`
    <html>
      <body style="font-family:sans-serif;padding:2rem;background:#00356b;color:white;min-height:100vh;display:flex;align-items:center;justify-content:center;margin:0">
        <div style="text-align:center">
          <h1>Chat API Server</h1>
          <p>Backend is running. Use the React app at <a href="http://localhost:3000" style="color:#ffd700">localhost:3000</a></p>
          <p><a href="/api/status" style="color:#ffd700">Check DB status</a></p>
        </div>
      </body>
    </html>
  `);
});

app.get('/api/status', async (req, res) => {
  try {
    const db = await getDb();
    const usersCount = await db.collection('users').countDocuments();
    const sessionsCount = await db.collection('sessions').countDocuments();
    res.json({ usersCount, sessionsCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── YouTube channel JSON download ──────────────────────────────────────────────

function parseISODurationToSeconds(iso) {
  if (!iso || typeof iso !== 'string') return null;
  const m = iso.match(
    /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i
  );
  if (!m) return null;
  const h = parseInt(m[1] || '0', 10);
  const min = parseInt(m[2] || '0', 10);
  const s = parseInt(m[3] || '0', 10);
  return h * 3600 + min * 60 + s;
}

async function resolveChannelIdFromUrl(channelUrl, apiKey) {
  let u;
  try {
    u = new URL(channelUrl);
  } catch (err) {
    console.error('Invalid YouTube URL:', channelUrl, err.message);
    return null;
  }

  const parts = u.pathname.split('/').filter(Boolean);
  if (!parts.length) return null;

  // 1) Direct /channel/ID URLs
  if (parts[0] === 'channel' && parts[1]) {
    return parts[1];
  }

  // Helper: generic channel search fallback by query string
  const searchForChannelId = async (query) => {
    const resp = await fetch(
      `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&maxResults=1&q=${encodeURIComponent(
        query
      )}&key=${apiKey}`
    );
    const json = await resp.json();
    const item = json.items && json.items[0];
    return item && item.id && item.id.channelId ? item.id.channelId : null;
  };

  // 2) @handle URLs
  if (parts[0].startsWith('@')) {
    const handle = parts[0];
    const handleName = handle.startsWith('@') ? handle.slice(1) : handle;
    try {
      const resp = await fetch(
        `https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails&forHandle=${encodeURIComponent(
          handleName
        )}&key=${apiKey}`
      );
      const json = await resp.json();
      const ch = json.items && json.items[0];
      if (ch) {
        return {
          id: ch.id,
          uploadsPlaylistId: ch.contentDetails.relatedPlaylists.uploads,
          title: ch.snippet.title,
        };
      }
    } catch (err) {
      console.error('forHandle lookup failed, falling back to search:', err.message);
    }
    // Fallback: plain search by handle
    const foundId = await searchForChannelId(handleName);
    if (foundId) return foundId;
  }

  // 3) /user/USERNAME or /c/CHANNELNAME URLs → try channels.forUsername then search
  if ((parts[0] === 'user' || parts[0] === 'c') && parts[1]) {
    const username = parts[1];
    try {
      const resp = await fetch(
        `https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails&forUsername=${encodeURIComponent(
          username
        )}&key=${apiKey}`
      );
      const json = await resp.json();
      const ch = json.items && json.items[0];
      if (ch) {
        return {
          id: ch.id,
          uploadsPlaylistId: ch.contentDetails.relatedPlaylists.uploads,
          title: ch.snippet.title,
        };
      }
    } catch (err) {
      console.error('forUsername lookup failed, falling back to search:', err.message);
    }
    const foundId = await searchForChannelId(username);
    if (foundId) return foundId;
  }

  // 4) Last-resort search using the full path segment
  const lastSegment = parts[parts.length - 1];
  const fallbackId = await searchForChannelId(lastSegment);
  return fallbackId;
}

async function fetchChannelVideos(channelUrl, maxVideos, apiKey) {
  const resolved = await resolveChannelIdFromUrl(channelUrl, apiKey);
  if (!resolved) {
    throw new Error('Unable to resolve channel from URL. Use a /channel/ or @handle URL.');
  }
  const { id: channelId, uploadsPlaylistId, title: channelTitle } =
    typeof resolved === 'string'
      ? { id: resolved, uploadsPlaylistId: null, title: null }
      : resolved;

  let playlistId = uploadsPlaylistId;

  if (!playlistId) {
    const chResp = await fetch(
      `https://www.googleapis.com/youtube/v3/channels?part=contentDetails,snippet&id=${encodeURIComponent(
        channelId
      )}&key=${apiKey}`
    );
    const chJson = await chResp.json();
    const ch = chJson.items && chJson.items[0];
    if (!ch) throw new Error('Channel not found.');
    playlistId = ch.contentDetails.relatedPlaylists.uploads;
  }

  const videos = [];
  let nextPageToken = '';

  while (videos.length < maxVideos) {
    const resp = await fetch(
      `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${encodeURIComponent(
        playlistId
      )}&maxResults=${Math.min(50, maxVideos - videos.length)}${nextPageToken ? `&pageToken=${nextPageToken}` : ''}&key=${apiKey}`
    );
    const json = await resp.json();
    const items = json.items || [];
    if (!items.length) break;

    const batchIds = items
      .map((it) => it.contentDetails && it.contentDetails.videoId)
      .filter(Boolean);
    if (!batchIds.length) break;

    const vidsResp = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,statistics&id=${batchIds
        .map(encodeURIComponent)
        .join(',')}&key=${apiKey}`
    );
    const vidsJson = await vidsResp.json();
    const byId = {};
    (vidsJson.items || []).forEach((v) => {
      byId[v.id] = v;
    });

    for (const it of items) {
      const vidId = it.contentDetails && it.contentDetails.videoId;
      const v = byId[vidId];
      if (!v) continue;
      const sn = v.snippet || {};
      const cd = v.contentDetails || {};
      const st = v.statistics || {};
      videos.push({
        video_id: vidId,
        title: sn.title || '',
        description: sn.description || '',
        video_url: `https://www.youtube.com/watch?v=${vidId}`,
        published_at: sn.publishedAt || null,
        duration_seconds: parseISODurationToSeconds(cd.duration),
        view_count: st.viewCount ? Number(st.viewCount) : null,
        like_count: st.likeCount ? Number(st.likeCount) : null,
        comment_count: st.commentCount ? Number(st.commentCount) : null,
        thumbnail_url:
          (sn.thumbnails && (sn.thumbnails.maxres || sn.thumbnails.high || sn.thumbnails.medium || sn.thumbnails.default)?.url) ||
          null,
        transcript: null,
      });
      if (videos.length >= maxVideos) break;
    }

    if (videos.length >= maxVideos || !json.nextPageToken) break;
    nextPageToken = json.nextPageToken;
  }

  return {
    channelId,
    channelTitle,
    videoCount: videos.length,
    videos,
  };
}

app.post('/api/youtube/channel', async (req, res) => {
  try {
    const apiKey = process.env.REACT_APP_YOUTUBE_API_KEY || process.env.YOUTUBE_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'YouTube API key not configured on server.' });
    }
    const { channelUrl, maxVideos } = req.body || {};
    if (!channelUrl) {
      return res.status(400).json({ error: 'channelUrl is required' });
    }
    const n = Math.min(100, Math.max(1, Number(maxVideos) || 10));
    const payload = await fetchChannelVideos(channelUrl, n, apiKey);
    res.json(payload);
  } catch (err) {
    console.error('YouTube channel fetch failed:', err.message);
    res.status(500).json({ error: err.message || 'Failed to fetch channel data' });
  }
});

// ── Users ────────────────────────────────────────────────────────────────────

app.post('/api/users', async (req, res) => {
  try {
    const db = await getDb();
    const { username, password, email, firstName, lastName } = req.body;
    if (!username || !password)
      return res.status(400).json({ error: 'Username and password required' });
    const name = String(username).trim().toLowerCase();
    const existing = await db.collection('users').findOne({ username: name });
    if (existing) return res.status(400).json({ error: 'Username already exists' });
    const hashed = await bcrypt.hash(password, 10);
    await db.collection('users').insertOne({
      username: name,
      password: hashed,
      email: email ? String(email).trim().toLowerCase() : null,
      firstName: firstName ? String(firstName).trim() : null,
      lastName: lastName ? String(lastName).trim() : null,
      createdAt: new Date().toISOString(),
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/users/login', async (req, res) => {
  try {
    const db = await getDb();
    const { username, password } = req.body;
    if (!username || !password)
      return res.status(400).json({ error: 'Username and password required' });
    const name = username.trim().toLowerCase();
    const user = await db.collection('users').findOne({ username: name });
    if (!user) return res.status(401).json({ error: 'User not found' });
    const ok = await bcrypt.compare(password, user.password);
    if (!ok) return res.status(401).json({ error: 'Invalid password' });
    res.json({
      ok: true,
      username: name,
      firstName: user.firstName || null,
      lastName: user.lastName || null,
      email: user.email || null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Sessions ─────────────────────────────────────────────────────────────────

app.get('/api/sessions', async (req, res) => {
  try {
    const db = await getDb();
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: 'username required' });
    const sessions = await db
      .collection('sessions')
      .find({ username })
      .sort({ createdAt: -1 })
      .toArray();
    res.json(
      sessions.map((s) => ({
        id: s._id.toString(),
        agent: s.agent || null,
        title: s.title || null,
        createdAt: s.createdAt,
        messageCount: (s.messages || []).length,
      }))
    );
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/sessions', async (req, res) => {
  try {
    const db = await getDb();
    const { username, agent } = req.body;
    if (!username) return res.status(400).json({ error: 'username required' });
    const { title } = req.body;
    const result = await db.collection('sessions').insertOne({
      username,
      agent: agent || null,
      title: title || null,
      createdAt: new Date().toISOString(),
      messages: [],
    });
    res.json({ id: result.insertedId.toString() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/sessions/:id', async (req, res) => {
  try {
    const db = await getDb();
    await db.collection('sessions').deleteOne({ _id: new ObjectId(req.params.id) });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/sessions/:id/title', async (req, res) => {
  try {
    const db = await getDb();
    const { title } = req.body;
    await db.collection('sessions').updateOne(
      { _id: new ObjectId(req.params.id) },
      { $set: { title } }
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Messages ─────────────────────────────────────────────────────────────────

app.post('/api/messages', async (req, res) => {
  try {
    const db = await getDb();
    const { session_id, role, content, imageData, charts, toolCalls } = req.body;
    if (!session_id || !role || content === undefined)
      return res.status(400).json({ error: 'session_id, role, content required' });
    const msg = {
      role,
      content,
      timestamp: new Date().toISOString(),
      ...(imageData && {
        imageData: Array.isArray(imageData) ? imageData : [imageData],
      }),
      ...(charts?.length && { charts }),
      ...(toolCalls?.length && { toolCalls }),
    };
    await db.collection('sessions').updateOne(
      { _id: new ObjectId(session_id) },
      { $push: { messages: msg } }
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/messages', async (req, res) => {
  try {
    const db = await getDb();
    const { session_id } = req.query;
    if (!session_id) return res.status(400).json({ error: 'session_id required' });
    const doc = await db
      .collection('sessions')
      .findOne({ _id: new ObjectId(session_id) });
    const raw = doc?.messages || [];
    const msgs = raw.map((m, i) => {
      const arr = m.imageData
        ? Array.isArray(m.imageData)
          ? m.imageData
          : [m.imageData]
        : [];
      return {
        id: `${doc._id}-${i}`,
        role: m.role,
        content: m.content,
        timestamp: m.timestamp,
        images: arr.length
          ? arr.map((img) => ({ data: img.data, mimeType: img.mimeType }))
          : undefined,
        charts: m.charts?.length ? m.charts : undefined,
        toolCalls: m.toolCalls?.length ? m.toolCalls : undefined,
      };
    });
    res.json(msgs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3001;

app.listen(PORT, () => console.log(`Server on http://localhost:${PORT}`));

// Kick off an initial connection in the background so first requests are fast,
// but allow getDb() to retry if it fails.
getDb().catch((err) => {
  console.error('MongoDB connection failed:', err.message);
});
