FROM node:22-bullseye

# Install ffmpeg, python3, and pip
RUN apt-get update && apt-get install -y \
    ffmpeg \
    python3 \
    python3-pip \
    && rm -rf /var/lib/apt/lists/*

# Install yt-dlp via pip
RUN pip3 install --break-system-packages yt-dlp

# Set working directory
WORKDIR /usr/src/app

# Copy package files and install dependencies
COPY package*.json ./
RUN npm ci --only=production

# Copy application source
COPY . .

# Create volume directories to persist databases and videos
RUN mkdir -p db videos downloads

# Expose server port
EXPOSE 3000

# Start server
CMD ["node", "server.js"]
