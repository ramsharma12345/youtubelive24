import { spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';

const DOWNLOAD_DIR = path.resolve('downloads');
const VIDEOS_DIR = path.resolve('videos');

// Ensure directories exist
if (!fs.existsSync(DOWNLOAD_DIR)) fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
if (!fs.existsSync(VIDEOS_DIR)) fs.mkdirSync(VIDEOS_DIR, { recursive: true });

/**
 * Downloads a YouTube video using yt-dlp.
 * @param {string} url - YouTube video URL
 * @param {object} io - Socket.io instance for progress reporting
 * @param {string} taskId - Unique task ID for progress updates
 * @returns {Promise<string>} - Path to the downloaded file
 */
export function downloadYouTube(url, io, taskId) {
  return new Promise((resolve, reject) => {
    // We'll download the best quality that is <= 720p, or merge video and audio
    // We output to a temporary path in the downloads directory
    const tempFileName = `raw_${uuidv4()}.mp4`;
    const tempFilePath = path.join(DOWNLOAD_DIR, tempFileName);

    io.to(taskId).emit('status', { step: 'downloading', message: 'Starting YouTube download...' });

    // yt-dlp arguments via python module wrapper
    const args = [
      '-m', 'yt_dlp',
      '-f', 'bestvideo[height<=720]+bestaudio/best[height<=720]/best',
      '--merge-output-format', 'mp4',
      '-o', tempFilePath,
      url
    ];

    const child = spawn('python', args);
    let errorLog = '';

    child.stdout.on('data', (data) => {
      const output = data.toString();
      // Try to parse yt-dlp progress
      // Example: [download]  12.5% of ~24.11MiB at  2.11MiB/s ETA 00:08
      const progressMatch = output.match(/(\d+\.\d+)%/);
      if (progressMatch) {
        const percent = parseFloat(progressMatch[1]);
        io.to(taskId).emit('progress', { step: 'downloading', percent });
      }
      
      // Print download log to stdout
      console.log(`[yt-dlp] ${output.trim()}`);
    });

    child.stderr.on('data', (data) => {
      errorLog += data.toString();
      console.error(`[yt-dlp error] ${data.toString().trim()}`);
    });

    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(tempFilePath)) {
        io.to(taskId).emit('status', { step: 'download_complete', message: 'Download complete! Starting transcoding...' });
        resolve(tempFilePath);
      } else {
        io.to(taskId).emit('error', { step: 'downloading', message: `Download failed: ${errorLog}` });
        reject(new Error(`yt-dlp exited with code ${code}. Error: ${errorLog}`));
      }
    });
  });
}

/**
 * Standardizes a video file to 720p 30fps H.264 with AAC audio.
 * This guarantees low CPU usage during streaming and smooth transitions between videos.
 * @param {string} inputPath - Path to the input video file
 * @param {string} originalName - Original filename or title
 * @param {object} io - Socket.io instance for progress reporting
 * @param {string} taskId - Unique task ID for progress updates
 * @returns {Promise<object>} - Object with video metadata
 */
export function transcodeVideo(inputPath, originalName, io, taskId) {
  return new Promise((resolve, reject) => {
    const videoId = uuidv4();
    const outputFileName = `${videoId}.mp4`;
    const outputPath = path.join(VIDEOS_DIR, outputFileName);

    io.to(taskId).emit('status', { step: 'transcoding', message: 'Initializing transcoding to standard 720p format...' });

    // FFmpeg arguments to enforce:
    // - H264 video codec (-c:v libx264)
    // - 720p resolution with black bars if ratio differs (-vf scale/pad)
    // - 30 fps (-r 30) and GOP of 60 (-g 60) for 2-second keyframes (optimal for YouTube RTMP)
    // - Constant video bitrate 2500k (-b:v 2500k)
    // - AAC audio codec (-c:a aac)
    // - 44100Hz audio rate (-ar 44100)
    // - Stereo channels (-ac 2)
    // - Audio bitrate 128k (-b:a 128k)
    const args = [
      '-i', inputPath,
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-b:v', '2500k',
      '-maxrate', '2500k',
      '-bufsize', '5000k',
      '-pix_fmt', 'yuv420p',
      '-r', '30',
      '-g', '60',
      '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-ar', '44100',
      '-ac', '2',
      '-y', // Overwrite output
      outputPath
    ];

    const child = spawn('ffmpeg', args);
    let duration = 0;
    let errorLog = '';

    child.stderr.on('data', (data) => {
      const output = data.toString();
      errorLog += output;
      
      // Parse video duration for progress calculations
      // Duration: 00:01:23.45
      if (!duration) {
        const durationMatch = output.match(/Duration: (\d{2}):(\d{2}):(\d{2})\.(\d{2})/);
        if (durationMatch) {
          const hours = parseInt(durationMatch[1]);
          const minutes = parseInt(durationMatch[2]);
          const seconds = parseInt(durationMatch[3]);
          duration = hours * 3600 + minutes * 60 + seconds;
        }
      }

      // Parse current time to calculate percentage
      // time=00:00:15.50
      const timeMatch = output.match(/time=(\d{2}):(\d{2}):(\d{2})\.(\d{2})/);
      if (timeMatch && duration > 0) {
        const hours = parseInt(timeMatch[1]);
        const minutes = parseInt(timeMatch[2]);
        const seconds = parseInt(timeMatch[3]);
        const currentTime = hours * 3600 + minutes * 60 + seconds;
        const percent = Math.min(99, Math.round((currentTime / duration) * 100));
        io.to(taskId).emit('progress', { step: 'transcoding', percent });
      }
    });

    child.on('close', (code) => {
      // Delete temporary download file
      try {
        if (fs.existsSync(inputPath)) {
          fs.unlinkSync(inputPath);
        }
      } catch (err) {
        console.error('Failed to delete temp file:', err);
      }

      if (code === 0 && fs.existsSync(outputPath)) {
        // Get output video file size
        const stats = fs.statSync(outputPath);
        
        io.to(taskId).emit('status', { step: 'completed', message: 'Video successfully processed!' });
        io.to(taskId).emit('progress', { step: 'transcoding', percent: 100 });
        
        resolve({
          id: videoId,
          originalName,
          fileName: outputFileName,
          filePath: outputPath,
          sizeBytes: stats.size,
          durationSeconds: duration || 0
        });
      } else {
        io.to(taskId).emit('error', { step: 'transcoding', message: `Transcoding failed: ${errorLog}` });
        reject(new Error(`ffmpeg exited with code ${code}. Error: ${errorLog}`));
      }
    });
  });
}
