/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Heart, Zap, Play, RotateCcw, Pause, Trophy } from 'lucide-react';

// --- Constants ---
const CORE_RADIUS = 40;
const HEALTH_RING_MAX_RADIUS = 55;
const SATELLITE_ORBIT_RADIUS = 120;
const SATELLITE_SIZE = 12;
const SHIELD_ANGLE_WIDTH = Math.PI / 3.5; // Slightly wider for better gameplay
const INITIAL_HEALTH = 100;
const INITIAL_FUEL = 100;
const FUEL_REGEN_RATE = 0.15;
const FUEL_CONSUMPTION_RATE = 0.6;
const METEOR_SPAWN_INITIAL_RATE = 0.015;
const METEOR_SPEED_START = 0.8; // Slower start as requested
const METEOR_SPEED_MAX = 4.5;
const DIFFICULTY_SCALING_INTERVAL = 15000; // Scale every 15s for better pacing

// --- Types ---
interface Point { x: number; y: number; }

type MeteorType = 'NORMAL' | 'LARGE';

interface Meteor {
  id: number;
  pos: Point;
  velocity: Point;
  size: number;
  color: string;
  type: MeteorType;
}

interface Particle {
  id: number;
  pos: Point;
  velocity: Point;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

// --- Audio System ---
class GameAudio {
  private ctx: AudioContext | null = null;
  private init() {
    if (!this.ctx) {
      try {
        this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      } catch (e) { console.error("AudioContext not supported"); }
    }
  }
  playCoreHit() {
    this.init(); if (!this.ctx) return;
    const osc = this.ctx.createOscillator(); const gain = this.ctx.createGain();
    osc.type = 'square'; osc.frequency.setValueAtTime(100, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(30, this.ctx.currentTime + 0.2);
    gain.gain.setValueAtTime(0.15, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + 0.2);
    osc.connect(gain); gain.connect(this.ctx.destination);
    osc.start(); osc.stop(this.ctx.currentTime + 0.2);
  }
  playShieldHit() {
    this.init(); if (!this.ctx) return;
    const osc = this.ctx.createOscillator(); const gain = this.ctx.createGain();
    osc.type = 'sine'; osc.frequency.setValueAtTime(1200, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(600, this.ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.08, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + 0.08);
    osc.connect(gain); gain.connect(this.ctx.destination);
    osc.start(); osc.stop(this.ctx.currentTime + 0.08);
  }
  playLargeShieldHit() {
    this.init(); if (!this.ctx) return;
    // Energetic blast sound
    const osc1 = this.ctx.createOscillator(); const gain1 = this.ctx.createGain();
    osc1.type = 'sawtooth'; osc1.frequency.setValueAtTime(200, this.ctx.currentTime);
    osc1.frequency.exponentialRampToValueAtTime(40, this.ctx.currentTime + 0.4);
    gain1.gain.setValueAtTime(0.1, this.ctx.currentTime);
    gain1.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + 0.4);
    osc1.connect(gain1); gain1.connect(this.ctx.destination);
    osc1.start(); osc1.stop(this.ctx.currentTime + 0.4);

    // High shimmer for health gain
    const osc2 = this.ctx.createOscillator(); const gain2 = this.ctx.createGain();
    osc2.type = 'sine'; osc2.frequency.setValueAtTime(1500, this.ctx.currentTime);
    osc2.frequency.linearRampToValueAtTime(2000, this.ctx.currentTime + 0.2);
    gain2.gain.setValueAtTime(0.05, this.ctx.currentTime);
    gain2.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + 0.2);
    osc2.connect(gain2); gain2.connect(this.ctx.destination);
    osc2.start(); osc2.stop(this.ctx.currentTime + 0.2);
  }
  playGameOver() {
    this.init(); if (!this.ctx) return;
    const osc = this.ctx.createOscillator(); const gain = this.ctx.createGain();
    osc.type = 'sawtooth'; osc.frequency.setValueAtTime(200, this.ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(50, this.ctx.currentTime + 1);
    gain.gain.setValueAtTime(0.1, this.ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 1);
    osc.connect(gain); gain.connect(this.ctx.destination);
    osc.start(); osc.stop(this.ctx.currentTime + 1);
  }
}

const audio = new GameAudio();

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [gameState, setGameState] = useState<'START' | 'PLAYING' | 'PAUSED' | 'GAMEOVER'>('START');
  
  const [uiScore, setUiScore] = useState(0);
  const [uiHealth, setUiHealth] = useState(INITIAL_HEALTH);
  const [uiFuel, setUiFuel] = useState(INITIAL_FUEL);
  const [highScore, setHighScore] = useState(0);
  const [isFuelDisabled, setIsFuelDisabled] = useState(false);

  const engine = useRef({
    angle: 0,
    score: 0,
    health: INITIAL_HEALTH,
    fuel: INITIAL_FUEL,
    meteors: [] as Meteor[],
    particles: [] as Particle[],
    spawnRate: METEOR_SPAWN_INITIAL_RATE,
    meteorSpeed: METEOR_SPEED_START,
    lastDifficultyUpdate: 0,
    screenShake: 0,
    fuelDisabledUntil: 0,
    isShieldActive: false,
    keys: {} as Record<string, boolean>,
    mousePos: { x: 0, y: 0 },
    isMouseDown: false,
    requestId: 0,
  });

  const createExplosion = (pos: Point, color: string, count = 12) => {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1 + Math.random() * 4;
      engine.current.particles.push({
        id: Math.random(),
        pos: { ...pos },
        velocity: { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
        life: 20 + Math.random() * 25,
        maxLife: 45,
        color,
        size: 2 + Math.random() * 4,
      });
    }
  };

  const update = (time: number) => {
    if (gameState !== 'PLAYING') return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    const centerX = width / 2;
    const centerY = height / 2;

    // 1. Difficulty Scaling (Speed and Spawn Rate)
    if (time - engine.current.lastDifficultyUpdate > DIFFICULTY_SCALING_INTERVAL) {
      engine.current.spawnRate = Math.min(0.08, engine.current.spawnRate + 0.004);
      engine.current.meteorSpeed = Math.min(METEOR_SPEED_MAX, engine.current.meteorSpeed + 0.15);
      engine.current.lastDifficultyUpdate = time;
    }

    // 2. Input & Rotation
    if (engine.current.keys['ArrowLeft']) engine.current.angle -= 0.09;
    if (engine.current.keys['ArrowRight']) engine.current.angle += 0.09;
    
    if (engine.current.mousePos.x !== 0) {
      const dx = engine.current.mousePos.x - centerX;
      const dy = engine.current.mousePos.y - centerY;
      const targetAngle = Math.atan2(dy, dx);
      let diff = targetAngle - engine.current.angle;
      while (diff < -Math.PI) diff += Math.PI * 2;
      while (diff > Math.PI) diff -= Math.PI * 2;
      engine.current.angle += diff * 0.25;
    }

    // 3. Fuel & Shield
    const fuelDisabled = time < engine.current.fuelDisabledUntil;
    const wantsShield = engine.current.isMouseDown || engine.current.keys['Space'];
    
    if (wantsShield && engine.current.fuel > 0 && !fuelDisabled) {
      engine.current.fuel -= FUEL_CONSUMPTION_RATE;
      if (engine.current.fuel <= 0) {
        engine.current.fuel = 0;
        engine.current.fuelDisabledUntil = time + 3000;
      }
      engine.current.isShieldActive = true;
    } else {
      engine.current.fuel = Math.min(INITIAL_FUEL, engine.current.fuel + FUEL_REGEN_RATE);
      engine.current.isShieldActive = false;
    }

    // 4. Meteors Spawning
    if (Math.random() < engine.current.spawnRate) {
      const side = Math.floor(Math.random() * 4);
      let x, y;
      if (side === 0) { x = Math.random() * width; y = -50; }
      else if (side === 1) { x = width + 50; y = Math.random() * height; }
      else if (side === 2) { x = Math.random() * width; y = height + 50; }
      else { x = -50; y = Math.random() * height; }

      const angleToCenter = Math.atan2(centerY - y, centerX - x);
      const speed = engine.current.meteorSpeed * (0.9 + Math.random() * 0.2);
      
      const isLarge = Math.random() < 0.15; // 15% chance for Large Meteor
      
      engine.current.meteors.push({
        id: Math.random(),
        pos: { x, y },
        velocity: { x: Math.cos(angleToCenter) * speed, y: Math.sin(angleToCenter) * speed },
        size: isLarge ? 35 + Math.random() * 10 : 10 + Math.random() * 10,
        color: isLarge ? '#ff0055' : `hsl(${15 + Math.random() * 25}, 100%, 60%)`,
        type: isLarge ? 'LARGE' : 'NORMAL',
      });
    }

    engine.current.meteors = engine.current.meteors.filter(m => {
      m.pos.x += m.velocity.x;
      m.pos.y += m.velocity.y;
      const distToCenter = Math.sqrt((m.pos.x - centerX) ** 2 + (m.pos.y - centerY) ** 2);

      // Shield Collision Logic
      if (engine.current.isShieldActive) {
        const angleToMeteor = Math.atan2(m.pos.y - centerY, m.pos.x - centerX);
        let angleDiff = angleToMeteor - engine.current.angle;
        while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
        while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;

        // Specific range for shield hit: Arc + Radial Thickness
        const inArc = Math.abs(angleDiff) < SHIELD_ANGLE_WIDTH / 2;
        const inRadialRange = distToCenter < SATELLITE_ORBIT_RADIUS + 20 && distToCenter > SATELLITE_ORBIT_RADIUS - 20;

        if (inArc && inRadialRange) {
          createExplosion(m.pos, m.color, m.type === 'LARGE' ? 25 : 12);
          engine.current.score += m.type === 'LARGE' ? 50 : 10;
          if (m.type === 'LARGE') {
            audio.playLargeShieldHit();
            // Health recovery for large meteors
            engine.current.health = Math.min(INITIAL_HEALTH, engine.current.health + 5);
          } else {
            audio.playShieldHit();
          }
          return false;
        }
      }

      // Core Collision
      if (distToCenter < CORE_RADIUS + m.size / 2) {
        const damage = m.type === 'LARGE' ? 25 : 10;
        engine.current.health -= damage;
        if (engine.current.health <= 0) {
          engine.current.health = 0;
          setGameState('GAMEOVER');
          audio.playGameOver();
        }
        engine.current.screenShake = m.type === 'LARGE' ? 25 : 15;
        createExplosion(m.pos, '#ffffff', m.type === 'LARGE' ? 30 : 15);
        audio.playCoreHit();
        return false;
      }
      return m.pos.x > -150 && m.pos.x < width + 150 && m.pos.y > -150 && m.pos.y < height + 150;
    });

    // 5. Particles
    engine.current.particles = engine.current.particles.filter(p => {
      p.pos.x += p.velocity.x;
      p.pos.y += p.velocity.y;
      p.life--;
      return p.life > 0;
    });

    // 6. Sync UI
    setUiScore(engine.current.score);
    setUiHealth(engine.current.health);
    setUiFuel(engine.current.fuel);
    setIsFuelDisabled(fuelDisabled);

    // 7. Draw
    draw(ctx, width, height);
    engine.current.requestId = requestAnimationFrame(update);
  };

  const draw = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
    const centerX = width / 2;
    const centerY = height / 2;

    if (engine.current.screenShake > 0) {
      const sx = (Math.random() - 0.5) * engine.current.screenShake;
      const sy = (Math.random() - 0.5) * engine.current.screenShake;
      ctx.setTransform(1, 0, 0, 1, sx, sy);
      engine.current.screenShake *= 0.85;
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }

    ctx.fillStyle = '#05050a';
    ctx.fillRect(0, 0, width, height);

    // Grid
    ctx.strokeStyle = 'rgba(112, 0, 255, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x < width; x += 60) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke(); }
    for (let y = 0; y < height; y += 60) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke(); }

    // Health Ring (Decreasing circle around the planet)
    const healthRatio = engine.current.health / INITIAL_HEALTH;
    const ringRadius = CORE_RADIUS + (HEALTH_RING_MAX_RADIUS - CORE_RADIUS) * healthRatio;
    
    ctx.shadowBlur = 15;
    ctx.shadowColor = healthRatio > 0.3 ? '#00ffaa' : '#ff3300';
    ctx.strokeStyle = healthRatio > 0.3 ? 'rgba(0, 255, 170, 0.4)' : 'rgba(255, 51, 0, 0.6)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(centerX, centerY, ringRadius, 0, Math.PI * 2);
    ctx.stroke();

    // Core
    const coreGradient = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, CORE_RADIUS);
    coreGradient.addColorStop(0, '#7000ff'); coreGradient.addColorStop(1, '#1a0040');
    ctx.shadowBlur = 25; ctx.shadowColor = '#7000ff';
    ctx.fillStyle = coreGradient;
    ctx.beginPath(); ctx.arc(centerX, centerY, CORE_RADIUS, 0, Math.PI * 2); ctx.fill();

    // Orbit
    ctx.shadowBlur = 0; ctx.strokeStyle = 'rgba(0, 242, 255, 0.08)';
    ctx.beginPath(); ctx.arc(centerX, centerY, SATELLITE_ORBIT_RADIUS, 0, Math.PI * 2); ctx.stroke();

    // Satellite
    const satX = centerX + Math.cos(engine.current.angle) * SATELLITE_ORBIT_RADIUS;
    const satY = centerY + Math.sin(engine.current.angle) * SATELLITE_ORBIT_RADIUS;
    ctx.shadowBlur = 15; ctx.shadowColor = '#00f2ff'; ctx.fillStyle = '#00f2ff';
    ctx.beginPath(); ctx.arc(satX, satY, SATELLITE_SIZE, 0, Math.PI * 2); ctx.fill();

    // Shield Arc
    if (engine.current.isShieldActive) {
      ctx.shadowBlur = 25; ctx.shadowColor = '#ff00ff'; ctx.strokeStyle = '#ff00ff'; ctx.lineWidth = 8; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(centerX, centerY, SATELLITE_ORBIT_RADIUS, engine.current.angle - SHIELD_ANGLE_WIDTH / 2, engine.current.angle + SHIELD_ANGLE_WIDTH / 2); ctx.stroke();
      
      // Hit Zone Indicator (Subtle)
      ctx.shadowBlur = 0; ctx.strokeStyle = 'rgba(255, 0, 255, 0.1)'; ctx.lineWidth = 40;
      ctx.beginPath(); ctx.arc(centerX, centerY, SATELLITE_ORBIT_RADIUS, engine.current.angle - SHIELD_ANGLE_WIDTH / 2, engine.current.angle + SHIELD_ANGLE_WIDTH / 2); ctx.stroke();
    } else {
      ctx.shadowBlur = 0; ctx.strokeStyle = 'rgba(255, 0, 255, 0.12)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(centerX, centerY, SATELLITE_ORBIT_RADIUS, engine.current.angle - SHIELD_ANGLE_WIDTH / 2, engine.current.angle + SHIELD_ANGLE_WIDTH / 2); ctx.stroke();
    }

    // Meteors
    engine.current.meteors.forEach(m => {
      ctx.shadowBlur = m.type === 'LARGE' ? 20 : 10;
      ctx.shadowColor = m.color;
      ctx.fillStyle = m.color;
      ctx.beginPath(); ctx.arc(m.pos.x, m.pos.y, m.size / 2, 0, Math.PI * 2); ctx.fill();
      
      if (m.type === 'LARGE') {
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.stroke();
      }
    });

    // Particles
    engine.current.particles.forEach(p => {
      ctx.shadowBlur = 5; ctx.shadowColor = p.color; ctx.fillStyle = p.color;
      ctx.globalAlpha = p.life / p.maxLife;
      ctx.beginPath(); ctx.arc(p.pos.x, p.pos.y, p.size, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    });
  };

  const startGame = () => {
    engine.current.score = 0;
    engine.current.health = INITIAL_HEALTH;
    engine.current.fuel = INITIAL_FUEL;
    engine.current.meteors = [];
    engine.current.particles = [];
    engine.current.spawnRate = METEOR_SPAWN_INITIAL_RATE;
    engine.current.meteorSpeed = METEOR_SPEED_START;
    engine.current.lastDifficultyUpdate = performance.now();
    setGameState('PLAYING');
  };

  useEffect(() => {
    if (gameState === 'PLAYING') {
      engine.current.requestId = requestAnimationFrame(update);
    } else {
      cancelAnimationFrame(engine.current.requestId);
    }
    return () => cancelAnimationFrame(engine.current.requestId);
  }, [gameState]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => { engine.current.keys[e.code] = true; };
    const handleKeyUp = (e: KeyboardEvent) => { engine.current.keys[e.code] = false; };
    const handleMouseMove = (e: MouseEvent) => { engine.current.mousePos = { x: e.clientX, y: e.clientY }; };
    const handlePointerDown = (e: PointerEvent) => {
      // Only activate shield if we're not clicking a UI button
      if ((e.target as HTMLElement).closest('button')) return;
      engine.current.isMouseDown = true;
    };
    const handlePointerUp = () => { engine.current.isMouseDown = false; };
    const handleTouchMove = (e: TouchEvent) => { if (e.touches[0]) engine.current.mousePos = { x: e.touches[0].clientX, y: e.touches[0].clientY }; };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      window.removeEventListener('touchmove', handleTouchMove);
    };
  }, []);

  useEffect(() => {
    const handleResize = () => {
      if (canvasRef.current) {
        canvasRef.current.width = window.innerWidth;
        canvasRef.current.height = window.innerHeight;
        if (gameState === 'START' || gameState === 'GAMEOVER') {
          const ctx = canvasRef.current.getContext('2d');
          if (ctx) draw(ctx, canvasRef.current.width, canvasRef.current.height);
        }
      }
    };
    window.addEventListener('resize', handleResize);
    handleResize();
    return () => window.removeEventListener('resize', handleResize);
  }, [gameState]);

  useEffect(() => { if (uiScore > highScore) setHighScore(uiScore); }, [uiScore, highScore]);

  return (
    <div className="relative w-full h-screen bg-[#05050a] overflow-hidden font-sans text-white select-none touch-none">
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />

      {/* HUD */}
      {gameState !== 'START' && (
        <div className="absolute top-0 left-0 w-full p-6 flex justify-between items-start pointer-events-none">
          <div className="flex flex-col gap-4">
            <div className="bg-black/40 backdrop-blur-md border border-cyan-500/30 rounded-xl p-4 min-w-[120px]">
              <div className="text-xs uppercase tracking-widest text-cyan-400/70 font-bold mb-1">Score</div>
              <div className="text-3xl font-black text-cyan-400 tabular-nums">{uiScore}</div>
            </div>
            <div className="bg-black/40 backdrop-blur-md border border-red-500/30 rounded-xl p-4 min-w-[160px]">
              <div className="flex items-center gap-2 mb-2">
                <Heart className="w-4 h-4 text-red-500 fill-red-500" />
                <div className="text-xs uppercase tracking-widest text-red-400/70 font-bold">Core Health</div>
              </div>
              <div className="w-full h-2 bg-red-950 rounded-full overflow-hidden">
                <motion.div className="h-full bg-red-500" animate={{ width: `${uiHealth}%` }} transition={{ type: 'spring', bounce: 0 }} />
              </div>
            </div>
          </div>
          <div className="flex flex-col items-end gap-4">
            <div className="bg-black/40 backdrop-blur-md border border-purple-500/30 rounded-xl p-4 min-w-[160px]">
              <div className="flex items-center justify-end gap-2 mb-2">
                <div className="text-xs uppercase tracking-widest text-purple-400/70 font-bold">Shield Fuel</div>
                <Zap className="w-4 h-4 text-purple-500 fill-purple-500" />
              </div>
              <div className="w-full h-2 bg-purple-950 rounded-full overflow-hidden">
                <motion.div className={`h-full ${isFuelDisabled ? 'bg-gray-500 animate-pulse' : 'bg-purple-500'}`} animate={{ width: `${uiFuel}%` }} transition={{ type: 'spring', bounce: 0 }} />
              </div>
            </div>
            <button onClick={() => setGameState(s => s === 'PLAYING' ? 'PAUSED' : 'PLAYING')} className="pointer-events-auto bg-black/40 backdrop-blur-md border border-white/10 hover:border-white/30 p-3 rounded-full transition-all active:scale-90">
              {gameState === 'PAUSED' ? <Play className="w-6 h-6" /> : <Pause className="w-6 h-6" />}
            </button>
          </div>
        </div>
      )}

      {/* Overlays */}
      <AnimatePresence>
        {gameState === 'START' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 flex flex-col items-center justify-center bg-black/80 backdrop-blur-sm z-50 p-6 text-center">
            <motion.div initial={{ y: -50 }} animate={{ y: 0 }} className="mb-8">
              <h1 className="text-7xl md:text-9xl font-black italic tracking-tighter text-transparent bg-clip-text bg-gradient-to-b from-cyan-400 via-purple-500 to-pink-600 uppercase leading-none">Orbit<br/>Defender</h1>
              <p className="text-cyan-400/60 tracking-[0.3em] font-bold uppercase mt-4">Defend the Core. Survive the Void.</p>
            </motion.div>
            <div className="flex flex-col gap-6 max-w-md w-full">
              <button onClick={startGame} className="group relative bg-cyan-500 hover:bg-cyan-400 text-black font-black text-2xl py-6 rounded-2xl transition-all hover:scale-105 active:scale-95 flex items-center justify-center gap-3 overflow-hidden">
                <div className="absolute inset-0 bg-white/20 translate-x-[-100%] group-hover:translate-x-[100%] transition-transform duration-500 skew-x-12" />
                <Play className="w-8 h-8 fill-black" /> START MISSION
              </button>
              <div className="grid grid-cols-2 gap-4 text-xs font-bold tracking-widest text-white/40 uppercase">
                <div className="bg-white/5 p-4 rounded-xl border border-white/10"><div className="text-white/60 mb-2">Desktop</div>Arrows / Mouse</div>
                <div className="bg-white/5 p-4 rounded-xl border border-white/10"><div className="text-white/60 mb-2">Mobile</div>Touch & Drag</div>
              </div>
            </div>
          </motion.div>
        )}

        {gameState === 'PAUSED' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 flex flex-col items-center justify-center bg-black/60 backdrop-blur-md z-50">
            <h2 className="text-6xl font-black italic text-white uppercase mb-8">Paused</h2>
            <button onClick={() => setGameState('PLAYING')} className="bg-white text-black font-black text-xl px-12 py-4 rounded-full hover:scale-110 transition-transform flex items-center gap-3">
              <Play className="w-6 h-6 fill-black" /> RESUME
            </button>
          </motion.div>
        )}

        {gameState === 'GAMEOVER' && (
          <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 backdrop-blur-xl z-50 p-6 text-center">
            <Trophy className="w-20 h-20 text-purple-500 mb-6 animate-bounce" />
            <h2 className="text-6xl md:text-8xl font-black italic text-transparent bg-clip-text bg-gradient-to-r from-red-500 to-purple-600 uppercase mb-2">Mission Failed</h2>
            <p className="text-white/40 tracking-[0.2em] uppercase mb-12">The Core has been compromised</p>
            <div className="flex flex-col gap-4 w-full max-w-xs">
              <div className="flex justify-between items-center bg-white/5 p-6 rounded-2xl border border-white/10">
                <span className="text-white/40 font-bold uppercase tracking-widest">Final Score</span>
                <span className="text-4xl font-black text-cyan-400">{uiScore}</span>
              </div>
              <div className="flex justify-between items-center bg-white/5 p-6 rounded-2xl border border-white/10">
                <span className="text-white/40 font-bold uppercase tracking-widest">Best</span>
                <span className="text-4xl font-black text-purple-400">{highScore}</span>
              </div>
              <button onClick={startGame} className="mt-4 bg-cyan-500 hover:bg-cyan-400 text-black font-black text-xl py-6 rounded-2xl transition-all hover:scale-105 active:scale-95 flex items-center justify-center gap-3">
                <RotateCcw className="w-6 h-6" /> RETRY MISSION
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-0 left-0 w-full h-32 bg-gradient-to-b from-cyan-500/10 to-transparent" />
        <div className="absolute bottom-0 left-0 w-full h-32 bg-gradient-to-t from-purple-500/10 to-transparent" />
      </div>
    </div>
  );
}
