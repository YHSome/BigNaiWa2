function createNaiwaEndless(environment) {
  'use strict';
  environment ??= {};

  const window = environment.window ?? globalThis;
  const document = environment.document ?? globalThis.document;
  const Math = environment.math ?? globalThis.Math;

  const assetBase = environment.assetBase ?? new URL('../v1/assets/fruits/', document.currentScript.src).href;
  const el = (id) => document.getElementById(id);
  const stage = el('stage');
  const boardCanvas = el('game');
  const introDialog = el('introDialog');
  const rulesDialog = el('rulesDialog');
  const front = el('front');
  const frontWarning = el('frontWarning');
  const arena = el('arena');
  const enemyLine = el('enemyLine');
  const letterLine = el('letterLine');
  const cartLine = el('cartLine');
  const waveLabel = el('waveLabel');
  const boardHint = el('boardHint');
  const laneHero = el('laneHero');
  const heroPowers = el('heroPowers');
  const doubleCount = el('doubleCount');
  const slowCount = el('slowCount');
  const dropPowers = el('dropPowers');
  const randomCount = el('randomCount');
  const heavyCount = el('heavyCount');
  const announcement = el('powerAnnouncement');
  const flightLayer = el('powerFlightLayer');
  const flightContext = flightLayer.getContext('2d');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const defenseLine = 0.24;
  const warningLine = 0.49;
  const entryPosition = 1.16;
  const entryBoost = 2.5;
  const enemySpeedScale = 0.75;
  const neutralDropInterval = 0.9;
  const cadenceMinSpeed = 0.35;
  const cadenceMaxSpeed = 16;
  const cadenceSensitivity = 30;
  const cadenceIntervalLimit = 6;
  const muzzle = 0.18;
  const letterSpeed = 3.1;
  const sparkDuration = 0.4;
  const shotInterval = 0.17;
  const releaseDuration = 0.09;
  const bannerBoost = 1.25;
  const markDuration = 12;
  const powerDuration = 10;
  const slowFactor = 0.55;
  const randomInterval = 0.05;
  const shockwave = { x: 210, y: 490, radius: 103, duration: 0.38 };
  const cartHome = 0.20;
  const cartSpeed = 1.15;
  const powers = [
    { id: 'double', name: '双发', color: '#a64297' },
    { id: 'clear', name: '清除最大', color: '#e05336' },
    { id: 'slow', name: '减速', color: '#2e8bc7' },
    { id: 'random', name: '随机', color: '#327256' },
    { id: 'heavy', name: '超级加重', color: '#725041' },
    { id: 'shock', name: '冲击波', color: '#a36217' },
    { id: 'cart', name: '小推车', color: '#a14e35' },
    { id: 'typeClear', name: '同类清除', color: '#5862ad' },
    { id: 'magnet', name: '磁铁', color: '#bb4558' }
  ];
  // Visible left and right edges relative to each sprite cell's center.
  const spriteEdges = [
    [-0.299, 0.306], [-0.309, 0.270], [-0.304, 0.278],
    [-0.234, 0.342], [-0.333, 0.304], [-0.280, 0.323]
  ];
  const roster = [
    { name: '普通奶蛙', sprite: 0, hp: 4, points: 12, pace: 1 },
    { name: '路障奶蛙', sprite: 1, hp: 7, points: 24, pace: 0.91, armor: 0.45, brokenSprite: 0, gear: 'cone' },
    { name: '铁桶奶蛙', sprite: 2, hp: 11, points: 36, pace: 0.78, armor: 0.64, brokenSprite: 0, gear: 'bucket' },
    { name: '旗帜奶蛙', sprite: 3, hp: 7, points: 12, pace: 1.05, rallies: true },
    { name: '读报奶蛙', sprite: 4, hp: 9, points: 18, pace: 0.85, armor: 0.48, brokenSprite: 5, rush: 1.85 },
    { name: '铁栅栏奶蛙', sprite: 9, hp: 11, healthMultiplier: 1.5, points: 54, pace: 0.62, armor: 0.76, brokenSprite: 0, gear: 'gate' }
  ];
  arena.style.setProperty('--defense', defenseLine * 100 + '%');

  // Vary the visual depth slightly while foes share the same combat lane.
  const depths = [0, 4, -3];
  let wave;
  let spawned;
  let spawnCount;
  let untilSpawn;
  let foes;
  let letters;
  let sparks;
  let queuedShots;
  let releaseUntil;
  let nextShotAt;
  let started;
  let breach;
  let boardControls;
  let spriteToLaneWidth = 0;
  let introShown = false;
  let clock;
  let lastDropAt;
  let averageDropInterval;
  let cadenceSpeed;
  let nextMarkAt;
  const marks = new Map();
  let markExpires;
  let doubleUntil;
  let slowUntil;
  let randomDrops;
  let heavyDrops;
  let randomTier;
  let nextRandomAt;
  let flights;
  let shockwaves;
  let parkedCart;
  let movingCarts;
  let nextActorId;
  let shotFlashUntil;
  let cartWidthRatio = 0.1;

  const isPaused = () => document.hidden || Boolean(document.querySelector('dialog[open]'));

  function setSprite(foe, sprite) {
    foe.sprite = sprite;
    foe.node.classList.toggle('enemy-gate', sprite === 9);
    foe.node.style.backgroundPosition = (sprite % 3) * 50 + '% ' + Math.floor(sprite / 3) * 50 + '%';
    [foe.spriteLeftEdge, foe.spriteRightEdge] = sprite === 9 ? [-0.2715, 0.2715] : spriteEdges[sprite];
  }

  function measureSprite() {
    if (environment.headless) return;
    const laneWidth = enemyLine.getBoundingClientRect().width;
    if (laneWidth <= 0) return;
    const existing = foes?.[0]?.node;
    const probe = existing ?? document.createElement('span');
    if (!existing) {
      probe.className = 'enemy-sprite';
      probe.style.visibility = 'hidden';
      enemyLine.append(probe);
    }
    spriteToLaneWidth = probe.getBoundingClientRect().width / laneWidth;
    cartWidthRatio = Math.round(Math.min(43, Math.max(31, laneWidth * 0.1))) / laneWidth;
    if (!existing) probe.remove();
  }

  function beginWave(number, delay) {
    wave = number;
    spawned = 0;
    spawnCount = wave + 2;
    untilSpawn = delay;
    waveLabel.textContent = '第 ' + wave + ' 波';
  }

  function spawnFoe() {
    const rankCount = Math.min(wave, roster.length);
    const rank = roster[(wave - 1 + spawned) % rankCount];
    const hp = Math.round((rank.hp + Math.floor((wave - 1) / 4)) * (rank.healthMultiplier ?? 1));
    const node = document.createElement('span');
    node.className = 'enemy-sprite';
    node.dataset.rank = rank.name;
    node.style.left = entryPosition * 100 + '%';
    node.style.setProperty('--depth', depths[spawned % depths.length] + 'px');
    const foe = {
      id: nextActorId++,
      rank, node, hp,
      armor: rank.armor ? Math.round(hp * rank.armor) : 0,
      x: entryPosition,
      stride: 0,
      speed: rank.pace * enemySpeedScale * (0.032 + Math.min(wave - 1, 18) * 0.001)
    };
    setSprite(foe, rank.sprite);
    enemyLine.append(node);
    foes.push(foe);
    if (foes.length === 1) measureSprite();
    spawned++;
    untilSpawn += Math.max(0.30, 0.98 - (wave - 1) * 0.045);
  }

  function frontFoe() {
    let front;
    for (const foe of foes) {
      if (!front || foe.x < front.x) front = foe;
    }
    return front;
  }

  function setFrontWarning(active) {
    if (front.classList.contains('near-breach') === active) return;
    front.classList.toggle('near-breach', active);
    frontWarning.textContent = active ? '敌军逼近防线' : '';
  }

  function moveFoes(dt) {
    const rally = foes.some((foe) => foe.rank.rallies && foe.x <= 1);
    const slow = clock < slowUntil ? slowFactor : 1;
    const interval = Math.max(averageDropInterval, clock - lastDropAt);
    const adjustment = (neutralDropInterval - interval) * cadenceSensitivity;
    const targetSpeed = Math.max(cadenceMinSpeed, Math.min(cadenceMaxSpeed, 1 + adjustment));
    cadenceSpeed += (targetSpeed - cadenceSpeed) * Math.min(1, dt * 6);
    for (const foe of foes) {
      const normalDistance = foe.speed * (rally ? bannerBoost : 1) * dt;
      const clippedDistance = Math.max(0, foe.x + foe.spriteRightEdge * spriteToLaneWidth - 1);
      const boostedDistance = Math.min(clippedDistance, normalDistance * entryBoost);
      const distance = boostedDistance + (normalDistance - boostedDistance / entryBoost) * cadenceSpeed * slow;
      foe.x -= distance;
      foe.stride += distance * 680;
      foe.node.style.left = foe.x * 100 + '%';
      foe.node.style.setProperty('--stride', Math.sin(foe.stride) + 'px');
    }
  }

  function showImpact(amount, x) {
    window.DanaiwaSession?.effect({ type: 'damage', x, amount, duration: 0.56, reduced: reduceMotion.matches });
    if (environment.headless) return;
    const impact = document.createElement('span');
    impact.className = 'damage';
    impact.style.left = x * 100 + '%';
    impact.textContent = '−' + amount;
    impact.addEventListener('animationend', () => impact.remove(), { once: true });
    letterLine.append(impact);
  }

  function deflectLetter(node, x) {
    window.DanaiwaSession?.effect({ type: 'deflect', x, duration: reduceMotion.matches ? 0.18 : 0.43, reduced: reduceMotion.matches });
    if (environment.headless) { node.remove(); return; }
    node.style.left = x * 100 + '%';
    node.addEventListener('animationend', () => node.remove(), { once: true });
    node.classList.add('is-deflected');
  }

  function dropArmor(target, magnetic = false) {
    window.DanaiwaSession?.effect({
      type: magnetic ? 'magnetArmor' : 'armor', x: target.x, sprite: target.rank.sprite,
      depth: Number.parseFloat(target.node.style.getPropertyValue('--depth')) || 0,
      stride: Number.parseFloat(target.node.style.getPropertyValue('--stride')) || 0,
      duration: reduceMotion.matches ? 0.2 : magnetic ? 0.7 : 0.58, reduced: reduceMotion.matches
    });
    if (environment.headless) return;
    const gear = document.createElement('span');
    gear.className = 'armor-piece armor-' + target.rank.gear;
    gear.style.left = target.node.style.left;
    gear.style.setProperty('--depth', target.node.style.getPropertyValue('--depth'));
    gear.style.setProperty('--stride', target.node.style.getPropertyValue('--stride'));
    gear.style.backgroundPosition = target.node.style.backgroundPosition;
    if (magnetic) {
      gear.classList.add('is-magnetized');
      const width = enemyLine.getBoundingClientRect().width;
      const height = enemyLine.getBoundingClientRect().height;
      gear.style.setProperty('--pull-x', (0.145 - target.x) * width + 'px');
      gear.style.setProperty('--pull-y', -height * 0.36 + 'px');
    }
    gear.addEventListener('animationend', () => gear.remove(), { once: true });
    letterLine.append(gear);
  }

  function activateMagnet() {
    window.DanaiwaSession?.effect({ type: 'magnetPulse', duration: 0.7, reduced: reduceMotion.matches });
    if (!environment.headless) {
      const pulse = document.createElement('span');
      pulse.className = 'magnet-pulse';
      pulse.textContent = '🧲';
      pulse.addEventListener('animationend', () => pulse.remove(), { once: true });
      letterLine.append(pulse);
    }
    for (const foe of foes) {
      if (foe.armor <= 0 || !['bucket', 'gate'].includes(foe.rank.gear)) continue;
      if (foe.x + foe.spriteLeftEdge * spriteToLaneWidth >= 1) continue;
      dropArmor(foe, true);
      foe.hp -= foe.armor;
      foe.armor = 0;
      setSprite(foe, foe.rank.brokenSprite);
    }
  }

  function resolveDamage(target, amount, impactX) {
    const dealt = Math.min(amount, target.hp);
    target.hp -= dealt;
    if (target.armor > 0) {
      target.armor = Math.max(0, target.armor - dealt);
      if (target.armor === 0) {
        if (target.rank.gear) dropArmor(target);
        if (target.hp > 0) {
          setSprite(target, target.rank.brokenSprite);
          target.speed *= target.rank.rush ?? 1;
        }
      }
    }
    if (target.hp === 0) {
      defeatFoe(target);
    }
    showImpact(dealt, impactX);
  }

  function defeatFoe(target) {
    target.node.remove();
    foes.splice(foes.indexOf(target), 1);
    boardControls.awardScore(target.rank.points, 1);
  }

  function launchCart() {
    const cart = parkedCart;
    parkedCart = null;
    cart.node.classList.add('cart-moving');
    movingCarts.push(cart);
  }

  function deployCart() {
    if (parkedCart) launchCart();
    const node = document.createElement('span');
    node.className = 'defense-cart';
    for (const part of ['cart-handle', 'cart-basket', 'cart-wheel cart-wheel-left', 'cart-wheel cart-wheel-right']) {
      const piece = document.createElement('span');
      piece.className = part;
      node.append(piece);
    }
    node.style.left = cartHome * 100 + '%';
    cartLine.append(node);
    parkedCart = { id: nextActorId++, x: cartHome, node };
  }

  function updateCarts(dt) {
    if (parkedCart && foes.some((foe) => foe.x <= defenseLine)) {
      launchCart();
      announcement.textContent = '敌军触及防线，小推车出动';
    }
    if (!movingCarts.length) return;
    movingCarts = movingCarts.filter((cart) => {
      const halfWidth = cartWidthRatio / 2;
      const left = cart.x - halfWidth;
      cart.x += cartSpeed * dt;
      cart.node.style.left = cart.x * 100 + '%';
      const right = cart.x + halfWidth;
      for (const foe of foes.slice()) {
        const foeLeft = foe.x + foe.spriteLeftEdge * spriteToLaneWidth;
        const foeRight = foe.x + foe.spriteRightEdge * spriteToLaneWidth;
        if (foeLeft >= 1 || foeRight < left || foeLeft > right) continue;
        if (foe.armor > 0 && foe.rank.gear) dropArmor(foe);
        window.DanaiwaSession?.effect({ type: 'cartHit', x: Math.min(0.98, foe.x), duration: reduceMotion.matches ? 0.2 : 0.25, reduced: reduceMotion.matches });
        if (!environment.headless) {
          const hit = document.createElement('span');
          hit.className = 'cart-hit';
          hit.style.left = Math.min(0.98, foe.x) * 100 + '%';
          hit.addEventListener('animationend', () => hit.remove(), { once: true });
          cartLine.append(hit);
        }
        defeatFoe(foe);
      }
      if (cart.x - halfWidth <= 1) return true;
      cart.node.remove();
      return false;
    });
  }

  function updateLetters(dt) {
    const inFlight = letters.length;
    for (let i = 0; i < inFlight; i++) {
      const letter = letters.shift();
      letter.x += letterSpeed * dt;
      let target;
      let contact = 1;
      for (const foe of foes) {
        const edge = Math.max(defenseLine, foe.x + foe.spriteLeftEdge * spriteToLaneWidth);
        if (edge < contact) {
          target = foe;
          contact = edge;
        }
      }
      if (letter.x >= contact) {
        if (target) {
          deflectLetter(letter.node, contact);
          resolveDamage(target, letter.damage, contact);
        } else {
          letter.node.remove();
        }
      } else {
        letter.node.style.left = letter.x * 100 + '%';
        letters.push(letter);
      }
    }
  }

  function update(dt, balls) {
    if (!started) return;
    clock += dt;
    updatePowers(dt, balls);
    updateShockwaves(dt);
    moveFoes(dt);
    if (spawned < spawnCount) {
      untilSpawn -= dt;
      while (spawned < spawnCount && untilSpawn <= 0) {
        spawnFoe();
      }
    }
    updateLetters(dt);
    updateShots(dt);
    updateCarts(dt);

    const lead = frontFoe();
    setFrontWarning(lead?.x <= warningLine);
    if (lead?.x <= defenseLine) {
      breach = true;
      boardControls.gameOver();
    } else if (!foes.length && spawned === spawnCount) {
      beginWave(wave + 1, 0.8);
    }
  }

  function onDrop() {
    if (started) {
      const interval = Math.min(clock - lastDropAt, cadenceIntervalLimit);
      averageDropInterval += (interval - averageDropInterval) * 0.4;
    }
    lastDropAt = clock;
    if (started) return;
    started = true;
    boardHint.hidden = true;
    spawnFoe();
  }

  function launchLetter(amount) {
    window.DanaiwaSession?.effect({ type: 'flash', x: muzzle, duration: reduceMotion.matches ? 0.2 : 0.19, reduced: reduceMotion.matches });
    shotFlashUntil = clock + 0.19;
    if (!environment.headless) {
      const flash = document.createElement('span');
      flash.className = 'shot-flash';
      flash.style.left = muzzle * 100 + '%';
      flash.addEventListener('animationend', () => flash.remove(), { once: true });
      letterLine.append(flash);
    }

    const node = document.createElement('span');
    node.className = 'flying-letter';
    node.style.left = muzzle * 100 + '%';
    const paper = document.createElement('span');
    paper.className = 'letter-paper';
    node.append(paper);
    letterLine.append(node);
    letters.push({ x: muzzle, damage: amount, node });
  }

  function sendLetter(amount, x, y) {
    sparks.push({
      x, y, amount, elapsed: 0,
      duration: reduceMotion.matches ? 0.12 : sparkDuration,
      shots: clock < doubleUntil ? 2 : 1
    });
  }

  function updateShots(dt) {
    sparks = sparks.filter((spark) => {
      spark.elapsed += dt;
      if (spark.elapsed < spark.duration) return true;
      for (let i = 0; i < spark.shots; i++) queuedShots.push(spark.amount);
      return false;
    });
    if (queuedShots.length && clock >= nextShotAt) {
      launchLetter(queuedShots.shift());
      releaseUntil = clock + releaseDuration;
      nextShotAt = clock + shotInterval;
    }
    const windingUp = queuedShots.length || sparks.some((spark) => spark.duration - spark.elapsed <= 0.08);
    const pose = clock < releaseUntil ? 'release' : windingUp ? 'windup' : 'idle';
    if (laneHero.dataset.pose !== pose) laneHero.dataset.pose = pose;
  }

  function scheduleMarks() {
    nextMarkAt = clock + 6 + Math.random() * 5;
  }

  function clearTarget(balls, flight) {
    let largest = null;
    for (const ball of balls) {
      if (ball.dead || (largest && ball.r <= largest.r)) continue;
      if (flights.some((other) => other !== flight && other.target === ball)) continue;
      largest = ball;
    }
    return largest;
  }

  function rollDropTier() {
    const count = boardControls.tierCount;
    const tier = Math.floor(Math.random() * (randomTier < 0 ? count : count - 1));
    randomTier = randomTier >= 0 && tier >= randomTier ? tier + 1 : tier;
    nextRandomAt = clock + randomInterval;
  }

  function showCharges() {
    randomCount.hidden = !randomDrops;
    randomCount.textContent = '⚄' + (randomDrops > 1 ? '×' + randomDrops : '');
    heavyCount.hidden = !heavyDrops;
    heavyCount.textContent = '⬇' + (heavyDrops > 1 ? '×' + heavyDrops : '');
  }

  function dropTier(baseTier) {
    return randomDrops ? randomTier : baseTier;
  }

  function consumeDrop() {
    if (!randomDrops && !heavyDrops) return false;
    const heavy = heavyDrops > 0;
    if (heavy) heavyDrops--;
    if (randomDrops > 0) {
      randomDrops--;
      if (randomDrops) rollDropTier();
      else randomTier = -1;
    }
    showCharges();
    return heavy;
  }

  function updateFlights(dt, balls) {
    flights = flights.filter((flight) => {
      const { power, duration } = flight;
      const clearing = power.id === 'clear';
      if (clearing && flight.elapsed < duration) {
        if (!flight.target || flight.target.dead || !balls.includes(flight.target)) {
          flight.target = clearTarget(balls, flight);
        }
        if (flight.target) {
          flight.goalX = flight.target.x;
          flight.goalY = flight.target.y;
        }
      }
      flight.elapsed += dt;
      if (flight.elapsed < duration) return true;
      if (clearing) {
        if (flight.elapsed < duration + flight.popDuration) return true;
        if (boardControls.clearBall(flight.target)) announcement.textContent = '已清除最大的一只奶蛙';
      } else {
        if (power.id === 'double') doubleUntil = Math.max(doubleUntil, clock) + powerDuration;
        else if (power.id === 'slow') slowUntil = Math.max(slowUntil, clock) + powerDuration;
        else if (power.id === 'random') {
          randomDrops++;
          if (randomDrops === 1) rollDropTier();
          showCharges();
        } else if (power.id === 'heavy') {
          heavyDrops++;
          showCharges();
        } else if (power.id === 'cart') {
          deployCart();
        }
        announcement.textContent = '已触发' + power.name;
      }
      return false;
    });
  }

  function updateCountdown(node, until, symbol) {
    const seconds = Math.ceil(until - clock);
    node.hidden = seconds <= 0;
    const text = seconds > 0 ? symbol + ' ' + seconds + 's' : '';
    if (node.textContent !== text) node.textContent = text;
  }

  function updatePowers(dt, balls) {
    updateFlights(dt, balls);
    if (randomDrops && clock >= nextRandomAt) rollDropTier();
    if (marks.size) {
      if (clock >= markExpires) marks.clear();
      else {
        for (const ball of marks.keys()) {
          if (ball.dead || !balls.includes(ball)) marks.delete(ball);
        }
      }
      if (!marks.size) scheduleMarks();
    }
    if (!marks.size && clock >= nextMarkAt) {
      const live = balls.filter((ball) => !ball.dead);
      const candidates = live.filter((ball) => ball.landed);
      const count = Math.min(candidates.length, Math.max(1, Math.round(live.length / 5)));
      if (count) {
        for (let i = 0; i < count; i++) {
          const index = Math.floor(Math.random() * candidates.length);
          const [ball] = candidates.splice(index, 1);
          marks.set(ball, powers[Math.floor(Math.random() * powers.length)]);
        }
        markExpires = clock + markDuration;
        announcement.textContent = count + ' 个道具出现，12 秒内合成带标记的角色';
      } else {
        nextMarkAt = clock + 0.4;
      }
    }

    updateCountdown(doubleCount, doubleUntil, '×2');
    updateCountdown(slowCount, slowUntil, '◷');
  }

  function onMerge(a, b) {
    const activated = [];
    let typeCleared = false;
    for (const ball of [a, b]) {
      const power = marks.get(ball);
      if (!power) continue;
      marks.delete(ball);
      if (power.id === 'magnet') {
        activateMagnet();
      } else if (power.id === 'shock') {
        shockwaves.push({ elapsed: 0, struck: new Set() });
      } else if (power.id === 'typeClear') {
        if (!typeCleared) {
          boardControls.clearType(ball.tier, (a.x + b.x) / 2, (a.y + b.y) / 2);
          typeCleared = true;
        }
      } else {
        flights.push({
          power, x: ball.x, y: ball.y, goalX: ball.x, goalY: ball.y, target: null, elapsed: 0,
          duration: reduceMotion.matches ? 0.12 : 0.72,
          popDuration: reduceMotion.matches ? 0.06 : 0.20
        });
      }
      activated.push(power.name);
    }
    if (!activated.length) return;
    if (!marks.size) scheduleMarks();
    announcement.textContent = '已获得' + activated.join('、');
  }

  function markColor(ball) {
    return marks.get(ball)?.color;
  }

  function drawIcon(ctx, power) {
    ctx.beginPath();
    if (power.id === 'double') {
      ctx.roundRect(-7, -2, 11, 8, 1.4);
      ctx.moveTo(-6, -1);
      ctx.lineTo(-1.5, 2.5);
      ctx.lineTo(3, -1);
      ctx.moveTo(-3, -5);
      ctx.lineTo(6.5, -5);
      ctx.lineTo(6.5, 2);
    } else if (power.id === 'clear') {
      ctx.moveTo(-5, -5);
      ctx.lineTo(5, 5);
      ctx.moveTo(5, -5);
      ctx.lineTo(-5, 5);
    } else if (power.id === 'slow') {
      ctx.arc(0, 0, 6, 0, Math.PI * 2);
      ctx.moveTo(0, -3.5);
      ctx.lineTo(0, 0);
      ctx.lineTo(3, 1.5);
    } else if (power.id === 'random') {
      ctx.roundRect(-6, -6, 12, 12, 2);
      for (const [x, y] of [[-3, -3], [3, -3], [0, 0], [-3, 3], [3, 3]]) {
        ctx.moveTo(x + 0.55, y);
        ctx.arc(x, y, 0.55, 0, Math.PI * 2);
      }
    } else if (power.id === 'shock') {
      ctx.arc(0, 0, 6, 0, Math.PI * 2);
      ctx.moveTo(2.3, 0);
      ctx.arc(0, 0, 2.3, 0, Math.PI * 2);
    } else if (power.id === 'cart') {
      ctx.moveTo(-7, -5);
      ctx.lineTo(-4, -5);
      ctx.lineTo(-2.5, 3);
      ctx.lineTo(5, 3);
      ctx.lineTo(6, -2);
      ctx.lineTo(-3, -2);
      ctx.moveTo(-0.5, 6);
      ctx.arc(-1.5, 6, 1, 0, Math.PI * 2);
      ctx.moveTo(5.5, 6);
      ctx.arc(4.5, 6, 1, 0, Math.PI * 2);
    } else if (power.id === 'magnet') {
      ctx.moveTo(-6, -6);
      ctx.lineTo(-6, 1);
      ctx.arc(0, 1, 6, Math.PI, 0, true);
      ctx.lineTo(6, -6);
      ctx.moveTo(-6, -2);
      ctx.lineTo(-3, -2);
      ctx.moveTo(3, -2);
      ctx.lineTo(6, -2);
    } else if (power.id === 'typeClear') {
      for (const [x, y] of [[-4, -3], [4, -3], [0, 4]]) {
        ctx.moveTo(x + 2.3, y);
        ctx.arc(x, y, 2.3, 0, Math.PI * 2);
      }
      ctx.moveTo(-6, 7);
      ctx.lineTo(6, -7);
    } else {
      ctx.moveTo(0, -6);
      ctx.lineTo(0, 3);
      ctx.moveTo(-4, 0);
      ctx.lineTo(0, 4);
      ctx.lineTo(4, 0);
      ctx.moveTo(-5, 7);
      ctx.lineTo(5, 7);
    }
    ctx.stroke();
  }

  function drawBadge(ctx, power, radius, fraction) {
    ctx.fillStyle = power.color;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fffaf1';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, radius - 1.4, -Math.PI / 2, (fraction * 2 - 0.5) * Math.PI);
    ctx.stroke();
    drawIcon(ctx, power);
  }

  function drawProps(ctx) {
    if (!marks.size) return;
    const fraction = Math.max(0, (markExpires - clock) / markDuration);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [ball, power] of marks) {
      if (ball.dead) continue;
      const radius = Math.max(10.5, Math.min(15, ball.r * 0.24));
      ctx.save();
      ctx.translate(ball.x, ball.y);
      const scale = popScale(ball);
      ctx.scale(scale, scale);
      drawBadge(ctx, power, radius, fraction);
      ctx.restore();
    }
    ctx.restore();
  }

  function shockwaveRadius(elapsed) {
    const t = Math.min(1, elapsed / shockwave.duration);
    return shockwave.radius * (1 - (1 - t) ** 1.8);
  }

  function updateShockwaves(dt) {
    shockwaves = shockwaves.filter((wave) => {
      wave.elapsed += dt;
      boardControls.applyShockwave(shockwave.x, shockwave.y, shockwaveRadius(wave.elapsed), shockwave.radius, wave.struck);
      return wave.elapsed < shockwave.duration;
    });
  }

  function drawShockwaves(ctx, waves = shockwaves) {
    if (!waves.length) return;
    const { x, y, radius: reach, duration } = shockwave;
    const reduced = reduceMotion.matches;
    for (const wave of waves) {
      const fade = Math.max(0, 1 - wave.elapsed / duration);
      const radius = reduced ? reach : Math.max(9, shockwaveRadius(wave.elapsed));
      ctx.save();
      ctx.translate(x, y);
      ctx.globalAlpha = fade * 0.83;
      ctx.strokeStyle = '#d27017';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#fff8ce';
      ctx.lineWidth = 3;
      ctx.stroke();
      if (!reduced) {
        ctx.globalAlpha = fade * 0.46;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(0, 0, radius * 0.72, 0, Math.PI * 2);
        for (let i = 0; i < 12; i++) {
          const angle = i * Math.PI / 6;
          const dx = Math.cos(angle);
          const dy = Math.sin(angle);
          ctx.moveTo(dx * (radius + 3), dy * (radius + 3));
          ctx.lineTo(dx * (radius + 7), dy * (radius + 7));
        }
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function popScale(ball) {
    const flight = flights.find((item) => item.target === ball && item.elapsed >= item.duration);
    if (!flight || reduceMotion.matches) return 1;
    const t = Math.min(1, (flight.elapsed - flight.duration) / flight.popDuration);
    return t < 0.34 ? 1 + t * 0.65 : Math.max(0.02, 1.221 * (1 - (t - 0.34) / 0.66));
  }

  function arcPoint(start, end, bend, t) {
    return {
      x: start.x + (end.x - start.x) * t,
      y: start.y + (end.y - start.y) * t + 4 * bend * t * (1 - t)
    };
  }

  function sparkDistanceMap(spark, dx, dy, bend) {
    const cached = spark.distanceMap;
    if (cached && cached.dx === dx && cached.dy === dy && cached.bend === bend) return cached.lengths;

    // Sample the curve so acceleration is based on distance, even on steep arcs.
    const samples = 20;
    const lengths = [0];
    let previousY = 0;
    for (let i = 1; i <= samples; i++) {
      const t = i / samples;
      const y = dy * t + 4 * bend * t * (1 - t);
      lengths.push(lengths[i - 1] + Math.hypot(dx / samples, y - previousY));
      previousY = y;
    }
    spark.distanceMap = { dx, dy, bend, lengths };
    return lengths;
  }

  function sparkArcTime(lengths, elapsed) {
    const distanceFraction = elapsed * (0.18 + 0.82 * elapsed);
    const last = lengths.length - 1;
    if (!lengths[last]) return distanceFraction;
    const distance = distanceFraction * lengths[last];
    let i = 1;
    while (i < last && lengths[i] < distance) i++;
    const span = lengths[i] - lengths[i - 1];
    return (i - 1 + (span ? (distance - lengths[i - 1]) / span : 0)) / last;
  }

  function drawSpark(ctx, spark, start, hand) {
    const dx = hand.x - start.x;
    const dy = hand.y - start.y;
    const reduced = reduceMotion.matches;
    const bend = reduced ? 0 : -Math.max(0, Math.min(88, Math.hypot(dx, dy) * 0.23, (start.y + hand.y) / 2 - 12));
    const lengths = sparkDistanceMap(spark, dx, dy, bend);
    const elapsed = spark.elapsed / spark.duration;
    const positionAt = (time) => arcPoint(start, hand, bend, sparkArcTime(lengths, time));
    const position = positionAt(elapsed);

    ctx.save();
    if (!reduced && elapsed > 0) {
      const segments = 10;
      const tailStart = Math.max(0, elapsed - 0.14);
      let previous = positionAt(tailStart);
      for (let i = 1; i <= segments; i++) {
        const fraction = i / segments;
        const next = positionAt(tailStart + (elapsed - tailStart) * fraction);
        ctx.beginPath();
        ctx.moveTo(previous.x, previous.y);
        ctx.lineTo(next.x, next.y);
        ctx.strokeStyle = '#cd9e76';
        ctx.lineWidth = 1.4 + fraction * 3;
        ctx.globalAlpha = 0.33 * fraction;
        ctx.stroke();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 0.7 + fraction * 2.6;
        ctx.globalAlpha = 0.82 * fraction * fraction;
        ctx.stroke();
        previous = next;
      }
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#c69d78';
    ctx.lineWidth = 1;
    ctx.shadowColor = '#fff6d6';
    ctx.shadowBlur = 7;
    ctx.beginPath();
    ctx.arc(position.x, position.y, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawFlights(boardWidth, boardHeight) {
    if (!flights.length && !sparks.length) {
      flightLayer.hidden = true;
      return;
    }
    flightLayer.hidden = false;
    const width = flightLayer.clientWidth;
    const height = flightLayer.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (flightLayer.width !== pixelWidth || flightLayer.height !== pixelHeight) {
      flightLayer.width = pixelWidth;
      flightLayer.height = pixelHeight;
    }
    const ctx = flightContext;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const board = boardCanvas.getBoundingClientRect();
    const hero = heroPowers.getBoundingClientRect();
    const drop = dropPowers.getBoundingClientRect();
    const point = (x, y) => ({
      x: board.left + x * board.width / boardWidth,
      y: board.top + y * board.height / boardHeight
    });

    for (const flight of flights) {
      const { power, target, elapsed, duration, popDuration } = flight;
      const clearing = power.id === 'clear';
      const start = point(flight.x, flight.y);
      const anchor = power.id === 'random' || power.id === 'heavy' ? drop : hero;
      const end = clearing ? point(target?.x ?? flight.goalX, target?.y ?? flight.goalY)
        : { x: anchor.left + anchor.width / 2, y: anchor.top + anchor.height / 2 };
      if (elapsed >= duration) {
        const t = (elapsed - duration) / popDuration;
        ctx.save();
        ctx.globalAlpha = 1 - t;
        ctx.strokeStyle = power.color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(end.x, end.y, 9 + 25 * t, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      const t = elapsed / duration;
      const distance = Math.hypot(end.x - start.x, end.y - start.y);
      const bend = reduceMotion.matches ? 0 : Math.max(12, Math.min(110, distance * 0.24, height - (start.y + end.y) / 2 - 20));
      const position = arcPoint(start, end, bend, t);
      ctx.save();
      if (!reduceMotion.matches) {
        ctx.fillStyle = power.color;
        for (let i = 4; i >= 1; i--) {
          const trailTime = t - i * 0.035;
          if (trailTime < 0) continue;
          const trail = arcPoint(start, end, bend, trailTime);
          ctx.globalAlpha = 0.32 - i * 0.055;
          ctx.beginPath();
          ctx.arc(trail.x, trail.y, 6 - i, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      ctx.translate(position.x, position.y);
      drawBadge(ctx, power, 12, 1);
      ctx.restore();
    }

    if (sparks.length) {
      const caster = laneHero.getBoundingClientRect();
      const hand = { x: caster.left + caster.width * 0.67, y: caster.top + caster.height * 0.53 };
      for (const spark of sparks) {
        drawSpark(ctx, spark, point(spark.x, spark.y), hand);
      }
    }
  }

  function reset() {
    started = false;
    breach = false;
    clock = 0;
    lastDropAt = 0;
    averageDropInterval = neutralDropInterval;
    cadenceSpeed = 1;
    nextMarkAt = 7 + Math.random() * 4;
    marks.clear();
    markExpires = 0;
    doubleUntil = 0;
    slowUntil = 0;
    randomDrops = 0;
    heavyDrops = 0;
    randomTier = -1;
    nextRandomAt = 0;
    flights = [];
    shockwaves = [];
    parkedCart = null;
    movingCarts = [];
    cartLine.replaceChildren();
    flightLayer.hidden = true;
    updateCountdown(doubleCount, 0, '×2');
    updateCountdown(slowCount, 0, '◷');
    showCharges();
    announcement.textContent = '';
    foes = [];
    nextActorId = 0;
    shotFlashUntil = 0;
    letters = [];
    sparks = [];
    queuedShots = [];
    releaseUntil = 0;
    nextShotAt = 0;
    laneHero.dataset.pose = 'idle';
    enemyLine.replaceChildren();
    letterLine.replaceChildren();
    setFrontWarning(false);
    boardHint.hidden = false;
    beginWave(1, 0);
    measureSprite();
    if (!introShown) {
      introShown = true;
      introDialog.showModal();
    }
  }

  function onEnd() {
    setFrontWarning(false);
    sparks = [];
    queuedShots = [];
    shockwaves = [];
    laneHero.dataset.pose = 'idle';
    el('overTitle').textContent = breach ? '奶家防线失守' : '棋盘失守';
    el('overReason').textContent = breach ? '奶蛙走到了左侧奶家防线。' : '奶家人停在警戒线上方太久。';
    el('restartBtn').focus({ preventScroll: true });
  }

  function drawGrid(ctx, width, height) {
    ctx.save();
    ctx.strokeStyle = '#bf8b5920';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 10; x <= width - 10; x += 25) {
      ctx.moveTo(x, 142);
      ctx.lineTo(x, height - 10);
    }
    for (let y = 142; y < height - 10; y += 25) {
      ctx.moveTo(10, y);
      ctx.lineTo(width - 10, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  function focusBoard() {
    stage.focus({ preventScroll: true });
  }

  function snapshot() {
    return {
      wave,
      pendingTier: randomDrops ? randomTier : null,
      pose: laneHero.dataset.pose,
      spriteRatio: spriteToLaneWidth,
      enemies: foes.map((foe) => ({
        id: foe.id, x: foe.x, sprite: foe.sprite,
        stride: Math.sin(foe.stride), depth: Number.parseFloat(foe.node.style.getPropertyValue('--depth')) || 0
      })),
      letters: letters.map((letter) => ({ x: letter.x })),
      carts: [...movingCarts, ...(parkedCart ? [parkedCart] : [])].map((cart) => ({
        id: cart.id, x: cart.x, moving: cart !== parkedCart
      })),
      marks: [...marks].filter(([ball]) => !ball.dead).map(([ball, power]) => ({
        x: ball.x, y: ball.y, color: power.color, icon: power.id,
        remaining: Math.max(0, (markExpires - clock) / markDuration)
      })),
      powers: [
        clock < doubleUntil ? '×2 ' + Math.ceil(doubleUntil - clock) + 's' : '',
        clock < slowUntil ? '◷ ' + Math.ceil(slowUntil - clock) + 's' : ''
      ].filter(Boolean).join(' · '),
      flash: clock < shotFlashUntil,
      sparks: sparks.map((spark) => ({
        x: spark.x, y: spark.y, elapsed: spark.elapsed, duration: spark.duration
      })),
      shockwaves: shockwaves.map((wave) => ({ elapsed: wave.elapsed })),
      flights: flights.map((flight) => ({
        icon: flight.power.id, x: flight.x, y: flight.y,
        goalX: flight.target?.x ?? flight.goalX, goalY: flight.target?.y ?? flight.goalY,
        elapsed: flight.elapsed, duration: flight.duration, popDuration: flight.popDuration
      }))
    };
  }

  function drawRecordedMark(ctx, mark) {
    const power = powers.find((item) => item.id === mark.icon);
    if (!power) return;
    ctx.save();
    ctx.translate(mark.x, mark.y);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    drawBadge(ctx, power, 12, mark.remaining);
    ctx.restore();
  }

  function drawRecordedFlight(ctx, flight, start, end) {
    const power = powers.find((item) => item.id === flight.icon);
    if (!power) return;
    const t = flight.elapsed / flight.duration;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (t >= 1) {
      const pop = Math.min(1, (flight.elapsed - flight.duration) / flight.popDuration);
      ctx.globalAlpha = 1 - pop;
      ctx.strokeStyle = power.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(end.x, end.y, 9 + 25 * pop, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      const bend = reduceMotion.matches ? 0 : Math.min(70, Math.hypot(end.x - start.x, end.y - start.y) * .24);
      const position = arcPoint(start, end, bend, t);
      ctx.translate(position.x, position.y);
      drawBadge(ctx, power, 12, 1);
    }
    ctx.restore();
  }

  function saveState() {
    const actors = foes.map((foe) => {
      const { node, rank, ...values } = foe;
      return { ...values, rank: roster.indexOf(rank), html: node.outerHTML };
    });
    const cartData = (cart) => cart ? { id: cart.id, x: cart.x, html: cart.node.outerHTML } : null;
    return {
      wave, spawned, spawnCount, untilSpawn, started, breach, clock,
      lastDropAt, averageDropInterval, cadenceSpeed, nextMarkAt, markExpires,
      doubleUntil, slowUntil, randomDrops, heavyDrops, randomTier, nextRandomAt,
      releaseUntil, nextShotAt, nextActorId, shotFlashUntil, spriteToLaneWidth, cartWidthRatio,
      motion: reduceMotion.matches,
      pose: laneHero.dataset.pose,
      foes: actors,
      letters: letters.map((letter) => ({ x: letter.x, damage: letter.damage, html: letter.node.outerHTML })),
      sparks: sparks.map(({ distanceMap, ...values }) => ({ ...values })),
      queuedShots: [...queuedShots],
      marks: [...marks].map(([ball, power]) => [ball.id, power.id]),
      flights: flights.map(({ power, target, ...values }) => ({ ...values, power: power.id, target: target?.id ?? null })),
      shockwaves: shockwaves.map((wave) => ({ elapsed: wave.elapsed, struck: [...wave.struck].map((ball) => ball.id) })),
      parkedCart: cartData(parkedCart),
      movingCarts: movingCarts.map(cartData)
    };
  }

  function restoreState(saved, balls) {
    const data = structuredClone(saved);
    ({
      wave, spawned, spawnCount, untilSpawn, started, breach, clock,
      lastDropAt, averageDropInterval, cadenceSpeed, nextMarkAt, markExpires,
      doubleUntil, slowUntil, randomDrops, heavyDrops, randomTier, nextRandomAt,
      releaseUntil, nextShotAt, nextActorId, shotFlashUntil, spriteToLaneWidth, cartWidthRatio
    } = data);
    if (environment.motion) environment.motion.matches = data.motion;
    const byId = new Map(balls.map((ball) => [ball.id, ball]));
    const reference = (id) => {
      if (id === null) return null;
      if (!byId.has(id)) byId.set(id, { id, dead: true });
      return byId.get(id);
    };
    const powerById = new Map(powers.map((power) => [power.id, power]));
    const nodeFrom = (html, parent) => {
      const template = document.createElement('template');
      template.innerHTML = html;
      const node = template.content.firstElementChild;
      parent.append(node);
      return node;
    };
    enemyLine.replaceChildren();
    letterLine.replaceChildren();
    cartLine.replaceChildren();
    foes = data.foes.map(({ html, rank, ...values }) => ({
      ...values, rank: roster[rank], node: nodeFrom(html, enemyLine)
    }));
    letters = data.letters.map(({ html, ...values }) => ({
      ...values, node: nodeFrom(html, letterLine)
    }));
    sparks = data.sparks;
    queuedShots = data.queuedShots;
    marks.clear();
    for (const [id, power] of data.marks) {
      if (byId.has(id)) marks.set(byId.get(id), powerById.get(power));
    }
    flights = data.flights.map(({ power, target, ...values }) => ({
      ...values, power: powerById.get(power), target: reference(target)
    }));
    shockwaves = data.shockwaves.map((wave) => ({
      elapsed: wave.elapsed, struck: new Set(wave.struck.map(reference))
    }));
    const restoreCart = ({ html, ...values }) => ({ ...values, node: nodeFrom(html, cartLine) });
    parkedCart = data.parkedCart ? restoreCart(data.parkedCart) : null;
    movingCarts = data.movingCarts.map(restoreCart);
    laneHero.dataset.pose = data.pose;
    waveLabel.textContent = '第 ' + wave + ' 波';
    introShown = true;
    showCharges();
    updateCountdown(doubleCount, doubleUntil, '×2');
    updateCountdown(slowCount, slowUntil, '◷');
  }

  el('rulesBtn').addEventListener('click', () => rulesDialog.showModal());
  introDialog.addEventListener('close', focusBoard);
  rulesDialog.addEventListener('close', focusBoard);
  el('resetBtn').addEventListener('click', () => rulesDialog.close());
  if (window.ResizeObserver) new ResizeObserver(measureSprite).observe(enemyLine);
  else window.addEventListener('resize', measureSprite);
  el('restartBtn').addEventListener('click', focusBoard);

  window.DanaiwaEndless = {
    assetBase, paused: isPaused, reset, onEnd, onDrop, onMerge, sendLetter, update, drawGrid, drawProps, markColor,
    drawFlights, drawShockwaves, popScale, dropTier, consumeDrop, snapshot, drawRecordedMark, drawRecordedFlight,
    drawRecordedSpark: drawSpark, save: saveState, restore: restoreState,
    geometryKey: () => [spriteToLaneWidth, cartWidthRatio, reduceMotion.matches].join('/'),
    connect(controls) { boardControls = controls; }
  };
  return window.DanaiwaEndless;
}
createNaiwaEndless(globalThis.DanaiwaRuntime?.environment);
