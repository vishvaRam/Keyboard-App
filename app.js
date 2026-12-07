/**
 * MIDI Video Visualizer
 * Core logic for parsing MIDI, rendering to Canvas, and recording Video.
 */

// UI Elements
const ui = {
    canvas: document.getElementById('visualizer'),
    uploadBtn: document.getElementById('midi-upload'),
    fileName: document.getElementById('file-name'),
    audioUploadBtn: document.getElementById('audio-upload'),
    audioFileName: document.getElementById('audio-file-name'),
    audioPlayer: document.getElementById('audio-player'),
    speedInput: document.getElementById('speed'),
    speedValue: document.getElementById('speed-value'),
    audioBpmInput: document.getElementById('audio-bpm'),
    colorLeft: document.getElementById('color-left'),
    colorRight: document.getElementById('color-right'),
    particlesToggle: document.getElementById('particles-toggle'),
    glowToggle: document.getElementById('glow-toggle'),
    playBtn: document.getElementById('play-btn'),
    stopBtn: document.getElementById('stop-btn'),
    recordBtn: document.getElementById('record-btn'),
    status: document.getElementById('status'),
    panel: document.querySelector('.controls-panel')
};

// Canvas Context
const ctx = ui.canvas.getContext('2d', { alpha: false }); // alpha false for solid black background

// State
let midiData = null;
let parsedNotes = [];
let isPlaying = false;
let isRecording = false;
let startTime = 0;
let pauseTime = 0;
let mediaRecorder = null;
let recordedChunks = [];
let animationFrameId = null;
let particles = [];
let currentMidiBpm = 120; // Default until loaded

// Rendering Constants
const FALL_TIME_MS = 2000; // Time note takes to fall
const CONSTANTS = {
    keyCount: 88, // Standard piano
    lowestMidiNote: 21, // A0
    bottomPadding: 150, // Space between hit line and bottom
    noteCornerRadius: 8,
};

// Build Piano Key Layout
const pianoKeys = [];
(function buildPianoKeys() {
    let currentWhiteKeyX = 0;
    const totalWhiteKeys = 52; 
    const whiteKeyWidth = 1920 / totalWhiteKeys; // Canvas width assumption fixed at 1920

    for (let midi = 21; midi <= 108; midi++) {
        const note = midi % 12;
        const isBlack = [1, 3, 6, 8, 10].includes(note);
        
        if (isBlack) {
            pianoKeys[midi] = {
                isBlack,
                x: currentWhiteKeyX - (whiteKeyWidth * 0.7) / 2,
                w: whiteKeyWidth * 0.7,
                h: CONSTANTS.bottomPadding * 0.65
            };
        } else {
            pianoKeys[midi] = {
                isBlack,
                x: currentWhiteKeyX,
                w: whiteKeyWidth,
                h: CONSTANTS.bottomPadding
            };
            currentWhiteKeyX += whiteKeyWidth;
        }
    }
})();


// Colors
let leftColor = ui.colorLeft.value;
let rightColor = ui.colorRight.value;

ui.colorLeft.addEventListener('input', (e) => leftColor = e.target.value);
ui.colorRight.addEventListener('input', (e) => rightColor = e.target.value);

ui.speedInput.addEventListener('input', (e) => {
    ui.speedValue.textContent = `${parseFloat(e.target.value).toFixed(1)}x`;
});

// Helper: Hex to RGB
function hexToRgb(hex) {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? {
        r: parseInt(result[1], 16),
        g: parseInt(result[2], 16),
        b: parseInt(result[3], 16)
    } : { r: 0, g: 0, b: 0 };
}

// Particle System
class Particle {
    constructor(x, y, color) {
        this.x = x;
        this.y = y;
        this.color = color;
        // Random velocity mostly upwards
        const angle = Math.random() * Math.PI - Math.PI; 
        const speed = Math.random() * 8 + 4;
        this.vx = Math.cos(angle) * speed;
        this.vy = Math.sin(angle) * speed;
        this.life = 1.0;
        this.decay = Math.random() * 0.05 + 0.02;
        this.size = Math.random() * 4 + 2;
    }

    update() {
        this.x += this.vx;
        this.y += this.vy;
        this.vy += 0.4; // gravity
        this.life -= this.decay;
        return this.life > 0;
    }

    draw(ctx) {
        ctx.save();
        ctx.globalAlpha = this.life;
        const rgb = hexToRgb(this.color);
        ctx.fillStyle = `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
        if (ui.glowToggle.checked) {
            ctx.shadowBlur = 10;
            ctx.shadowColor = this.color;
        }
        ctx.beginPath();
        ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }
}

// Input Handling
ui.uploadBtn.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    ui.fileName.textContent = file.name;
    ui.status.textContent = 'Parsing MIDI...';
    
    try {
        const arrayBuffer = await file.arrayBuffer();
        midiData = new window.Midi(arrayBuffer);
        
        // Detect native MIDI BPM to establish sync baseline
        currentMidiBpm = midiData.header.tempos.length > 0 ? midiData.header.tempos[0].bpm : 120;
        if (ui.audioBpmInput) {
            ui.audioBpmInput.value = currentMidiBpm.toFixed(1);
        }
        
        parsedNotes = [];
        midiData.tracks.forEach((track, trackIndex) => {
            track.notes.forEach(note => {
                parsedNotes.push({
                    midi: note.midi,
                    time: note.time,
                    duration: note.duration,
                    trackIndex: trackIndex,
                    colorCallback: () => trackIndex % 2 === 0 ? rightColor : leftColor,
                    hit: false,
                });
            });
        });
        
        parsedNotes.sort((a, b) => a.time - b.time);
        
        ui.playBtn.disabled = false;
        ui.recordBtn.disabled = false;
        ui.status.textContent = 'Ready to play!';
        
        // Draw initial state
        drawFrame(0);
        
    } catch (err) {
        console.error(err);
        ui.status.textContent = 'Error parsing MIDI file. Ensure it is a valid .mid file.';
    }
});

ui.audioUploadBtn.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    ui.audioFileName.textContent = file.name;
    const url = URL.createObjectURL(file);
    ui.audioPlayer.src = url;
});

ui.playBtn.addEventListener('click', () => {
    if (!midiData) return;
    if (isPlaying) return;
    
    isPlaying = true;
    ui.playBtn.disabled = true;
    ui.stopBtn.disabled = false;
    
    if (pauseTime === 0) {
        startTime = performance.now();
        particles = []; // reset particles
        parsedNotes.forEach(n => n.hit = false);
    } else {
        startTime = performance.now() - pauseTime;
    }
    
    if (ui.audioPlayer.src) {
        ui.audioPlayer.currentTime = pauseTime / 1000;
        ui.audioPlayer.playbackRate = parseFloat(ui.speedInput.value);
        ui.audioPlayer.play();
    }

    renderLoop();
});

ui.stopBtn.addEventListener('click', () => {
    isPlaying = false;
    ui.playBtn.disabled = false;
    ui.stopBtn.disabled = true;
    pauseTime = performance.now() - startTime;
    cancelAnimationFrame(animationFrameId);
    
    if (ui.audioPlayer.src) {
        ui.audioPlayer.pause();
    }

    if (isRecording) {
        stopRecording();
    }
});

// Recording Logic
ui.recordBtn.addEventListener('click', () => {
    if (isRecording) {
        stopRecording();
    } else {
        startRecording();
    }
});

function startRecording() {
    isRecording = true;
    recordedChunks = [];
    
    // Hide panel for cleaner video
    ui.panel.classList.add('hidden');
    
    const canvasStream = ui.canvas.captureStream(60); // 60fps
    const tracks = canvasStream.getTracks();
    
    if (ui.audioPlayer.src) {
        const audioStream = ui.audioPlayer.captureStream ? ui.audioPlayer.captureStream() : (ui.audioPlayer.mozCaptureStream ? ui.audioPlayer.mozCaptureStream() : null);
        if (audioStream) {
            const audioTracks = audioStream.getAudioTracks();
            if (audioTracks.length > 0) {
                tracks.push(audioTracks[0]);
            }
        }
    }
    
    const combinedStream = new MediaStream(tracks);
    
    let options = {};
    let ext = 'webm';
    let mime = 'video/webm';
    
    if (MediaRecorder.isTypeSupported('video/webm; codecs=vp9')) {
        options = { mimeType: 'video/webm; codecs=vp9' };
    } else if (MediaRecorder.isTypeSupported('video/webm')) {
        options = { mimeType: 'video/webm' };
    }
    
    try {
        mediaRecorder = new MediaRecorder(combinedStream, options);
    } catch (e) {
        ui.status.textContent = 'Formats not supported, using default.';
        mediaRecorder = new MediaRecorder(combinedStream);
    }
    
    mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
            recordedChunks.push(e.data);
        }
    };
    
    mediaRecorder.onstop = () => {
        const blob = new Blob(recordedChunks, { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `midi-visualizer-${Date.now()}.${ext}`;
        a.style.display = 'none';
        document.body.appendChild(a);
        try {
            a.click();
        } catch (e) {
            console.warn("Auto-download blocked by browser.", e);
        }
        setTimeout(() => {
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }, 5000); // 5 seconds to ensure browser successfully initiates the large download
        
        ui.panel.classList.remove('hidden');
        ui.status.innerHTML = 'Recording saved!';
    };
    
    ui.recordBtn.textContent = 'Stop Recording';
    ui.recordBtn.classList.replace('record-btn', 'primary-btn');
    ui.status.innerHTML = '<span class="recording-indicator"></span>Recording...';
    
    // Request entire file in a single un-chunked buffer to prevent chunk-boundary popping audio
    mediaRecorder.start();
    
    // Auto-start playback
    isPlaying = false;
    pauseTime = 0;
    ui.playBtn.click();
}

function stopRecording() {
    isRecording = false;
    mediaRecorder.stop();
    ui.recordBtn.textContent = 'Record Video';
    ui.recordBtn.classList.replace('primary-btn', 'record-btn');
    ui.playBtn.disabled = false;
    ui.stopBtn.disabled = true;
    isPlaying = false;
    cancelAnimationFrame(animationFrameId);
}

// Rendering Logic
function renderLoop() {
    if (!isPlaying) return;
    
    let playbackTimeStr;
    const speed = parseFloat(ui.speedInput.value);
    
    // Calculate required timeline stretching using target audio BPM vs exact MIDI BPM
    const targetBpm = ui.audioBpmInput ? parseFloat(ui.audioBpmInput.value) : currentMidiBpm;
    const stretch = targetBpm / (currentMidiBpm || 120);

    if (ui.audioPlayer.src) {
        // Automatically sync visual progression timing based on the manual BPM override
        playbackTimeStr = ui.audioPlayer.currentTime * stretch;
    } else {
        const currentTimeMs = performance.now() - startTime;
        playbackTimeStr = (currentTimeMs / 1000) * speed * stretch;
    }
    
    drawFrame(playbackTimeStr);
    
    // Check if song is over
    const lastNote = parsedNotes[parsedNotes.length - 1];
    let isDone = false;
    
    if (ui.audioPlayer.src) {
        // Mathematical deadlock fix: `currentTime` physically caps at `.duration` causing loops.
        // Instead, we directly listen to the native element's finished execution state!
        isDone = ui.audioPlayer.ended;
    } else {
        const maxTime = lastNote ? lastNote.time + lastNote.duration + 2 : 0;
        isDone = playbackTimeStr > maxTime;
    }

    if (isDone) {
        if (isRecording) {
            stopRecording();
        } else {
            ui.stopBtn.click();
            pauseTime = 0; // reset
            ui.status.textContent = 'Playback finished.';
        }
        return;
    }
    
    animationFrameId = requestAnimationFrame(renderLoop);
}

function drawFrame(currentTime) {
    const width = ui.canvas.width;
    const height = ui.canvas.height;
    
    // Clear background
    ctx.fillStyle = '#050505';
    ctx.fillRect(0, 0, width, height);
    
    const hitLineY = height - CONSTANTS.bottomPadding;
    const fallSpeed = hitLineY / (FALL_TIME_MS / 1000); 

    // Draw Hit Line
    ctx.save();
    if(ui.glowToggle.checked) {
        ctx.shadowBlur = 20;
        ctx.shadowColor = 'rgba(255, 255, 255, 0.5)';
    }
    ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
    ctx.fillRect(0, hitLineY, width, 4);
    ctx.restore();
    
    // Determine active notes for piano roll highlight
    const activeNotes = {};
    for (let i = 0; i < parsedNotes.length; i++) {
        const note = parsedNotes[i];
        if (note.time <= currentTime && note.time + note.duration >= currentTime) {
            activeNotes[note.midi] = note.colorCallback();
        }
    }

    // Draw Piano Roll
    ctx.save();
    // 1. White Keys
    for (let midi = 21; midi <= 108; midi++) {
        const key = pianoKeys[midi];
        if (!key || key.isBlack) continue;
        const color = activeNotes[midi] || '#ffffff'; // White default or glow
        ctx.fillStyle = color;
        // slightly smaller width for gaps between keys
        ctx.fillRect(key.x + 1, hitLineY, key.w - 2, key.h);
    }
    // 2. Black Keys
    for (let midi = 21; midi <= 108; midi++) {
        const key = pianoKeys[midi];
        if (!key || !key.isBlack) continue;
        const color = activeNotes[midi] || '#222222'; // Dark gray default for black key
        ctx.fillStyle = color;
        ctx.fillRect(key.x, hitLineY, key.w, key.h);
    }
    ctx.restore();

    ctx.save();
    
    // Clip drawing region so notes disappear cleanly into the hitline and do not glow over piano keys
    ctx.beginPath();
    ctx.rect(0, 0, width, hitLineY);
    ctx.clip();

    for (let i = 0; i < parsedNotes.length; i++) {
        const note = parsedNotes[i];
        
        // Culling
        const noteBottomY = hitLineY - ((note.time - currentTime) * fallSpeed);
        const h = Math.max(note.duration * fallSpeed, 10);
        
        const noteTopY = noteBottomY - h;

        if (noteTopY > hitLineY + 200) continue; 
        if (noteBottomY < 0) break; 

        const color = note.colorCallback();
        const pianoKey = pianoKeys[note.midi];
        if (!pianoKey) continue;
        
        const x = pianoKey.x + 2;
        const w = Math.max(pianoKey.w - 4, 1);
        
        // Check for hits
        if (note.time <= currentTime && !note.hit) {
            note.hit = true;
            if (ui.particlesToggle.checked && note.time + note.duration > currentTime) {
                spawnParticles(x + w/2, hitLineY, color);
            }
        }
        
        ctx.fillStyle = color;
        
        if (ui.glowToggle.checked) {
            ctx.shadowBlur = 25;
            ctx.shadowColor = color;
        } else {
            ctx.shadowBlur = 0;
        }
        
        drawRoundedRect(ctx, x, noteTopY, w, h, CONSTANTS.noteCornerRadius);
        ctx.fill();
        
        // Add an inner bright core for more "pop"
        ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
        ctx.shadowBlur = 0; 
        drawRoundedRect(ctx, x + w * 0.2, noteTopY + 2, w * 0.6, Math.max(h - 4, 1), CONSTANTS.noteCornerRadius * 0.5);
        ctx.fill();

        if (note.hit && note.time + note.duration > currentTime && ui.particlesToggle.checked) {
             if (Math.random() < 0.1) {
                 spawnParticles(x + w/2, hitLineY, color, 1);
             }
        }
    }
    ctx.restore();
    
    // Update and Draw Particles
    if (ui.particlesToggle.checked) {
        particles = particles.filter(p => p.update());
        particles.forEach(p => p.draw(ctx));
    }
}

function spawnParticles(x, y, color, countOverride = null) {
    const count = countOverride || (Math.random() * 5 + 5);
    for (let i = 0; i < count; i++) {
        const offsetX = x + (Math.random() * 10 - 5);
        particles.push(new Particle(offsetX, y, color));
    }
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
    radius = Math.min(radius, width/2, height/2);
    if (radius < 0) radius = 0;
    
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
}
