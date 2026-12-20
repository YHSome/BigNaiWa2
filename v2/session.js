(() => {
  'use strict';

  const el = (id) => document.getElementById(id);
  const section = el('highlight');
  const replayCanvas = el('highlightCanvas');
  const replayContext = replayCanvas.getContext('2d');
  const playButton = el('highlightPlay');
  const seekBar = el('highlightSeek');
  const soundButton = el('highlightSound');
  const timeLabel = el('highlightTime');
  const restart = el('restartBtn');
  const restartHint = el('restartHint');
  const progressSvg = el('restartProgress');
  const progressPath = el('restartProgressPath');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const atlas = new Image();
  atlas.src = new URL('assets/naiwa-march.webp', document.currentScript.src).href;
  const gateFrog = new Image();
  gateFrog.src = new URL('assets/naiwa-gate.webp', document.currentScript.src).href;
  const gateShield = new Image();
  gateShield.src = new URL('assets/naiwa-gate-shield.webp', document.currentScript.src).href;
  const heroFrames = new Map([...el('laneHero').querySelectorAll('img')].map((image) => [image.dataset.frame, image]));
  const fixedStep = 1 / 60;
  const checkpointSteps = 180;
  const holdDuration = 1500;

  let controls;
  let running = false;
  let clock = 0;
  let script = null;
  let recordedSounds = [];
  let recordedEffects = [];
  let simulator = null;
  let checkpointIndex = 0;
  let dropIndex = 0;
  let aimIndex = 0;
  let lastCheckpointStep = 0;
  let lastAim = null;
  let lastGeometry = '';
  let playback = null;
  let playRequest = 0;
  let playStartedAt = 0;
  let playing = false;
  let offset = 0;
  let soundIndex = 0;
  let replayMuted = localStorage.getItem('danaiwa.replay.mute.v1') !== '0';
  let audioContext;
  const activeSounds = new Map();
  let seeking = false;
  let resumeAfterSeek = false;
  let spaceDown = false;
  let suppressSpace = false;
  let holdingSince = null;
  let holdRequest = 0;

  function formatTime(seconds) {
    const whole = Math.max(0, Math.floor(seconds + 1e-6));
    return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
  }

  function makeFrame(state, battle, model) {
    const now = model.runtime.time;
    return {
      time: offset,
      score: state.score,
      aimX: state.aimX,
      pending: battle?.pendingTier ?? state.pending,
      next: state.next,
      ready: state.ready,
      danger: state.danger,
      balls: state.balls.filter((ball) => !ball.dead).map((ball) => ({
        id: ball.id, x: ball.x, y: ball.y, r: ball.r,
        tier: ball.tier, angle: ball.angle, sq: ball.sq, sqA: ball.sqA,
        scale: (1 + 0.28 * Math.max(0, 1 - (now - (ball.popAt ?? -Infinity)) / 220)) * model.battle.popScale(ball),
        tint: model.battle.markColor(ball) ?? (ball.heavyFall ? '#725041' : undefined)
      })),
      floats: state.floats.slice(-12).map((item) => ({
        x: item.x, y: item.y, text: item.text, life: item.life, big: Boolean(item.big)
      })),
      particles: state.particles.slice(-70).map((item) => ({
        x: item.x, y: item.y, r: item.r, life: item.life, color: item.color
      })),
      battle
    };
  }

  function saveCheckpoint(reason) {
    const scene = controls.save();
    script.checkpoints.push({
      step: scene.runtime.step, time: clock, reason,
      dropIndex: script.drops.length, aimIndex: script.aims.length,
      scene
    });
    lastCheckpointStep = scene.runtime.step;
    lastGeometry = controls.geometry();
  }

  function beforeDrop(drop) {
    if (!running) {
      if (playback) return;
      running = true;
      clock = 0;
      script = {
        version: 1, fixedStep, startStep: controls.runtime.step,
        collisionShapes: structuredClone(window.SUIKA_PARTS),
        checkpoints: [], drops: [], aims: [], sounds: recordedSounds, effects: recordedEffects
      };
      if (!replayMuted) ensureAudio();
    }
    saveCheckpoint('drop');
    script.drops.push({ step: controls.runtime.step, ...drop });
    lastAim = drop.aimX;
  }

  function beforeStep(state) {
    if (!running || state.aimX === lastAim) return;
    script.aims.push({ step: controls.runtime.step, x: state.aimX });
    lastAim = state.aimX;
  }

  function afterStep() {
    if (!running) return;
    if (controls.runtime.step - lastCheckpointStep >= checkpointSteps || controls.geometry() !== lastGeometry) {
      saveCheckpoint('periodic');
    }
  }

  function restoreCheckpoint(index) {
    simulator.restore(playback.script.checkpoints[index]);
    checkpointIndex = index + 1;
    dropIndex = playback.script.checkpoints[index].dropIndex;
    aimIndex = playback.script.checkpoints[index].aimIndex;
  }

  function applyInputs() {
    const step = simulator.runtime.step;
    while (dropIndex < playback.script.drops.length && playback.script.drops[dropIndex].step === step) {
      const drop = playback.script.drops[dropIndex++];
      simulator.core.state.aimX = drop.aimX;
      const ball = simulator.core.tryDrop();
      if (!ball || ball.tier !== drop.tier || Math.abs(ball.x - drop.x) > 1e-6) {
        throw new Error('回放投放结果与记录不一致');
      }
    }
    while (aimIndex < playback.script.aims.length && playback.script.aims[aimIndex].step <= step) {
      simulator.core.state.aimX = playback.script.aims[aimIndex++].x;
    }
  }

  function advanceReplay(forceRestore = false) {
    const data = playback.script;
    const target = Math.min(data.endStep, data.startStep + Math.floor(offset / fixedStep + 1e-6));
    if (!simulator) simulator = controls.createSimulator(data);
    if (forceRestore || simulator.runtime.step > target || checkpointIndex === 0 ||
        target - simulator.runtime.step > checkpointSteps) {
      let low = 0, high = data.checkpoints.length - 1;
      while (low < high) {
        const middle = (low + high + 1) >>> 1;
        if (data.checkpoints[middle].step <= target) low = middle;
        else high = middle - 1;
      }
      restoreCheckpoint(low);
      applyInputs();
    }
    while (simulator.runtime.step < target) {
      const previous = simulator.runtime.step;
      simulator.step();
      if (simulator.runtime.step === previous) throw new Error('回放场景在结束时间前停止推进');
      let latest = -1;
      while (checkpointIndex < data.checkpoints.length &&
             data.checkpoints[checkpointIndex].step <= simulator.runtime.step) {
        latest = checkpointIndex++;
      }
      if (latest >= 0) restoreCheckpoint(latest);
      applyInputs();
    }
  }

  function sound(freq, freq2, duration, volume, type = 'sine') {
    if (!running) return;
    recordedSounds.push({ time: clock, freq, freq2, duration, volume, type });
  }

  function effect(value) {
    if (running) recordedEffects.push({ time: clock, ...value });
  }

  function drawBoard(frame, nextFrame, blend) {
    const ctx = replayContext;
    ctx.save();
    ctx.translate(10, 10);
    ctx.scale(264 / 420, 440 / 700);
    ctx.beginPath();
    ctx.roundRect(0, 0, 420, 700, 10);
    ctx.clip();
    const background = ctx.createLinearGradient(0, 0, 0, 700);
    background.addColorStop(0, '#fffaf0');
    background.addColorStop(0.55, '#fff2dc');
    background.addColorStop(1, '#ffe7c6');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, 420, 700);
    ctx.strokeStyle = '#bf8b591e';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 10; x <= 410; x += 25) { ctx.moveTo(x, 142); ctx.lineTo(x, 690); }
    for (let y = 142; y < 690; y += 25) { ctx.moveTo(10, y); ctx.lineTo(410, y); }
    ctx.stroke();
    ctx.setLineDash([9, 9]);
    ctx.strokeStyle = frame.danger ? '#f44d49' : '#dba47b';
    ctx.beginPath();
    ctx.moveTo(10, 142);
    ctx.lineTo(410, 142);
    ctx.stroke();
    ctx.setLineDash([]);
    const following = new Map(nextFrame.balls.map((ball) => [ball.id, ball]));
    const sorted = [...frame.balls].sort((a, b) => a.r - b.r);
    for (const ball of sorted) {
      const next = following.get(ball.id) ?? ball;
      controls.drawFruit(
        ctx, ball.x + (next.x - ball.x) * blend, ball.y + (next.y - ball.y) * blend,
        ball.r, ball.tier, ball.angle + (next.angle - ball.angle) * blend, ball.scale,
        { k: ball.sq, a: ball.sqA }, ball.tint
      );
    }
    const radius = controls.radius(frame.pending);
    const bound = controls.bound(frame.pending);
    const aim = Math.max(bound, Math.min(420 - bound, frame.aimX));
    if (frame.ready) {
      ctx.setLineDash([5, 8]);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#c88c5a73';
      ctx.beginPath();
      ctx.moveTo(aim, 74 + radius + 4);
      ctx.lineTo(aim, 690);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.save();
    ctx.globalAlpha = frame.ready ? 1 : 0.4;
    controls.drawFruit(ctx, aim, 74, radius, frame.pending, 0, 1);
    ctx.restore();
    controls.drawFruit(ctx, 380, 32, 15, frame.next, 0, 1);
    ctx.fillStyle = '#967050';
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('下一个', 355, 36);
    for (const particle of frame.particles) {
      ctx.globalAlpha = Math.min(1, particle.life);
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, Math.max(0.1, particle.r * particle.life), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (const label of frame.floats) {
      ctx.font = (label.big ? '900 40px' : '700 20px') + ' system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = label.big ? 9 : 4;
      const half = ctx.measureText(label.text).width / 2 + ctx.lineWidth + 3;
      const x = Math.max(half, Math.min(420 - half, label.x));
      const y = Math.max(25, Math.min(688, label.y));
      ctx.globalAlpha = Math.max(0, Math.min(1, label.life * 1.4));
      ctx.strokeStyle = '#fffffff2';
      ctx.strokeText(label.text, x, y);
      ctx.fillStyle = label.big ? '#e8342f' : '#f4623a';
      ctx.fillText(label.text, x, y);
    }
    ctx.globalAlpha = 1;
    controls.drawWaves(ctx, frame.battle?.shockwaves ?? []);
    for (const mark of frame.battle?.marks ?? []) controls.drawMark(ctx, mark);
    ctx.strokeStyle = '#d0a479';
    ctx.lineWidth = 2;
    ctx.strokeRect(10, 0, 400, 690);
    ctx.restore();
  }

  function drawEnvelope(ctx, x, y) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.16);
    ctx.fillStyle = '#ffe5b9';
    ctx.strokeStyle = '#995337';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(-13, -8, 26, 16, 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-12, -7);
    ctx.lineTo(0, 1);
    ctx.lineTo(12, -7);
    ctx.stroke();
    ctx.fillStyle = '#bf4040';
    ctx.beginPath();
    ctx.arc(0, 1, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawArmorEffect(ctx, event, time, ratio, width, height) {
    if (!atlas.complete || !atlas.naturalWidth) return;
    const size = width * ratio;
    const cone = event.sprite === 1;
    const gate = event.sprite === 9;
    const magnetic = event.type === 'magnetArmor';
    const points = cone
      ? [[.38,.18],[.39,.15],[.44,.12],[.49,.03],[.52,.01],[.59,.02],[.61,.05],[.62,.16],[.66,.20],[.65,.25],[.58,.23],[.48,.20]]
      : [[.37,.18],[.42,.09],[.46,.04],[.49,.03],[.57,.04],[.65,.08],[.68,.12],[.68,.26],[.69,.33],[.66,.36],[.62,.34],[.58,.25],[.56,.24],[.48,.22],[.37,.20]];
    const moving = !event.reduced && !reducedMotion.matches;
    const drop = time < .24 ? -time / .24 * .08 : time < .68
      ? -.08 + (time - .24) / .44 * .84 : .76;
    ctx.save();
    ctx.translate(event.x * width - size / 2, height * .88 - size - event.depth + event.stride);
    if (moving && magnetic) {
      const pull = Math.max(0, (time - .25) / .75) ** 2;
      ctx.translate(size / 2 + (0.145 - event.x) * width * pull, size / 2 - height * .36 * pull - 12 * Math.sin(Math.PI * time));
      ctx.rotate(-220 * pull * Math.PI / 180);
      ctx.scale(1 - .88 * pull, 1 - .88 * pull);
      ctx.translate(-size / 2, -size / 2);
    } else if (moving) {
      ctx.translate(size * .51 + 25 * time, size * .14 + drop * size);
      ctx.rotate((cone ? -126 : 130) * Math.PI / 180 * Math.min(1.13, time / .68));
      ctx.translate(-size * .51, -size * .14);
    }
    ctx.globalAlpha = moving ? Math.min(1, (1 - time) / .32) : 1 - time;
    if (gate) {
      if (gateShield.complete && gateShield.naturalWidth) ctx.drawImage(gateShield, 0, 0, size, size);
      ctx.restore();
      return;
    }
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x * size, y * size) : ctx.moveTo(x * size, y * size));
    ctx.closePath();
    ctx.clip();
    const cell = atlas.naturalWidth / 3;
    ctx.drawImage(atlas, event.sprite * cell, 0, cell, cell, 0, 0, size, size);
    ctx.restore();
  }

  function drawBattleEffects(ctx, battle, width, height) {
    for (const event of playback.script.effects ?? []) {
      const age = offset - event.time;
      if (age < 0 || age >= event.duration) continue;
      const time = age / event.duration;
      const moving = !event.reduced && !reducedMotion.matches;
      if (event.type === 'armor' || event.type === 'magnetArmor') {
        drawArmorEffect(ctx, event, time, battle.spriteRatio, width, height);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = 1 - time;
      if (event.type === 'magnetPulse') {
        ctx.translate(width * .145, height * .28);
        ctx.font = '30px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🧲', 0, 0);
        ctx.strokeStyle = '#bb4558';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(0, 0, 8 + 38 * time, 0, Math.PI * 2);
        ctx.stroke();
      } else if (event.type === 'deflect') {
        ctx.translate(event.x * width - (moving ? 54 * time : 0), height * .48 - (moving ? 36 * time : 0));
        if (moving) ctx.rotate(-112 * time * Math.PI / 180);
        drawEnvelope(ctx, 0, 0);
      } else if (event.type === 'damage') {
        ctx.fillStyle = '#9d2a29';
        ctx.font = '900 15px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('−' + event.amount, event.x * width, height * .21 - (moving ? 19 * time - 6 : 0));
      } else if (event.type === 'cartHit') {
        ctx.strokeStyle = '#d17a39';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(event.x * width, height * .52, 5 + (moving ? time * 15 : 8), 0, Math.PI * 2);
        ctx.stroke();
      } else if (event.type === 'flash') {
        ctx.translate(event.x * width, height * .48);
        const radius = moving ? 8 + time * 12 : 13;
        ctx.fillStyle = '#fff2a5';
        ctx.beginPath();
        for (let i = 0; i < 16; i++) {
          const angle = i * Math.PI / 8;
          const r = i % 2 ? radius * .4 : radius;
          if (i) ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
          else ctx.moveTo(r, 0);
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function drawBattle(frame, nextFrame, blend) {
    const ctx = replayContext;
    const battle = frame.battle;
    if (!battle) return;
    const x = 288, y = 108, width = 420, height = 145;
    ctx.fillStyle = '#9d4238';
    ctx.font = '700 19px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('奶家防线', x, y - 16);
    ctx.textAlign = 'right';
    ctx.fillText('第 ' + battle.wave + ' 波', x + width, y - 16);
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.roundRect(0, 0, width, height, 12);
    ctx.clip();
    ctx.fillStyle = '#fff0d7';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#ffdcaa';
    ctx.fillRect(0, height * 0.58, width, height * 0.31);
    ctx.strokeStyle = '#c55146';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(width * 0.24, 18);
    ctx.lineTo(width * 0.24, height * 0.91);
    ctx.stroke();
    ctx.setLineDash([]);
    const hero = heroFrames.get(battle.pose) ?? heroFrames.get('idle');
    if (hero.complete && hero.naturalWidth) {
      ctx.save();
      ctx.translate(width * 0.22, height * 0.17);
      ctx.scale(-1, 1);
      ctx.drawImage(hero, 0, 0, width * 0.22, height * 0.73);
      ctx.restore();
    }
    const following = new Map((nextFrame.battle?.enemies ?? []).map((enemy) => [enemy.id, enemy]));
    const size = width * battle.spriteRatio;
    if (atlas.complete && atlas.naturalWidth) {
      for (const enemy of battle.enemies) {
        const next = following.get(enemy.id) ?? enemy;
        const left = width * (enemy.x + (next.x - enemy.x) * blend) - size / 2;
        const top = height * 0.88 - size - enemy.depth + enemy.stride;
        const cell = atlas.naturalWidth / 3;
        if (enemy.sprite === 9) {
          if (gateFrog.complete && gateFrog.naturalWidth) ctx.drawImage(gateFrog, left, top, size, size);
        } else ctx.drawImage(atlas, enemy.sprite % 3 * cell, Math.floor(enemy.sprite / 3) * cell, cell, cell, left, top, size, size);
      }
    }
    const nextCarts = new Map((nextFrame.battle?.carts ?? []).map((cart) => [cart.id, cart]));
    for (const cart of battle.carts) {
      const next = nextCarts.get(cart.id) ?? cart;
      const left = (cart.x + (next.x - cart.x) * blend) * width - 16;
      const top = height * 0.9 - 25;
      ctx.fillStyle = '#ffd99d';
      ctx.strokeStyle = '#925334';
      ctx.lineWidth = 2;
      ctx.fillRect(left + 6, top + 5, 28, 16);
      ctx.strokeRect(left + 6, top + 5, 28, 16);
      ctx.beginPath();
      ctx.moveTo(left, top);
      ctx.lineTo(left + 6, top);
      ctx.lineTo(left + 10, top + 21);
      ctx.moveTo(left + 17, top + 25);
      ctx.arc(left + 13, top + 25, 4, 0, Math.PI * 2);
      ctx.moveTo(left + 35, top + 25);
      ctx.arc(left + 31, top + 25, 4, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const letter of battle.letters) drawEnvelope(ctx, letter.x * width, height * 0.48);
    drawBattleEffects(ctx, battle, width, height);
    ctx.restore();
    ctx.fillStyle = '#785c47';
    ctx.textAlign = 'left';
    ctx.font = '17px system-ui, sans-serif';
    ctx.fillText('得分', x, 301);
    ctx.fillStyle = '#b43d3d';
    ctx.font = '800 46px system-ui, sans-serif';
    ctx.fillText(String(frame.score), x, 351);
    if (battle.powers) {
      ctx.fillStyle = '#785c47';
      ctx.font = '700 17px system-ui, sans-serif';
      ctx.fillText(battle.powers, x, 393);
    }
  }

  function ensureAudio() {
    if (!audioContext) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return null;
      try { audioContext = new Audio(); } catch { return null; }
    }
    if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
    return audioContext;
  }

  function stopSounds() {
    for (const [oscillator, gain] of activeSounds) {
      oscillator.onended = null;
      try { oscillator.stop(); } catch { /* It may have finished between frames. */ }
      oscillator.disconnect();
      gain.disconnect();
    }
    activeSounds.clear();
  }

  function playSound(event) {
    if (replayMuted) return;
    const audio = ensureAudio();
    if (!audio) return;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    const time = audio.currentTime;
    oscillator.type = event.type;
    oscillator.frequency.setValueAtTime(event.freq, time);
    if (event.freq2 && event.freq2 !== event.freq) {
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, event.freq2), time + event.duration);
    }
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(event.volume * 0.8, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + event.duration);
    oscillator.connect(gain);
    gain.connect(audio.destination);
    activeSounds.set(oscillator, gain);
    oscillator.onended = () => {
      activeSounds.delete(oscillator);
      oscillator.disconnect();
      gain.disconnect();
    };
    oscillator.start(time);
    oscillator.stop(time + event.duration + 0.02);
  }

  function playSounds(until) {
    while (soundIndex < playback.sounds.length && playback.sounds[soundIndex].time <= until + 1e-6) {
      const event = playback.sounds[soundIndex++];
      // Skip old sounds after a delayed animation frame instead of playing a burst.
      if (event.time >= until - 0.1) playSound(event);
    }
  }

  function paintSound() {
    soundButton.textContent = replayMuted ? '音效关' : '音效开';
    soundButton.setAttribute('aria-pressed', String(!replayMuted));
  }

  function soundIndexAt(time) {
    let low = 0, high = playback.sounds.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (playback.sounds[middle].time <= time + 1e-6) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  function seekTo(time) {
    if (!playback) return;
    stopSounds();
    offset = Math.max(0, Math.min(playback.duration, time));
    if (playback.duration - offset < 0.01) offset = playback.duration;
    soundIndex = offset <= 1e-6 ? 0 : soundIndexAt(offset);
    advanceReplay(true);
    drawPlayback();
    playButton.textContent = offset >= playback.duration ? '重播' : '继续播放';
  }

  function beginSeek() {
    if (seeking || !playback) return;
    seeking = true;
    resumeAfterSeek = playing;
    pausePlayback();
  }

  function finishSeek() {
    if (!seeking) return;
    seeking = false;
    const resume = resumeAfterSeek;
    resumeAfterSeek = false;
    if (resume && offset < playback.duration) play();
  }

  function drawPlayback() {
    if (!playback) return;
    advanceReplay();
    const frame = makeFrame(simulator.core.state, simulator.battle.snapshot(), simulator);
    const next = frame;
    const blend = 0;
    replayContext.setTransform(1, 0, 0, 1, 0, 0);
    replayContext.fillStyle = '#fff9ee';
    replayContext.fillRect(0, 0, replayCanvas.width, replayCanvas.height);
    drawBoard(frame, next, blend);
    drawBattle(frame, next, blend);
    const point = (x, y) => ({ x: 10 + x * 264 / 420, y: 10 + y * 440 / 700 });
    for (const flight of frame.battle?.flights ?? []) {
      const drop = flight.icon === 'random' || flight.icon === 'heavy';
      const end = flight.icon === 'clear' ? point(flight.goalX, flight.goalY)
        : drop ? point(210, 12) : { x: 288 + 420 * .11, y: 108 + 145 * .90 };
      controls.drawFlight(replayContext, flight, point(flight.x, flight.y), end);
    }
    for (const spark of frame.battle?.sparks ?? []) {
      controls.drawSpark(
        replayContext, spark,
        point(spark.x, spark.y),
        { x: 288 + 420 * 0.1474, y: 108 + 145 * 0.5569 }
      );
    }
    timeLabel.textContent = formatTime(offset) + ' / ' + formatTime(playback.duration);
    seekBar.value = String(offset);
    seekBar.setAttribute('aria-valuetext', timeLabel.textContent);
  }

  function playbackFrame(now) {
    if (!playing || !playback) return;
    offset = Math.min(playback.duration, (now - playStartedAt) / 1000);
    drawPlayback();
    playSounds(offset);
    if (offset >= playback.duration) {
      playing = false;
      playButton.textContent = '重播';
      return;
    }
    playRequest = requestAnimationFrame(playbackFrame);
  }

  function pausePlayback() {
    cancelAnimationFrame(playRequest);
    playing = false;
    stopSounds();
    if (playback) playButton.textContent = offset >= playback.duration ? '重播' : '继续播放';
  }

  function play() {
    if (!playback) return;
    if (offset >= playback.duration) {
      offset = 0;
      checkpointIndex = 0;
      soundIndex = 0;
      stopSounds();
    }
    if (!replayMuted) ensureAudio();
    playing = true;
    playStartedAt = performance.now() - offset * 1000;
    playButton.textContent = '暂停';
    playRequest = requestAnimationFrame(playbackFrame);
  }

  function end(state) {
    if (!running) return;
    saveCheckpoint('end');
    script.endStep = controls.runtime.step;
    running = false;
    playback = {
      duration: (script.endStep - script.startStep) * fixedStep,
      script, sounds: recordedSounds
    };
    script = null;
    recordedSounds = [];
    recordedEffects = [];
    section.hidden = false;
    const seconds = playback.duration < 10 ? playback.duration.toFixed(1) : String(Math.round(playback.duration));
    el('highlightSummary').textContent = seconds + ' 秒 · ' + state.score + ' 分';
    seekBar.max = playback.duration.toFixed(2);
    seekBar.disabled = playback.duration <= 0;
    playButton.disabled = playback.duration <= 0;
    offset = 0;
    checkpointIndex = 0;
    soundIndex = 0;
    drawPlayback();
    if (!reducedMotion.matches && playback.duration > 0) play();
    else playButton.textContent = '播放回放';
  }

  function cancelHold() {
    cancelAnimationFrame(holdRequest);
    holdingSince = null;
    restart.classList.remove('is-holding');
    progressPath.style.strokeDashoffset = '100';
    restartHint.textContent = '按住空格 1.5 秒重新开始';
  }

  function holdFrame(now) {
    if (holdingSince === null) return;
    if (!controls.isOver() || document.hidden || document.querySelector('dialog[open]')) {
      cancelHold();
      return;
    }
    const progress = Math.min(1, (now - holdingSince) / holdDuration);
    progressPath.style.strokeDashoffset = String((1 - progress) * 100);
    const text = '松开取消 · ' + Math.max(0, (holdDuration - now + holdingSince) / 1000).toFixed(1) + ' 秒';
    if (restartHint.textContent !== text) restartHint.textContent = text;
    if (progress >= 1) {
      suppressSpace = true;
      controls.reset();
      el('stage').focus({ preventScroll: true });
      return;
    }
    holdRequest = requestAnimationFrame(holdFrame);
  }

  function beginHold() {
    const width = restart.offsetWidth, height = restart.offsetHeight;
    const inset = 1.5, radius = 8;
    progressSvg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    progressPath.setAttribute('d', [
      'M', width / 2, inset, 'H', width - radius - inset,
      'Q', width - inset, inset, width - inset, radius + inset,
      'V', height - radius - inset,
      'Q', width - inset, height - inset, width - radius - inset, height - inset,
      'H', radius + inset, 'Q', inset, height - inset, inset, height - radius - inset,
      'V', radius + inset, 'Q', inset, inset, radius + inset, inset,
      'H', width / 2
    ].join(' '));
    holdingSince = performance.now();
    restart.classList.add('is-holding');
    holdRequest = requestAnimationFrame(holdFrame);
  }

  function reset() {
    running = false;
    clock = 0;
    script = null;
    recordedSounds = [];
    recordedEffects = [];
    simulator?.dispose();
    simulator = null;
    checkpointIndex = 0;
    dropIndex = 0;
    aimIndex = 0;
    lastCheckpointStep = 0;
    lastAim = null;
    lastGeometry = '';
    pausePlayback();
    playback = null;
    soundIndex = 0;
    offset = 0;
    seeking = false;
    resumeAfterSeek = false;
    seekBar.value = seekBar.max = '0';
    seekBar.disabled = true;
    section.hidden = true;
    replayContext.clearRect(0, 0, replayCanvas.width, replayCanvas.height);
    cancelHold();
    if (spaceDown) suppressSpace = true;
  }

  playButton.addEventListener('click', () => playing ? pausePlayback() : play());
  seekBar.addEventListener('pointerdown', beginSeek);
  seekBar.addEventListener('input', () => {
    beginSeek();
    seekTo(Number(seekBar.value));
  });
  seekBar.addEventListener('change', finishSeek);
  seekBar.addEventListener('pointerup', finishSeek);
  seekBar.addEventListener('pointercancel', () => {
    resumeAfterSeek = false;
    finishSeek();
  });
  soundButton.addEventListener('click', () => {
    replayMuted = !replayMuted;
    localStorage.setItem('danaiwa.replay.mute.v1', replayMuted ? '1' : '0');
    if (replayMuted) stopSounds();
    else ensureAudio();
    paintSound();
  });
  paintSound();
  window.addEventListener('keydown', (event) => {
    if (event.code !== 'Space') return;
    const alreadyDown = spaceDown;
    spaceDown = true;
    if (suppressSpace) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (!controls?.isOver() || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!alreadyDown && !event.repeat) beginHold();
  }, true);
  window.addEventListener('keyup', (event) => {
    if (event.code !== 'Space') return;
    const preventClick = suppressSpace || holdingSince !== null || controls?.isOver();
    spaceDown = false;
    suppressSpace = false;
    cancelHold();
    if (preventClick) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener('blur', () => {
    spaceDown = false;
    suppressSpace = false;
    cancelHold();
    seeking = false;
    resumeAfterSeek = false;
    pausePlayback();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    spaceDown = false;
    suppressSpace = false;
    cancelHold();
    seeking = false;
    resumeAfterSeek = false;
    pausePlayback();
  });

  window.DanaiwaSession = {
    connect(value) { controls = value; },
    beforeDrop, beforeStep, afterStep, sound, effect, end, reset,
    getScript() { return structuredClone(playback?.script ?? script); },
    tick(dt) { if (running) clock += dt; }
  };
})();
