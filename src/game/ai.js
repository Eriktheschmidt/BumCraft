// Eastside Syndicate Enemy AI — harvests Cash & Scrap, trains troops, defends turf, and launches waves!
// Supports 3 AI Difficulties: 'easy' (Chill), 'normal' (Street Smart), 'hard' (Rival Boss)

const AI_PRESETS = {
  easy: {
    label: 'Easy (Chill)',
    thinkInterval: 3.6,
    firstWave: 82,
    waveBase: 86,
    waveMin: 56,
    goldTrickle: 4,
    lumberTrickle: 2,
    maxWorkers: 3,
    maxArmy: 9,
    waveFraction: 0.55,
    heroCastChance: 0.45,
  },
  normal: {
    label: 'Normal (Street Smart)',
    thinkInterval: 2.5,
    firstWave: 55,
    waveBase: 65,
    waveMin: 38,
    goldTrickle: 9,
    lumberTrickle: 5,
    maxWorkers: 4,
    maxArmy: 14,
    waveFraction: 0.75,
    heroCastChance: 0.85,
  },
  hard: {
    label: 'Hard (Rival Boss)',
    thinkInterval: 1.65,
    firstWave: 38,
    waveBase: 46,
    waveMin: 26,
    goldTrickle: 18,
    lumberTrickle: 10,
    maxWorkers: 5,
    maxArmy: 20,
    waveFraction: 0.88,
    heroCastChance: 1.0,
  },
};

export class EnemyAI {
  constructor(world, difficulty = 'normal') {
    this.world = world;
    this.difficulty = AI_PRESETS[difficulty] ? difficulty : 'normal';
    this.cfg = AI_PRESETS[this.difficulty];
    this.thinkTimer = 2.0;
    this.waveTimer = this.cfg.firstWave;
    this.waveCount = 0;

    if (this.difficulty === 'hard') {
      this.world.resources.ENEMY.gold += 220;
      this.world.resources.ENEMY.lumber += 90;
    }
  }

  update(dt) {
    if (this.world.gameOver) return;
    this.thinkTimer -= dt;
    this.waveTimer -= dt;

    if (this.thinkTimer <= 0) {
      this.thinkTimer = this.cfg.thinkInterval;
      this.think();
    }

    if (this.waveTimer <= 0) {
      this.waveCount++;
      this.waveTimer = Math.max(this.cfg.waveMin, this.cfg.waveBase - this.waveCount * 4);
      this.launchAttackWave();
    }
  }

  think() {
    const w = this.world;
    const res = w.resources.ENEMY;
    // Steady income trickle scaled by AI difficulty
    res.gold += this.cfg.goldTrickle;
    res.lumber += this.cfg.lumberTrickle;

    const enemyBldgs = w.buildings.filter((b) => b.alive && b.faction === 'ENEMY' && b.constructed);
    const enemyUnits = w.units.filter((u) => u.alive && u.faction === 'ENEMY');
    const workers = enemyUnits.filter((u) => u.type.isWorker);
    const army = enemyUnits.filter((u) => !u.type.isWorker);

    // Send idle workers back to harvest
    for (const wk of workers) {
      if (!wk.order) {
        const mine = w.findNearestGoldMine(wk.x, wk.z);
        if (mine && Math.random() > 0.3) {
          w.orderUnit(wk, { type: 'gatherGold', target: mine });
        } else {
          const tree = w.findNearestTree(wk.x, wk.z);
          if (tree) w.orderUnit(wk, { type: 'gatherLumber', target: tree });
        }
      }
    }

    // Train replacement workers
    const hq = enemyBldgs.find((b) => b.typeId === 'rival_hq');
    if (hq && workers.length < this.cfg.maxWorkers && hq.queue.length === 0) {
      w.queueTraining(hq, 'rival_hustler');
    }

    // Train Rogue Molemen & Back-Alley Punks at Syndicate Den
    const bar = enemyBldgs.find((b) => b.typeId === 'rival_bar');
    if (bar && bar.queue.length < (this.difficulty === 'hard' ? 3 : 2) && army.length < this.cfg.maxArmy) {
      const choice = Math.random() < 0.62 ? 'rival_moleman' : 'rival_drifter';
      w.queueTraining(bar, choice);
    }

    // Enemy Hero Big Tony casts Knockout Toss if fighting nearby!
    const boss = army.find((u) => u.type.isHero);
    if (boss && boss.spellCooldowns.power_strike <= 0 && boss.mana >= 70 && Math.random() <= this.cfg.heroCastChance) {
      if (!boss.spellLevels.power_strike) boss.spellLevels.power_strike = 1;
      const target = w.findNearestEnemy(boss.x, boss.z, 'ENEMY', 14);
      if (target && target.kind === 'unit') {
        w.castHeroSpell(boss, 'power_strike', target);
      }
    }

    // Defend base if player attacks near Syndicate HQ
    if (hq) {
      const intruder = w.findNearestEnemy(hq.x, hq.z, 'ENEMY', 24);
      if (intruder) {
        for (const soldier of army) {
          if (!soldier.order || soldier.order.type === 'move') {
            w.orderUnit(soldier, { type: 'attackMove', x: intruder.x, z: intruder.z });
          }
        }
      }
    }
  }

  launchAttackWave() {
    const w = this.world;
    const army = w.units.filter((u) => u.alive && u.faction === 'ENEMY' && !u.type.isWorker);
    if (army.length < 3) return;

    const mainPlayerBldgs = w.buildings.filter((b) => b.alive && b.faction === 'PLAYER' && !b.type?.isWall);
    const playerBldgs =
      mainPlayerBldgs.length > 0
        ? mainPlayerBldgs
        : w.buildings.filter((b) => b.alive && b.faction === 'PLAYER');
    const playerUnits = w.units.filter((u) => u.alive && u.faction === 'PLAYER');
    if (playerBldgs.length === 0 && playerUnits.length === 0) return;
    const targetEntity =
      playerBldgs.length > 0
        ? playerBldgs[Math.floor(Math.random() * playerBldgs.length)]
        : playerUnits[Math.floor(Math.random() * playerUnits.length)];

    // Send scaled fraction of army on an attack-move push!
    const attackers = army.slice(0, Math.max(3, Math.ceil(army.length * this.cfg.waveFraction)));
    for (const unit of attackers) {
      w.orderUnit(unit, { type: 'attackMove', x: targetEntity.x, z: targetEntity.z });
    }
  }
}
