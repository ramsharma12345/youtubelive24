# Live24 📺 — 24/7 YouTube Live Playout Dashboard

Live24 is a lightweight, self-hosted web dashboard that automates **24/7 live streaming** to YouTube (or Twitch/Facebook) with **near-zero CPU overhead**. 

By pre-processing your media queue, the server runs the live stream using FFmpeg's stream copy command (`-c:v copy`), allowing you to host continuous streams on the cheapest cloud server tiers (like Oracle Cloud Free Tier or a $4/month VPS).

---

## 🌟 Key Features

* **Sleek Web Interface**: Responsive, glassmorphic dark-theme dashboard to manage your stream, configuration, and playlist queue.
* **YouTube URL Downloader**: Enter any YouTube link to fetch, download, and transcode the video directly onto the server.
* **Pre-Transcoding Standardisation**: Converts all uploaded/downloaded videos to a uniform format (720p, 30fps, H.264 video, AAC audio). This ensures glitch-free video transitions and prevents YouTube stream disconnects.
* **~0% CPU Playout**: Streams by copying pre-processed bytes rather than re-encoding real-time video frames.
* **Uptime Auto-Recovery**: Detects network drops or stream crashes and attempts exponential-backoff automatic reconnections.
* **Live Console logs**: Real-time console piping to monitor FFmpeg output directly from your web browser.
* **Docker Ready**: Pre-configured with a `Dockerfile` and `docker-compose` configuration for single-click cloud deployment.

---

## 🛠️ Prerequisites (For Local Setup)

To run the application locally, ensure you have the following installed on your machine:
1. **Node.js** (v18 or higher)
2. **FFmpeg** (added to your system PATH)
3. **Python 3** (with `pip` available to run the `yt-dlp` python module wrapper)

---

## 🚀 Quick Start (Local Development)

### 1. Clone & Install
```bash
git clone <your-repository-url>
cd live24
npm install
```

### 2. Install yt-dlp
Ensure the YouTube downloader python utility is installed:
```bash
python -m pip install yt-dlp
```

### 3. Start the Server
```bash
node server.js
```
The server will start at: **`http://localhost:3000`**

### 4. Configure & Stream
1. Open your browser and go to `http://localhost:3000`.
2. Enter your **RTMP Stream URL** (default is YouTube: `rtmp://a.rtmp.youtube.com/live2`) and your **YouTube Stream Key** in the Settings panel and click **Save Settings**.
3. Paste a YouTube video URL into the downloader input and click **Add**. The server will download and transcode it in the background.
4. Click **Start Stream** to begin your 24/7 broadcast.

---

## 🐳 Cloud Deployment (Running 24/7 with Laptop Off)

The application is fully containerized. You can run it continuously on a Virtual Private Server (VPS) so that the stream continues running even when your home computer is powered off.

### Setup using Docker Compose:
1. Push your repository to your private GitHub account.
2. Log in to your cloud server (e.g. AWS, DigitalOcean, Hetzner, or Oracle Cloud Free Tier).
3. Install Docker and Docker Compose on the server.
4. Clone your repository:
   ```bash
   git clone <your-repo-url>
   cd live24
   ```
5. Spin up the container in detached mode:
   ```bash
   docker compose up -d
   ```
6. Open your web browser and go to `http://<your-vps-ip>:3000` to access the dashboard.

---

## 📁 Repository Structure

```text
├── public/                 # Web interface frontend files
│   ├── index.html          # Dashboard HTML template
│   ├── style.css           # Custom glassmorphic styling
│   └── app.js              # Frontend client websocket code
├── server.js               # Main API and Socket.io server
├── streamManager.js        # FFmpeg stream control process
├── videoProcessor.js       # yt-dlp downloader and transcoder
├── Dockerfile              # Docker image configuration
├── docker-compose.yml      # Docker compose configuration
├── .gitignore              # Files ignored by git (db, media, node_modules)
└── README.md               # Repository documentation
```

---

## 📝 License
This project is open-source and available under the [MIT License](LICENSE).
# youtubelive24
