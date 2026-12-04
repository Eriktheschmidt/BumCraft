// Eastside Syndicate Enemy AI — harvests Cash & Scrap, trains troops, defends turf, and launches waves!

export class EnemyAI {
  constructor(world) {
    this.world = world;
    this.thinkTimer = 2.0;
    this.waveTimer = 55; // First probing attack at ~55s
    this.waveCount = 0;
  }

  update(dt) {
    if (this.world.gameOver) return;
    this.thinkTimer -= dt;
    this.waveTimer -= dt;

    if (this.thinkTimer <= 0) {
      this.thinkTimer = 2.6;
      this.think();
    }

    if (this.waveTimer <= 0) {
      this.waveCount++;
      this.waveTimer = Math.max(38, 65 - this.waveCount * 4);
      this.launchAttackWave();
    }
  }

  think() {
    const w = this.world;
    const res = w.resources.ENEMY;
    // Slight steady income trickle so AI stays lively even if mine slows
    res.gold += 8;
    res.lumber += 4;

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
    if (hq && workers.length < 4 && hq.queue.length === 0) {
      w.queueTraining(hq, 'rival_hustler');
    }

    // Train Rogue Molemen & Back-Alley Punks at Syndicate Den
    const bar = enemyBldgs.find((b) => b.typeId === 'rival_bar');
    if (bar && bar.queue.length < 2 && army.length < 14) {
      const choice = Math.random() < 0.62 ? 'rival_moleman' : 'rival_drifter';
      w.queueTraining(bar, choice);
    }

    // Enemy Hero Big Tony casts Knockout Toss if fighting nearby!
    const boss = army.find((u) => u.type.isHero);
    if (boss && boss.spellCooldowns.power_strike <= 0 && boss.mana >= 70) {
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

    const playerBldgs = w.buildings.filter((b) => b.alive && b.faction === 'PLAYER');
    if (playerBldgs.length === 0) return;
    const targetBldg = playerBldgs[Math.floor(Math.random() * playerBldgs.length)];

    // Send ~75% of army on an attack-move push!
    const attackers = army.slice(0, Math.max(3, Math.ceil(army.length * 0.75)));
    for (const unit of attackers) {
      w.orderUnit(unit, { type: 'attackMove', x: targetBldg.x, z: targetBldg.z });
    }
  }
}
