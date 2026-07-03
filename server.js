import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';

import { downloadYouTube, transcodeVideo } from './videoProcessor.js';
import { streamManager } from './streamManager.js';

const PORT = process.env.PORT || 3000;
const DB_DIR = path.resolve('db');
const DB_FILE = path.join(DB_DIR, 'db.json');
const VIDEOS_DIR = path.resolve('videos');

// Ensure database folder exists
if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });

// Initialize database with default structure if it doesn't exist
if (!fs.existsSync(DB_FILE)) {
  fs.writeFileSync(DB_FILE, JSON.stringify({
    config: {
      rtmpUrl: 'rtmp://a.rtmp.youtube.com/live2',
      streamKey: ''
    },
    videos: [],
    playlist: []
  }, null, 2), 'utf8');
}

// Database helper functions
function readDb() {
  try {
    const data = fs.readFileSync(DB_FILE, 'utf8');
    return JSON.parse(data);
  } catch (err) {
    console.error('Error reading database:', err);
    return { config: { rtmpUrl: 'rtmp://a.rtmp.youtube.com/live2', streamKey: '' }, videos: [], playlist: [] };
  }
}

function writeDb(data) {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error('Error writing database:', err);
  }
}

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

app.use(cors());
app.use(express.json());
app.use(express.static(path.resolve('public')));

// API Routes

// Get Configuration
app.get('/api/config', (req, res) => {
  const db = readDb();
  res.json(db.config);
});

// Update Configuration
app.post('/api/config', (req, res) => {
  const { rtmpUrl, streamKey } = req.body;
  const db = readDb();
  db.config = { rtmpUrl: rtmpUrl || 'rtmp://a.rtmp.youtube.com/live2', streamKey: streamKey || '' };
  writeDb(db);
  res.json({ success: true, message: 'Configuration saved successfully.', config: db.config });
});

// Get Videos List
app.get('/api/videos', (req, res) => {
  const db = readDb();
  res.json(db.videos);
});

// Trigger YouTube Download & Transcode in Background
app.post('/api/videos/download', async (req, res) => {
  const { url } = req.body;
  if (!url) {
    return res.status(400).json({ error: 'YouTube URL is required.' });
  }

  const taskId = uuidv4();
  
  // Return the taskId immediately so the client can listen to socket progress
  res.json({ success: true, taskId, message: 'Download task scheduled in background.' });

  // Run the download and transcode process asynchronously
  try {
    const rawPath = await downloadYouTube(url, io, taskId);
    
    // For original name, we can parse it from yt-dlp or just use YouTube URL
    const originalName = `YouTube Video (${url.substring(url.length - 11)})`;
    
    const transcodeResult = await transcodeVideo(rawPath, originalName, io, taskId);

    // Save to Database
    const db = readDb();
    db.videos.push(transcodeResult);
    
    // Automatically add to playlist if it's not already there
    db.playlist.push(transcodeResult.id);
    writeDb(db);

    // Broadcast updated video list to all sockets
    io.emit('videos_updated', db.videos);
    io.to(taskId).emit('task_completed', transcodeResult);
  } catch (err) {
    console.error('Download/transcode task failed:', err);
    io.to(taskId).emit('task_failed', { error: err.message });
  }
});

// Upload Video File (Optional / Basic implementation)
// For local files, they can copy a file to the "downloads" folder and we transcode it
app.post('/api/videos/add-local', async (req, res) => {
  const { filePath, originalName } = req.body;
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(400).json({ error: 'Valid local file path is required.' });
  }

  const taskId = uuidv4();
  res.json({ success: true, taskId, message: 'Local file processing scheduled.' });

  try {
    const transcodeResult = await transcodeVideo(filePath, originalName || path.basename(filePath), io, taskId);

    const db = readDb();
    db.videos.push(transcodeResult);
    db.playlist.push(transcodeResult.id);
    writeDb(db);

    io.emit('videos_updated', db.videos);
    io.to(taskId).emit('task_completed', transcodeResult);
  } catch (err) {
    console.error('Local file processing failed:', err);
    io.to(taskId).emit('task_failed', { error: err.message });
  }
});

// Save Playlist Order
app.post('/api/playlist', (req, res) => {
  const { playlist } = req.body; // Array of video IDs
  if (!Array.isArray(playlist)) {
    return res.status(400).json({ error: 'Playlist must be an array of video IDs.' });
  }

  const db = readDb();
  // Filter playlist to ensure IDs actually exist
  const existingIds = db.videos.map(v => v.id);
  db.playlist = playlist.filter(id => existingIds.includes(id));
  writeDb(db);

  res.json({ success: true, playlist: db.playlist });
});

// Delete Video
app.delete('/api/videos/:id', (req, res) => {
  const { id } = req.params;
  const db = readDb();
  
  const videoIndex = db.videos.findIndex(v => v.id === id);
  if (videoIndex === -1) {
    return res.status(404).json({ error: 'Video not found.' });
  }

  const video = db.videos[videoIndex];
  
  // Delete the physical file
  try {
    if (fs.existsSync(video.filePath)) {
      fs.unlinkSync(video.filePath);
    }
  } catch (err) {
    console.error(`Failed to delete video file ${video.filePath}:`, err);
  }

  // Remove from videos and playlist
  db.videos.splice(videoIndex, 1);
  db.playlist = db.playlist.filter(pId => pId !== id);
  writeDb(db);

  res.json({ success: true, message: 'Video deleted.' });
  io.emit('videos_updated', db.videos);
});

// Stream Controls
app.post('/api/stream/start', (req, res) => {
  const db = readDb();
  if (db.playlist.length === 0) {
    return res.status(400).json({ error: 'Cannot start stream: playlist is empty. Please add a video first.' });
  }

  if (!db.config.streamKey) {
    return res.status(400).json({ error: 'Cannot start stream: Stream Key is missing in Configuration.' });
  }

  // Map playlist IDs to video objects
  const activePlaylist = db.playlist
    .map(id => db.videos.find(v => v.id === id))
    .filter(Boolean);

  if (activePlaylist.length === 0) {
    return res.status(400).json({ error: 'Cannot start stream: none of the playlist videos exist on disk.' });
  }

  streamManager.startStream(db.config, activePlaylist, io);
  res.json({ success: true, message: 'Stream starting process initiated.' });
});

app.post('/api/stream/stop', (req, res) => {
  streamManager.stopStream();
  res.json({ success: true, message: 'Stream stop process initiated.' });
});

app.get('/api/stream/status', (req, res) => {
  res.json(streamManager.getStatus());
});

app.get('/api/stream/logs', (req, res) => {
  res.json(streamManager.getLogs());
});

// Socket Connection Handler
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  // Allow client to join a room for a specific background task progress
  socket.on('join_task', (taskId) => {
    socket.join(taskId);
    console.log(`Socket ${socket.id} joined task room: ${taskId}`);
  });

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
});

// Start Server
httpServer.listen(PORT, () => {
  console.log(`==================================================`);
  console.log(`  24/7 Live Stream App running at http://localhost:${PORT}`);
  console.log(`==================================================`);
});
