import { spawn } from 'child_process';
import path from 'path';
import fs from 'fs';

const PLAYLIST_FILE = path.resolve('playlist.txt');

class StreamManager {
  constructor() {
    this.process = null;
    this.status = 'stopped'; // 'stopped', 'streaming', 'error'
    this.errorMessage = null;
    this.startTime = null;
    this.io = null;
    this.logs = [];
    this.maxLogs = 200;
    this.config = null;
    this.playlist = [];
    this.shouldRestart = false;
    this.reconnectTimeout = null;
    this.reconnectAttempts = 0;
  }

  log(message) {
    const timestamp = new Date().toISOString();
    const logLine = `[${timestamp}] ${message}`;
    this.logs.push(logLine);
    if (this.logs.length > this.maxLogs) {
      this.logs.shift();
    }
    console.log(logLine);
    if (this.io) {
      this.io.emit('stream_log', logLine);
    }
  }

  getLogs() {
    return this.logs;
  }

  getStatus() {
    return {
      status: this.status,
      errorMessage: this.errorMessage,
      uptimeSeconds: this.startTime ? Math.floor((Date.now() - this.startTime) / 1000) : 0,
      reconnectAttempts: this.reconnectAttempts
    };
  }

  /**
   * Writes the playlist.txt file for FFmpeg.
   * @param {Array} playlist - Array of video objects
   */
  writePlaylistFile(playlist) {
    if (!playlist || playlist.length === 0) {
      throw new Error('Playlist is empty.');
    }

    // Format absolute path for ffmpeg: use forward slashes and escape single quotes
    const content = playlist.map(video => {
      const normalizedPath = video.filePath.replace(/\\/g, '/');
      return `file '${normalizedPath}'`;
    }).join('\n');

    fs.writeFileSync(PLAYLIST_FILE, content, 'utf8');
    this.log(`Playlist file written with ${playlist.length} videos.`);
  }

  /**
   * Starts the live stream.
   * @param {object} config - Configuration object with rtmpUrl and streamKey
   * @param {Array} playlist - Playlist array
   * @param {object} io - Socket.io instance
   */
  startStream(config, playlist, io) {
    if (this.status === 'streaming') {
      this.log('Stream is already running.');
      return;
    }

    this.config = config;
    this.playlist = playlist;
    this.io = io;
    this.shouldRestart = true;
    this.reconnectAttempts = 0;
    this.errorMessage = null;

    this.runFFmpeg();
  }

  runFFmpeg() {
    if (!this.config.rtmpUrl || !this.config.streamKey) {
      this.status = 'error';
      this.errorMessage = 'RTMP URL and Stream Key are required.';
      this.log(`Error: ${this.errorMessage}`);
      return;
    }

    try {
      this.writePlaylistFile(this.playlist);
    } catch (err) {
      this.status = 'error';
      this.errorMessage = `Failed to create playlist file: ${err.message}`;
      this.log(`Error: ${this.errorMessage}`);
      return;
    }

    const streamUrl = `${this.config.rtmpUrl}/${this.config.streamKey}`;
    this.log(`Starting stream connection to RTMP server...`);

    // FFmpeg Concat Loop command:
    // -re: native frame rate
    // -f concat: use concat demuxer
    // -safe 0: allow absolute/relative paths
    // -stream_loop -1: loop the input list infinitely
    // -i playlist.txt: input playlist
    // -c:v copy -c:a copy: direct stream copy (0% CPU transcoding)
    // -f flv: target FLV format for RTMP stream
    const args = [
      '-re',
      '-f', 'concat',
      '-safe', '0',
      '-stream_loop', '-1',
      '-i', PLAYLIST_FILE,
      '-c:v', 'copy',
      '-c:a', 'copy',
      '-f', 'flv',
      streamUrl
    ];

    this.status = 'streaming';
    this.startTime = Date.now();
    this.process = spawn('ffmpeg', args);

    this.process.stdout.on('data', (data) => {
      this.log(`[FFmpeg] ${data.toString().trim()}`);
    });

    this.process.stderr.on('data', (data) => {
      // FFmpeg outputs logs to stderr. We filter some verbose lines to keep it clean.
      const line = data.toString().trim();
      if (line.includes('frame=') || line.includes('fps=') || line.includes('speed=')) {
        // Emit progress stats to sockets (e.g. current bitrate, frames, speed)
        if (this.io) {
          this.io.emit('stream_stats', line);
        }
      } else {
        this.log(`[FFmpeg Info] ${line}`);
      }
    });

    this.process.on('close', (code) => {
      this.process = null;
      this.startTime = null;
      this.log(`FFmpeg process exited with code ${code}`);

      if (this.shouldRestart) {
        this.status = 'error';
        this.reconnectAttempts++;
        const delay = Math.min(30000, 2000 * Math.pow(1.5, this.reconnectAttempts));
        this.log(`Attempting reconnection in ${Math.round(delay / 1000)} seconds (Attempt ${this.reconnectAttempts})...`);
        
        this.reconnectTimeout = setTimeout(() => {
          if (this.shouldRestart) {
            this.runFFmpeg();
          }
        }, delay);
      } else {
        this.status = 'stopped';
        this.log('Stream stopped by user request.');
      }
    });

    this.process.on('error', (err) => {
      this.log(`FFmpeg spawn error: ${err.message}`);
    });
  }

  /**
   * Stops the live stream.
   */
  stopStream() {
    this.shouldRestart = false;
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    if (this.process) {
      this.log('Stopping FFmpeg process...');
      this.process.kill('SIGTERM');
      // In Windows, if SIGTERM doesn't work, we can kill it
      setTimeout(() => {
        if (this.process) {
          this.process.kill('SIGKILL');
        }
      }, 3000);
    } else {
      this.status = 'stopped';
      this.log('Stream was already stopped.');
    }
  }
}

export const streamManager = new StreamManager();
