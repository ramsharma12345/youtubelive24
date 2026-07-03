// Establish connection to socket.io
const socket = io();

// UI Elements
const badgeStatus = document.getElementById('stream-status-badge');
const badgeStatusText = badgeStatus.querySelector('.status-text');
const btnStart = document.getElementById('btn-start');
const btnStop = document.getElementById('btn-stop');
const uptimeDisplay = document.getElementById('uptime-display');
const logTerminal = document.getElementById('log-terminal');
const btnClearLogs = document.getElementById('btn-clear-logs');

const configForm = document.getElementById('config-form');
const inputRtmpUrl = document.getElementById('rtmp-url');
const inputStreamKey = document.getElementById('stream-key');
const btnToggleKey = document.getElementById('btn-toggle-key');

const inputYtUrl = document.getElementById('yt-url');
const btnDownload = document.getElementById('btn-download');
const progressContainer = document.getElementById('download-progress-container');
const progressStatusLabel = document.getElementById('download-status-label');
const progressPercentLabel = document.getElementById('download-percent-label');
const progressBarFill = document.getElementById('download-progress-bar');

const playlistEmptyState = document.getElementById('playlist-empty');
const playlistList = document.getElementById('playlist-list');
const queueCountBadge = document.getElementById('queue-count');

// Application State
let streamState = {
  status: 'stopped', // 'stopped', 'streaming', 'error'
  uptimeSeconds: 0,
  reconnectAttempts: 0
};
let videos = [];
let playlist = []; // Array of video IDs
let uptimeInterval = null;

// Initialize App
document.addEventListener('DOMContentLoaded', () => {
  fetchConfig();
  fetchVideos();
  fetchStreamStatus();
  fetchStreamLogs();
  
  // Start polling status regularly
  setInterval(fetchStreamStatus, 5000);
});

// Helper: Append logs to terminal
function appendLog(message, type = 'info-line') {
  const line = document.createElement('div');
  line.classList.add('log-line', type);
  line.innerText = message;
  logTerminal.appendChild(line);
  
  // Auto-scroll to bottom
  logTerminal.scrollTop = logTerminal.scrollHeight;
}

// Fetch Configurations
async function fetchConfig() {
  try {
    const res = await fetch('/api/config');
    const data = await res.json();
    inputRtmpUrl.value = data.rtmpUrl || 'rtmp://a.rtmp.youtube.com/live2';
    inputStreamKey.value = data.streamKey || '';
  } catch (err) {
    appendLog(`[ERROR] Failed to fetch server configurations: ${err.message}`, 'error-line');
  }
}

// Fetch Videos
async function fetchVideos() {
  try {
    const res = await fetch('/api/videos');
    videos = await res.json();
    renderPlaylist();
  } catch (err) {
    appendLog(`[ERROR] Failed to fetch videos list: ${err.message}`, 'error-line');
  }
}

// Fetch Current Stream Status
async function fetchStreamStatus() {
  try {
    const res = await fetch('/api/stream/status');
    const statusData = await res.json();
    updateStreamUI(statusData);
  } catch (err) {
    console.error('Failed to fetch stream status:', err);
  }
}

// Fetch Last Logs
async function fetchStreamLogs() {
  try {
    const res = await fetch('/api/stream/logs');
    const logs = await res.json();
    if (logs.length > 0) {
      logTerminal.innerHTML = '';
      logs.forEach(log => {
        let type = 'info-line';
        if (log.includes('Error') || log.includes('failed')) type = 'error-line';
        if (log.includes('exited') || log.includes('Stopping')) type = 'system-line';
        appendLog(log, type);
      });
    }
  } catch (err) {
    console.error('Failed to fetch logs:', err);
  }
}

// Save Configuration
configForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const config = {
    rtmpUrl: inputRtmpUrl.value.trim(),
    streamKey: inputStreamKey.value.trim()
  };

  try {
    const res = await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config)
    });
    const result = await res.json();
    if (result.success) {
      appendLog('[SYSTEM] Configuration saved successfully.', 'success-line');
      alert('Settings saved!');
    } else {
      appendLog(`[ERROR] Failed to save configuration: ${result.error}`, 'error-line');
    }
  } catch (err) {
    appendLog(`[ERROR] Save config failed: ${err.message}`, 'error-line');
  }
});

// Toggle Stream Key Visibility
btnToggleKey.addEventListener('click', () => {
  const isPassword = inputStreamKey.type === 'password';
  inputStreamKey.type = isPassword ? 'text' : 'password';
  btnToggleKey.querySelector('i').className = isPassword ? 'fa-solid fa-eye-slash' : 'fa-solid fa-eye';
});

// Format Uptime
function formatUptime(totalSeconds) {
  const hours = Math.floor(totalSeconds / 3600).toString().padStart(2, '0');
  const minutes = Math.floor((totalSeconds % 3600) / 60).toString().padStart(2, '0');
  const seconds = (totalSeconds % 60).toString().padStart(2, '0');
  return `Uptime: ${hours}:${minutes}:${seconds}`;
}

// Update Stream status UI
function updateStreamUI(statusData) {
  const prevStatus = streamState.status;
  streamState = statusData;

  // Set status badge classes
  badgeStatus.className = `status-badge ${streamState.status}`;
  badgeStatusText.innerText = streamState.status.toUpperCase();

  // Buttons enable/disable
  if (streamState.status === 'streaming') {
    btnStart.disabled = true;
    btnStop.disabled = false;
    
    // Start local timer count-up if not already running
    if (!uptimeInterval) {
      uptimeInterval = setInterval(() => {
        streamState.uptimeSeconds++;
        uptimeDisplay.innerText = formatUptime(streamState.uptimeSeconds);
      }, 1000);
    }
  } else {
    btnStart.disabled = false;
    btnStop.disabled = true;
    
    // Stop local timer
    if (uptimeInterval) {
      clearInterval(uptimeInterval);
      uptimeInterval = null;
    }
    
    uptimeDisplay.innerText = 'Uptime: 00:00:00';
  }

  // Log system updates when state switches
  if (prevStatus !== streamState.status) {
    if (streamState.status === 'streaming') {
      appendLog('[SYSTEM] Stream is now LIVE!', 'success-line');
    } else if (streamState.status === 'stopped') {
      appendLog('[SYSTEM] Stream has been stopped.', 'system-line');
    } else if (streamState.status === 'error') {
      appendLog(`[ERROR] Stream stopped with error: ${streamState.errorMessage || 'Unknown error'}`, 'error-line');
    }
  }
}

// Start Stream Control
btnStart.addEventListener('click', async () => {
  if (videos.length === 0) {
    alert('Please add at least one video before starting the live stream.');
    return;
  }
  
  appendLog('[SYSTEM] Connecting to stream service...', 'system-line');
  try {
    const res = await fetch('/api/stream/start', { method: 'POST' });
    const data = await res.json();
    if (!data.success) {
      appendLog(`[ERROR] Could not start stream: ${data.error}`, 'error-line');
      alert(data.error);
    } else {
      appendLog('[SYSTEM] Live stream service request sent.', 'success-line');
      fetchStreamStatus();
    }
  } catch (err) {
    appendLog(`[ERROR] Start stream failed: ${err.message}`, 'error-line');
  }
});

// Stop Stream Control
btnStop.addEventListener('click', async () => {
  appendLog('[SYSTEM] Requesting stream shutdown...', 'system-line');
  try {
    const res = await fetch('/api/stream/stop', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      fetchStreamStatus();
    }
  } catch (err) {
    appendLog(`[ERROR] Stop stream failed: ${err.message}`, 'error-line');
  }
});

// Download YouTube Video
btnDownload.addEventListener('click', async () => {
  const url = inputYtUrl.value.trim();
  if (!url) {
    alert('Please enter a valid YouTube video link.');
    return;
  }

  btnDownload.disabled = true;
  inputYtUrl.disabled = true;
  progressContainer.classList.remove('hidden');
  progressBarFill.style.width = '0%';
  progressPercentLabel.innerText = '0%';
  progressStatusLabel.innerText = 'Initializing...';
  
  appendLog(`[SYSTEM] Starting processing for YouTube URL: ${url}`, 'system-line');

  try {
    const res = await fetch('/api/videos/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    
    const data = await res.json();
    if (!data.success) {
      throw new Error(data.error || 'Server rejected download task.');
    }
    
    const taskId = data.taskId;
    
    // Subscribe to task rooms for progress updates via Socket.io
    socket.emit('join_task', taskId);
    
    // Listen for progress updates
    const progressHandler = (progressData) => {
      const { step, percent } = progressData;
      progressBarFill.style.width = `${percent}%`;
      progressPercentLabel.innerText = `${percent}%`;
      progressStatusLabel.innerText = step === 'downloading' 
        ? `Downloading video: ${percent}%` 
        : `Transcoding video format: ${percent}%`;
    };
    
    const statusHandler = (statusData) => {
      progressStatusLabel.innerText = statusData.message;
    };
    
    const completionHandler = (videoData) => {
      appendLog(`[SYSTEM] Video added successfully: ${videoData.originalName}`, 'success-line');
      cleanupTaskListeners();
      resetDownloadForm();
      fetchVideos();
    };
    
    const errorHandler = (errData) => {
      appendLog(`[ERROR] Video processing failed: ${errData.message}`, 'error-line');
      cleanupTaskListeners();
      resetDownloadForm();
      alert(`Processing failed: ${errData.message}`);
    };

    function cleanupTaskListeners() {
      socket.off('progress', progressHandler);
      socket.off('status', statusHandler);
      socket.off('task_completed', completionHandler);
      socket.off('task_failed', errorHandler);
    }

    socket.on('progress', progressHandler);
    socket.on('status', statusHandler);
    socket.on('task_completed', completionHandler);
    socket.on('task_failed', errorHandler);

  } catch (err) {
    appendLog(`[ERROR] YouTube Grab failed: ${err.message}`, 'error-line');
    resetDownloadForm();
    alert(`Failed to add YouTube video: ${err.message}`);
  }
});

function resetDownloadForm() {
  btnDownload.disabled = false;
  inputYtUrl.disabled = false;
  inputYtUrl.value = '';
  progressContainer.classList.add('hidden');
}

// Delete Video
async function deleteVideo(id) {
  if (!confirm('Are you sure you want to delete this video? It will be removed from disk.')) {
    return;
  }
  
  try {
    const res = await fetch(`/api/videos/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      appendLog('[SYSTEM] Video deleted successfully.', 'system-line');
      fetchVideos();
    } else {
      appendLog(`[ERROR] Delete failed: ${data.error}`, 'error-line');
    }
  } catch (err) {
    appendLog(`[ERROR] Delete failed: ${err.message}`, 'error-line');
  }
}

// Format Duration
function formatDuration(seconds) {
  if (!seconds) return '00:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

// Format File Size
function formatSize(bytes) {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

// Render Playlist Queue
function renderPlaylist() {
  playlistList.innerHTML = '';
  queueCountBadge.innerText = `${videos.length} videos`;
  
  if (videos.length === 0) {
    playlistEmptyState.classList.remove('hidden');
    playlistList.classList.add('hidden');
    return;
  }
  
  playlistEmptyState.classList.add('hidden');
  playlistList.classList.remove('hidden');
  
  // Render playlist items
  videos.forEach((video, index) => {
    const item = document.createElement('li');
    item.className = 'playlist-item';
    item.innerHTML = `
      <div class="playlist-item-left">
        <span class="playlist-item-icon"><i class="fa-solid fa-play"></i></span>
        <div class="playlist-item-details">
          <span class="playlist-item-title" title="${video.originalName}">${video.originalName}</span>
          <span class="playlist-item-meta">${formatDuration(video.durationSeconds)} | ${formatSize(video.sizeBytes)}</span>
        </div>
      </div>
      <div class="playlist-item-right">
        <button class="btn-delete" title="Delete Video" data-id="${video.id}">
          <i class="fa-solid fa-trash"></i>
        </button>
      </div>
    `;
    
    // Bind click handler for delete button
    item.querySelector('.btn-delete').addEventListener('click', (e) => {
      e.stopPropagation();
      deleteVideo(video.id);
    });
    
    playlistList.appendChild(item);
  });
}

// Clear Terminal logs
btnClearLogs.addEventListener('click', () => {
  logTerminal.innerHTML = '';
  appendLog('[SYSTEM] Console cleared.', 'system-line');
});

// Socket.io Events
socket.on('stream_log', (logLine) => {
  let type = 'info-line';
  if (logLine.includes('Error') || logLine.includes('failed')) type = 'error-line';
  if (logLine.includes('exited') || logLine.includes('Stopping')) type = 'system-line';
  appendLog(logLine, type);
});

socket.on('stream_stats', (statsLine) => {
  // Parse stats for cleaner representation
  // Example: frame=  856 fps= 30 q=-0.0 size=   23400kB time=00:00:28.45 bitrate=3200.2kbits/s speed=1.0x
  const matchTime = statsLine.match(/time=(\d{2}:\d{2}:\d{2}\.\d{2})/);
  const matchBitrate = statsLine.match(/bitrate=(\d+\.\d+\w+)/);
  const matchSpeed = statsLine.match(/speed=(\d+\.\d+x)/);
  
  if (matchTime && matchBitrate) {
    const statsText = `[STREAM STATS] Progress Time: ${matchTime[1]} | Upload Bitrate: ${matchBitrate[1]} | Render Speed: ${matchSpeed ? matchSpeed[1] : '1.0x'}`;
    // Show in log, but replace last status if it is a status line to prevent cluttering
    const lastLine = logTerminal.lastElementChild;
    if (lastLine && lastLine.classList.contains('stats-line')) {
      lastLine.innerText = statsText;
    } else {
      appendLog(statsText, 'stats-line');
    }
  }
});

socket.on('videos_updated', (updatedVideos) => {
  videos = updatedVideos;
  renderPlaylist();
});
