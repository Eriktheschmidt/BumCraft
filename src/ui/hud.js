import {
  BUILDING_TYPES,
  HERO_IDS,
  HERO_SPELLS,
  KONBINI_THEMES,
  MAP_SIZE,
  MAPS,
  UNIT_TYPES,
  UPGRADES,
  XP_THRESHOLDS,
} from '../data/roster.js?v=16';
import { sound } from '../engine/audio.js?v=21';

// Classic Warcraft III Bottom HUD, Interactive Minimap, 3x4 Command Card, Hero Inventory & Map/Hero Picker
export class HUDController {
  constructor(world, cameraCtrl, input, onStartMatch) {
    this.world = world;
    this.cameraCtrl = cameraCtrl;
    this.input = input;
    this.onStartMatch = onStartMatch;
    this.dirty = true;
    this.lastRenderTime = 0;
    this.lastCmdSignature = '';
    this.lastInvSignature = '';
    this.lastRailSignature = '';
    this.lastCgSignature = '';

    this.selectedMapId = 'monrovia';
    this.selectedHeroId = 'jason_schmidt';

    this.minimapCanvas = document.getElementById('minimap-canvas');
    this.minimapCtx = this.minimapCanvas.getContext('2d');
    this.tooltipEl = document.getElementById('hud-tooltip');
    this.minimapDragging = false;

    this.bindUIEvents();
  }

  setWorld(world) {
    this.world = world;
    this.dirty = true;
    this.lastCmdSignature = '';
    this.lastInvSignature = '';
    this.lastCgSignature = '';
  }

  markDirty() {
    this.dirty = true;
  }

  bindUIEvents() {
    // Minimap Left-Click/Drag Pan + Right-Click Order!
    const mapToWorld = (e) => {
      const rect = this.minimapCanvas.getBoundingClientRect();
      const u = (e.clientX - rect.left) / rect.width;
      const v = (e.clientY - rect.top) / rect.height;
      return {
        x: (u - 0.5) * MAP_SIZE,
        z: (v - 0.5) * MAP_SIZE,
      };
    };

    this.minimapCanvas.addEventListener('mousedown', (e) => {
      const pt = mapToWorld(e);
      const mine = this.world.localFaction;
      if (e.button === 0) {
        if (this.input.commandMode === 'attackMove' || this.input.commandMode === 'move') {
          const units = this.input.selected.filter((x) => x.kind === 'unit' && x.faction === mine);
          this.input.issueFormationOrder(units, this.input.commandMode, pt.x, pt.z, this.input.shiftPressed);
          this.world.spawnClickMarker(pt.x, pt.z, this.input.commandMode === 'attackMove' ? 0xff4545 : 0x3dff7a);
          this.input.cancelMode();
          sound.order();
        } else {
          this.minimapDragging = true;
          this.cameraCtrl.focusOn(pt.x, pt.z);
        }
      } else if (e.button === 2) {
        const units = this.input.selected.filter((x) => x.kind === 'unit' && x.faction === mine);
        if (units.length > 0) {
          this.input.issueFormationOrder(units, 'move', pt.x, pt.z, this.input.shiftPressed);
          this.world.spawnClickMarker(pt.x, pt.z, 0x3dff7a);
          sound.order();
        }
      }
    });

    // Touch pan & targeted order on Minimap (Phones & Tablets)
    this.minimapCanvas.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        const t = e.touches[0];
        if (!t) return;
        const pt = mapToWorld(t);
        const mine = this.world.localFaction;
        if (this.input.commandMode === 'attackMove' || this.input.commandMode === 'move') {
          const units = this.input.selected.filter((x) => x.kind === 'unit' && x.faction === mine);
          this.input.issueFormationOrder(units, this.input.commandMode, pt.x, pt.z, false);
          this.world.spawnClickMarker(pt.x, pt.z, this.input.commandMode === 'attackMove' ? 0xff4545 : 0x3dff7a);
          this.input.cancelMode();
          sound.order();
          this.markDirty();
        } else {
          this.minimapDragging = true;
          this.cameraCtrl.focusOn(pt.x, pt.z);
        }
      },
      { passive: false }
    );
    this.minimapCanvas.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        if (!this.minimapDragging) return;
        const t = e.touches[0];
        if (t) {
          const pt = mapToWorld(t);
          this.cameraCtrl.focusOn(pt.x, pt.z);
        }
      },
      { passive: false }
    );
    this.minimapCanvas.addEventListener(
      'touchend',
      () => {
        this.minimapDragging = false;
      },
      { passive: true }
    );

    window.addEventListener('mousemove', (e) => {
      if (this.minimapDragging) {
        const pt = mapToWorld(e);
        this.cameraCtrl.focusOn(pt.x, pt.z);
      }
    });
    window.addEventListener('mouseup', () => {
      this.minimapDragging = false;
    });
    this.minimapCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

    // Global Crisp Tactile UI Click-Pop Animation + Pop Sound across all HUD & Modal controls!
    const triggerUiPop = (e) => {
      const btn = e.target.closest('button, .cmd-btn, .rail-btn, .cg-pill, .inv-slot.filled, .map-card, .multi-card');
      if (!btn || btn.disabled || btn.classList.contains('empty')) return;
      btn.classList.remove('ui-pop');
      void btn.offsetWidth;
      btn.classList.add('ui-pop');
      sound.click();
    };
    ['bottom-hud', 'top-bar', 'left-rail', 'control-groups-bar', 'hotkeys-modal'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('pointerdown', triggerUiPop);
    });

    // Top bar controls (null-safe for streamlined minimal HUD)
    const btnHotkeys = document.getElementById('btn-hotkeys');
    if (btnHotkeys) {
      btnHotkeys.addEventListener('click', () => {
        document.getElementById('hotkeys-modal').classList.toggle('hidden');
      });
    }
    const closeHotkeys = document.getElementById('close-hotkeys');
    if (closeHotkeys) {
      closeHotkeys.addEventListener('click', () => {
        document.getElementById('hotkeys-modal').classList.add('hidden');
      });
    }
    const btnMute = document.getElementById('btn-mute');
    if (btnMute) {
      btnMute.addEventListener('click', (e) => {
        sound.muted = !sound.muted;
        e.currentTarget.textContent = sound.muted ? '🔇' : '🔊';
        e.currentTarget.title = sound.muted ? 'Unmute Audio' : 'Mute Audio';
      });
    }
    const btnVoice = document.getElementById('btn-voice');
    if (btnVoice) {
      btnVoice.addEventListener('click', (e) => {
        sound.voiceEnabled = !sound.voiceEnabled;
        e.target.classList.toggle('active', sound.voiceEnabled);
        e.target.textContent = sound.voiceEnabled ? '🗣️ Voices' : '🔇 Voices';
      });
    }
    const btnEdgePan = document.getElementById('btn-edgepan');
    if (btnEdgePan) {
      btnEdgePan.addEventListener('click', (e) => {
        this.cameraCtrl.edgePanEnabled = !this.cameraCtrl.edgePanEnabled;
        e.target.classList.toggle('active', this.cameraCtrl.edgePanEnabled);
      });
    }
    const btnMaps = document.getElementById('btn-maps');
    if (btnMaps) {
      btnMaps.addEventListener('click', () => {
        this.openSetupModal(true);
      });
    }
    document.getElementById('btn-restart')?.addEventListener('click', () => {
      document.getElementById('gameover-modal')?.classList.add('hidden');
      this.openSetupModal(false);
    });

    // Idle worker left-rail click
    document.getElementById('idle-worker-btn').addEventListener('click', () => {
      const mine = this.world.localFaction;
      const idles = this.world.units.filter((u) => u.alive && u.faction === mine && u.type.isWorker && !u.order);
      if (idles.length > 0) {
        const w = idles[this.input.idleWorkerCycle % idles.length];
        this.input.idleWorkerCycle++;
        this.input.setSelection([w]);
        this.cameraCtrl.focusOn(w.x, w.z);
        sound.click();
      }
    });
  }

  openSetupModal(closable = false) {
    if (window.openBumCraftLobby) {
      window.openBumCraftLobby(!closable);
    }
  }

  pushAlert(text, type = 'info') {
    const feed = document.getElementById('alert-feed');
    if (!feed) return;
    const div = document.createElement('div');
    div.className = `alert-msg ${type}`;
    div.textContent = text;
    feed.appendChild(div);
    while (feed.children.length > 2) feed.firstChild.remove();
    const ttl = type === 'build' || type === 'info' ? 1650 : 2500;
    setTimeout(() => {
      div.classList.add('leaving');
      setTimeout(() => div.remove(), 220);
    }, ttl);
  }

  showGameOver(result) {
    const modal = document.getElementById('gameover-modal');
    const title = document.getElementById('gameover-title');
    const desc = document.getElementById('gameover-desc');
    const stats = document.getElementById('gameover-stats');
    title.textContent = result === 'VICTORY' ? '🏆 VICTORY!' : '💀 DEFEAT';
    title.style.color = result === 'VICTORY' ? '#ffd854' : '#ff5959';
    desc.textContent =
      result === 'VICTORY'
        ? `Your Crew conquered ${this.world.mapConfig.name}!`
        : 'The Eastside Syndicate took over the block. Rally and run it back!';
    const mins = Math.floor(this.world.stats.timeElapsed / 60);
    const secs = Math.floor(this.world.stats.timeElapsed % 60).toString().padStart(2, '0');
    stats.innerHTML = `
      <div class="stat-row"><span class="stat-label">Time</span><span class="stat-val">${mins}:${secs}</span></div>
      <div class="stat-row"><span class="stat-label">Enemies Defeated</span><span class="stat-val">${this.world.stats.enemiesDefeated}</span></div>
      <div class="stat-row"><span class="stat-label">Troops Recruited</span><span class="stat-val">${this.world.stats.unitsTrained}</span></div>
      <div class="stat-row"><span class="stat-label">Cash Earned</span><span class="stat-val">$${this.world.stats.cashEarned}</span></div>
    `;
    modal.classList.remove('hidden');
  }

  showTooltip(title, costsHtml, desc) {
    this.tooltipEl.innerHTML = `
      <div class="tt-title">${title}</div>
      ${costsHtml ? `<div class="tt-costs">${costsHtml}</div>` : ''}
      <div class="tt-desc">${desc}</div>
    `;
    this.tooltipEl.classList.remove('hidden');
  }

  hideTooltip() {
    this.tooltipEl.classList.add('hidden');
  }

  // === BUILD THE CLASSIC 3x4 (12-SLOT) COMMAND CARD ===
  getCommandSlots() {
    const slots = new Array(12).fill(null);
    this.input.cleanSelection();
    const mine = this.world.localFaction;
    const primary = this.input.getPrimarySelected();
    if (!primary || primary.faction !== mine) return slots;

    // 1. Building Command Card
    if (primary.kind === 'building') {
      if (!primary.constructed) return slots;

      // Trainable units — use full readable names (e.g. "Can Collector", "Hans Moleman", "The Warthog")
      const unitShortLabels = {
        hustler: 'Can Collector',
        hans_moleman: 'Hans Moleman',
        warthog: 'The Warthog',
        cart_charger: 'Cart Larry',
        cardboard_prophet: 'Prophet',
        alley_medic: 'Social Worker',
        jason_schmidt: 'Jason S.',
        andrew_holcomb: 'Andrew H.',
        matt_kelly: 'Matt K.',
        dan_biggle: 'Dan B.',
        tyler_pitterle: 'Tyler P.',
      };
      const trains = primary.type.trains || [];
      trains.forEach((uid, i) => {
        const u = UNIT_TYPES[uid];
        if (!u) return;
        // In Roommate House, ALL 5 friends are unlocked until you summon your chosen Hero (1-Hero rule!)
        const myRes = this.world.resources[mine];
        const chosen = myRes.chosenHeroId;
        const lockedOtherHero = u.isHero && chosen && uid !== chosen;
        const isFreeFirst = u.isHero && !myRes.heroSummonedOnce;
        const roleBadge = u.isHero
          ? ''
          : u.roleBadge || (u.isHealer ? 'HEAL' : u.isWorker ? '' : u.attackRange > 3 ? 'RANGED' : 'MELEE');
        const roleClass =
          roleBadge === 'MELEE' ? 'role-melee' : roleBadge === 'RANGED' ? 'role-ranged' : roleBadge === 'HEAL' ? 'role-heal' : '';
        const roleTitleSuffix =
          roleBadge === 'MELEE'
            ? ' — ⚔️ Melee'
            : roleBadge === 'RANGED'
            ? ' — 🎯 Ranged'
            : roleBadge === 'HEAL'
            ? ' — 💚 Healer'
            : '';
        slots[i] = {
          icon: u.icon,
          label: unitShortLabels[uid] || u.name,
          hotkey: u.hotkey,
          disabled: lockedOtherHero,
          tooltipTitle: `${u.isHero ? (isFreeFirst ? 'Summon' : 'Revive') : 'Recruit'} ${u.name} (${u.hotkey})${roleTitleSuffix}`,
          costs: isFreeFirst
            ? `⭐ FREE (Pick 1 Hero!) &nbsp;🍕 ${u.foodCost}`
            : `🥫 ${u.goldCost}${u.lumberCost ? ` &nbsp;📰 ${u.lumberCost}` : ''} &nbsp;🍕 ${u.foodCost}`,
          desc: lockedOtherHero
            ? `Only 1 Hero per match! Your Hero this game is ${UNIT_TYPES[chosen].name}.`
            : u.desc,
          action: () => {
            if (this.world.isGuest && this.input.sendNetCmd) {
              this.input.sendNetCmd({ type: 'cmd', action: 'train', bldgId: primary.id, unitType: uid });
            } else {
              this.world.queueTraining(primary, uid);
            }
          },
        };
      });

      // Fence -> Convert to Auto-Opening Gate (G) or Lock/Unlock Gate (L)!
      if (primary.type.isWall) {
        if (!primary.isGate) {
          slots[0] = {
            icon: '🚪',
            label: 'Build Gate',
            hotkey: 'G',
            tooltipTitle: 'Convert Fence to Gate (G)',
            costs: '🥫 25',
            desc: 'Upgrades this Fence section into an auto-opening Chain-Link Gate! Friendly units pass smoothly right through while enemies stay blocked.',
            action: () => {
              if (this.world.isGuest && this.input.sendNetCmd) {
                this.input.sendNetCmd({ type: 'cmd', action: 'convertGate', bldgId: primary.id });
              } else {
                this.world.convertFenceToGate(primary);
              }
            },
          };
        } else {
          slots[0] = {
            icon: primary.gateLocked ? '🔓' : '🔒',
            label: primary.gateLocked ? 'Unlock Gate' : 'Lock Gate',
            hotkey: 'L',
            active: !!primary.gateLocked,
            tooltipTitle: primary.gateLocked ? 'Unlock Gate (L)' : 'Lock Gate Shut (L)',
            costs: '',
            desc: primary.gateLocked
              ? 'Re-enables automatic opening for friendly units.'
              : 'Seals the Gate completely shut so nobody can pass through.',
            action: () => {
              if (this.world.isGuest && this.input.sendNetCmd) {
                this.input.sendNetCmd({ type: 'cmd', action: 'toggleGateLock', bldgId: primary.id });
              } else {
                this.world.toggleGateLock(primary);
              }
            },
          };
        }
      }

      // Upgrades (Pawn Shop -> 6 Funny Homeless Street Upgrades!)
      const upgSlots = [0, 1, 2, 4, 5, 6, 8, 9, 10];
      (primary.type.upgrades || []).forEach((upgId, idx) => {
        const upg = UPGRADES[upgId];
        if (!upg) return;
        const lvl = this.world.getUpgradeLevel ? this.world.getUpgradeLevel(mine, upgId) : 0;
        const queued = primary.queue.some((q) => q.kind === 'upgrade' && q.id === upgId);
        const maxed = lvl >= upg.maxLevel;
        const slotIdx = upgSlots[idx] ?? idx;
        slots[slotIdx] = {
          icon: upg.icon,
          label: maxed ? `${upg.shortLabel || upg.name} MAX` : `${upg.shortLabel || upg.name} ${lvl + 1}`,
          hotkey: upg.hotkey,
          levelBadge: `${lvl}/${upg.maxLevel}`,
          disabled: maxed || queued,
          tooltipTitle: `${upg.name} (${upg.hotkey}) — Lv.${lvl}/${upg.maxLevel}`,
          costs: maxed ? 'MAXED OUT' : `🥫 ${upg.goldCost} &nbsp;📰 ${upg.lumberCost}`,
          desc: upg.desc,
          action: () => {
            if (this.world.isGuest && this.input.sendNetCmd) {
              this.input.sendNetCmd({ type: 'cmd', action: 'upgrade', bldgId: primary.id, upgradeId: upgId });
            } else {
              this.world.queueUpgrade(primary, upgId);
            }
          },
        };
      });

      // Rally Point button (Y) — supports ground, Dumpster (Cans), or Newspaper Stack!
      if (trains.length > 0) {
        slots[11] = {
          icon: '🚩',
          label: 'Rally',
          hotkey: 'Y',
          active: this.input.commandMode === 'rally',
          tooltipTitle: 'Set Rally Point (Y or Right-Click)',
          costs: '',
          desc: 'Right-click (or press Y + left-click) a Dumpster, Newspaper Stack, or ground to direct new units automatically!',
          action: () => this.input.setMode('rally'),
        };
      }
      return slots;
    }

    // 2. Worker Build Submenu (B)
    if (primary.type.isWorker && this.input.commandSubmenu === 'build') {
      const bldgShortLabels = {
        crew_hq: '7-Eleven',
        kfc_taco_bell: 'KFC / Taco',
        street_shelter: 'Homeless Shelter',
        public_library: 'Pawn Shop',
        clubhouse: 'Roommate House',
        street_wall: 'Fence',
        lookout_tower: 'Flaming Trash',
      };
      const buildOrder = [
        'crew_hq',
        'kfc_taco_bell',
        'street_shelter',
        'public_library',
        'clubhouse',
        'street_wall',
        'lookout_tower',
      ];
      buildOrder.forEach((bid, i) => {
        const b = BUILDING_TYPES[bid];
        slots[i] = {
          icon: b.icon,
          label: bldgShortLabels[bid] || b.name,
          hotkey: b.hotkey,
          active: this.input.commandMode === 'build' && this.input.pendingBuildType === bid,
          tooltipTitle: `Build ${b.name} (${b.hotkey})`,
          costs: `🥫 ${b.goldCost}${b.lumberCost ? ` &nbsp;📰 ${b.lumberCost}` : ''}`,
          desc: b.desc + ' (Hold Shift to place multiple in a row!)',
          action: () => this.input.setMode('build', bid),
        };
      });
      slots[11] = {
        icon: '↩️',
        label: 'Cancel',
        hotkey: 'ESC',
        tooltipTitle: 'Back to Worker Orders (Esc)',
        costs: '',
        desc: 'Return to main Can Collector commands.',
        action: () => {
          this.input.cancelMode();
          this.input.commandSubmenu = null;
        },
      };
      return slots;
    }

    // 3. Hero Skill-Learn Submenu (O)
    if (primary.type.isHero && this.input.commandSubmenu === 'heroSkills') {
      (primary.type.spells || []).forEach((sid, i) => {
        const sp = HERO_SPELLS[sid];
        const cur = primary.spellLevels[sid] || 0;
        const req = cur < sp.maxLevel ? sp.reqHeroLevel[cur] : 99;
        const canLearn = primary.skillPoints > 0 && cur < sp.maxLevel && primary.level >= req;
        slots[i] = {
          icon: sp.icon,
          label: sp.shortLabel || sp.name.split(' ')[0],
          hotkey: sp.hotkey,
          altKey: sp.altKey,
          levelBadge: `${cur}/${sp.maxLevel}`,
          disabled: !canLearn,
          highlight: canLearn,
          tooltipTitle: `Learn ${sp.name} (${sp.hotkey}/${sp.altKey}) — Lv.${cur}/${sp.maxLevel}`,
          costs: cur < sp.maxLevel ? `Requires Hero Lv.${req}` : 'MAX LEVEL',
          desc: sp.desc(cur + 1),
          action: () => {
            if (this.world.learnHeroSpell(primary, sid) && primary.skillPoints <= 0) {
              this.input.commandSubmenu = null;
            }
          },
        };
      });
      slots[11] = {
        icon: '↩️',
        label: 'Back',
        hotkey: 'ESC',
        tooltipTitle: 'Return to Hero Orders (Esc)',
        costs: '',
        desc: 'Close Hero Skill Menu.',
        action: () => {
          this.input.commandSubmenu = null;
        },
      };
      return slots;
    }

    // 4. Standard Classic Warcraft III Unit Command Card!
    // Row 1: Move (M), Stop (S), Hold Position (H), Patrol (P)
    slots[0] = {
      icon: '👣',
      label: 'Move',
      hotkey: 'M',
      active: this.input.commandMode === 'move',
      tooltipTitle: 'Move (M)',
      desc: 'Order selected units to move to a target location without attacking.',
      action: () => this.input.setMode('move'),
    };
    slots[1] = {
      icon: '✋',
      label: 'Stop',
      hotkey: 'S',
      tooltipTitle: 'Stop (S)',
      desc: 'Immediately halt current orders.',
      action: () => this.input.cmdStop(),
    };
    slots[2] = {
      icon: '🛡️',
      label: 'Hold',
      hotkey: 'H',
      tooltipTitle: 'Hold Position (H)',
      desc: 'Units stay put and attack only enemies within range.',
      action: () => this.input.cmdHold(),
    };
    slots[3] = {
      icon: '🔁',
      label: 'Patrol',
      hotkey: 'P',
      active: this.input.commandMode === 'patrol',
      tooltipTitle: 'Patrol (P)',
      desc: 'Patrol back and forth between current spot and target point, engaging enemies.',
      action: () => this.input.setMode('patrol'),
    };

    // Row 2: Attack-Move (A)
    slots[4] = {
      icon: '⚔️',
      label: 'Attack',
      hotkey: 'A',
      active: this.input.commandMode === 'attackMove',
      tooltipTitle: 'Attack-Move (A)',
      desc: 'Move toward target location and engage any rival or creep along the way.',
      action: () => this.input.setMode('attackMove'),
    };

    // Worker extra orders: Gather (G), Repair (R), Build Structure (B)
    if (primary.type.isWorker) {
      slots[5] = {
        icon: '🥫',
        label: 'Gather',
        hotkey: 'G',
        active: this.input.commandMode === 'gather',
        tooltipTitle: 'Scavenge Cans / Newspapers (G)',
        desc: 'Click an Overflowing Dumpster to collect Cans or a Newspaper Stack to gather Papers.',
        action: () => this.input.setMode('gather'),
      };
      slots[6] = {
        icon: '🔧',
        label: 'Repair',
        hotkey: 'R',
        active: this.input.commandMode === 'repair',
        tooltipTitle: 'Repair Structure (R)',
        desc: 'Repair a damaged friendly building or Street Wall.',
        action: () => this.input.setMode('repair'),
      };
      slots[8] = {
        icon: '🏗️',
        label: 'Build',
        hotkey: 'B',
        highlight: true,
        tooltipTitle: 'Build Structure (B)',
        desc: 'Open Build Menu: 7-Eleven, KFC / Taco Bell, Homeless Shelter, Pawn Shop, Roommate House, Fence & Flaming Trash Can!',
        action: () => {
          this.input.cancelMode();
          this.input.commandSubmenu = 'build';
        },
      };
    }

    // Healer Auto-Cast Heal status indicator on Command Card!
    if (primary.type.isHealer) {
      slots[8] = {
        icon: '🩺',
        label: 'Narcan & Aid',
        hotkey: 'E',
        highlight: true,
        tooltipTitle: 'Auto-Cast Narcan & Band-Aids (Active — +45 HP)',
        costs: '💧 10 Energy · Auto-heals lowest HP ally nearby',
        desc: 'Automatically patches up injured drifters & Roommate Heroes with Narcan and Band-Aids. Right-click any ally to follow and pocket-heal them!',
        action: () => this.world.notify('Social Worker Narcan & Band-Aids Auto-Heal is ON! Right-click any ally to pocket-heal them.', 'gold'),
      };
    }

    // Hero Skills Menu (O) & 4 Spells on Row 3!
    if (primary.type.isHero) {
      slots[7] = {
        icon: '⭐',
        label: primary.skillPoints > 0 ? `Skills (+${primary.skillPoints})` : 'Skills',
        hotkey: 'O',
        highlight: primary.skillPoints > 0,
        tooltipTitle: `Hero Skills (O) — ${primary.skillPoints} Point(s) Available`,
        desc: 'Spend Hero Skill Points to learn and upgrade Taco Bell & Street Power-Ups!',
        action: () => {
          this.input.cancelMode();
          this.input.commandSubmenu = 'heroSkills';
        },
      };

      (primary.type.spells || []).forEach((sid, idx) => {
        const sp = HERO_SPELLS[sid];
        const lvl = primary.spellLevels[sid] || 0;
        const cd = Math.ceil(primary.spellCooldowns[sid] || 0);
        const mana = lvl > 0 ? sp.manaCost[lvl - 1] : 0;
        const isPassive = sp.targetType === 'passive';
        slots[8 + idx] = {
          icon: sp.icon,
          label: sp.shortLabel || sp.name.split(' ')[0],
          hotkey: isPassive ? '' : sp.hotkey,
          altKey: isPassive ? '' : sp.altKey,
          levelBadge: lvl > 0 ? `L${lvl}` : '',
          cooldown: cd,
          passiveActive: isPassive && lvl > 0,
          highlight: !isPassive && lvl > 0 && cd <= 0 && primary.mana >= mana,
          disabled: lvl === 0 || isPassive || cd > 0 || primary.mana < mana,
          active: this.input.commandMode === 'spell' && this.input.pendingSpellId === sid,
          tooltipTitle: isPassive
            ? `${sp.name} — ${lvl > 0 ? `Active Passive (Lv.${lvl}/${sp.maxLevel})` : 'Passive (Press O to Learn)'}`
            : `${sp.name} (${sp.hotkey}/${sp.altKey}) ${lvl > 0 ? `— Lv.${lvl}` : '— Press O to Learn'}`,
          costs: isPassive ? '✨ Always-On Character Passive' : mana > 0 ? `💧 ${mana} Energy &nbsp;·&nbsp; Manual Super` : '',
          desc: sp.desc(Math.max(1, lvl)),
          action: () => {
            if (isPassive) return;
            if (sp.targetType === 'instant') {
              if (this.world.isGuest && this.input.sendNetCmd) {
                this.input.sendNetCmd({ type: 'cmd', action: 'castSpell', heroId: primary.id, spellId: sid });
              } else {
                this.world.castHeroSpell(primary, sid, null);
              }
            } else {
              this.input.setMode('spell', sid);
            }
          },
        };
      });
    }

    return slots;
  }

  // === RENDER ALL HUD SECTIONS ===
  update(nowMs) {
    // Top resource bar & minimap update smoothly (~10 Hz or when dirty)
    if (!this.dirty && nowMs - this.lastRenderTime < 110) return;
    this.lastRenderTime = nowMs;
    this.dirty = false;

    this.input.cleanSelection();
    this.renderTopBar();
    this.renderLeftRail();
    this.renderTouchQuickBar();
    this.renderControlGroupsBar();
    this.renderSelectionPanel();
    this.renderCommandCard();
    this.renderMinimap();
  }

  renderTouchQuickBar() {
    const btnBox = document.getElementById('btn-touch-box');
    const btnRotate = document.getElementById('btn-touch-rotate');
    const btnCancel = document.getElementById('btn-touch-cancel');
    if (btnBox) btnBox.classList.toggle('active', !!this.input?.touchBoxMode);
    if (btnRotate) btnRotate.classList.toggle('hidden', this.input?.commandMode !== 'build');
    if (btnCancel) {
      const hasState =
        !!this.input?.touchBoxMode ||
        !!this.input?.commandMode ||
        !!this.input?.commandSubmenu ||
        (this.input?.selected?.length || 0) > 0;
      btnCancel.classList.toggle('hidden', !hasState);
    }
  }

  renderTopBar() {
    const mine = this.world.localFaction;
    const res = this.world.resources[mine];
    const food = this.world.getFood(mine);
    const upkeep = this.world.getUpkeep(mine);

    const mineTheme = KONBINI_THEMES[this.world.teamBrand?.[mine]];
    const brandBadge = document.querySelector('.brand-badge');
    if (brandBadge && mineTheme) {
      brandBadge.textContent = mineTheme.badge;
      brandBadge.style.borderColor = mineTheme.hex;
      brandBadge.style.color = '#ffffff';
      brandBadge.style.background = `linear-gradient(135deg, ${mineTheme.hex}cc, ${mineTheme.accentHex}99)`;
    }

    document.getElementById('current-map-label').textContent = this.world.mapConfig.name;
    document.getElementById('res-gold').textContent = Math.floor(res.gold);
    document.getElementById('res-lumber').textContent = Math.floor(res.lumber);
    document.getElementById('res-food').textContent = `${food.used} / ${food.cap}`;

    const upEl = document.getElementById('upkeep-badge');
    upEl.textContent = upkeep.label;
    upEl.className = upkeep.cls;

    const isNight = this.world.dayTime > 0.62 || this.world.dayTime < 0.12;
    document.getElementById('dial-icon').textContent = isNight ? '🌙' : '☀️';
    document.getElementById('dial-time').textContent = `${isNight ? 'Night' : 'Day'} ${this.world.dayCount}`;
  }

  renderLeftRail() {
    // Hero portrait button (F1)
    const list = document.getElementById('hero-rail-list');
    const heroes = this.world.getPlayerHeroes();
    list.innerHTML = '';
    heroes.forEach((h, idx) => {
      const btn = document.createElement('button');
      btn.className = 'rail-btn';
      btn.title = `${h.type.name} (F${idx + 1}) — Click to select, double-click to center`;
      btn.innerHTML = `
        <div class="rail-portrait">${h.type.icon}</div>
        <div class="rail-bars">
          <div class="rail-hp"><div style="width:${(h.hp / h.maxHp) * 100}%"></div></div>
          <div class="rail-mp"><div style="width:${(h.mana / h.maxMana) * 100}%"></div></div>
        </div>
        <span class="rail-badge">${h.level}</span>
        ${h.skillPoints > 0 ? '<span class="rail-sp">+</span>' : ''}
        <span class="rail-hotkey">F${idx + 1}</span>
      `;
      btn.addEventListener('click', () => {
        const alreadyOnly = this.input.selected.length === 1 && this.input.selected[0] === h;
        this.input.setSelection([h]);
        if (alreadyOnly || this.cameraCtrl.touchActive) {
          this.cameraCtrl.focusOn(h.x, h.z);
        }
        sound.click();
      });
      list.appendChild(btn);
    });

    // Idle Can Collectors button (F8)
    const mine = this.world.localFaction;
    const idles = this.world.units.filter((u) => u.alive && u.faction === mine && u.type.isWorker && !u.order);
    const idleBtn = document.getElementById('idle-worker-btn');
    idleBtn.classList.toggle('hidden', idles.length === 0);
    document.getElementById('idle-worker-count').textContent = idles.length;
  }

  renderControlGroupsBar() {
    const bar = document.getElementById('control-groups-bar');
    const sig = Object.entries(this.input.controlGroups)
      .map(([k, v]) => `${k}:${v.length}:${v[0]?.typeId || ''}`)
      .join('|');
    if (sig === this.lastCgSignature) return;
    this.lastCgSignature = sig;
    bar.innerHTML = '';
    for (let i = 1; i <= 9; i++) {
      const grp = this.input.controlGroups[String(i)];
      if (!grp || grp.length === 0) continue;
      const pill = document.createElement('button');
      pill.className = 'cg-pill';
      pill.textContent = `[${i}] ${grp[0].type.icon}×${grp.length}`;
      pill.addEventListener('click', () => {
        this.input.setSelection(grp);
        sound.click();
      });
      bar.appendChild(pill);
    }
  }

  renderSelectionPanel() {
    const sel = this.input.selected;
    const primary = this.input.getPrimarySelected();
    const singleView = document.getElementById('single-unit-view');
    const multiView = document.getElementById('multi-unit-view');
    const xpWrap = document.getElementById('hero-xp-wrap');
    const queueWrap = document.getElementById('training-queue-wrap');

    const bottomHudEl = document.getElementById('bottom-hud');
    if (!primary) {
      bottomHudEl?.classList.remove('has-hero');
      document.getElementById('unit-portrait-icon').textContent = this.world.mapConfig.icon;
      document.getElementById('unit-hp-text').textContent = '—';
      document.getElementById('unit-mp-text').textContent = '';
      singleView.classList.remove('hidden');
      multiView.classList.add('hidden');
      xpWrap.classList.add('hidden');
      queueWrap.classList.add('hidden');
      document.getElementById('unit-name').textContent = this.world.mapConfig.name;
      document.getElementById('unit-title').textContent = 'Drag-box select your Crew or click a building';
      document.getElementById('unit-stats-grid').innerHTML = `
        <div class="stat-row"><span class="stat-label">KFC / Taco Bell</span><span class="stat-val">Supply Farm (B → F)</span></div>
        <div class="stat-row"><span class="stat-label">Homeless Shelter</span><span class="stat-val">Moleman (Melee) · Warthog (Ranged)</span></div>
        <div class="stat-row"><span class="stat-label">Select Hero</span><span class="stat-val">Press F1 / Skills O</span></div>
        <div class="stat-row"><span class="stat-label">Chain-Link Fence</span><span class="stat-val">B → W (Click &amp; Drag!)</span></div>
      `;
      this.renderInventory(null);
      return;
    }

    // Portrait & HP/MP
    document.getElementById('unit-portrait-icon').textContent = primary.type.icon;
    document.getElementById('unit-hp-text').textContent = `${Math.ceil(primary.hp)} / ${Math.ceil(primary.maxHp)}`;
    document.getElementById('unit-mp-text').textContent = primary.maxMana
      ? `${Math.floor(primary.mana)} / ${primary.maxMana}`
      : '';

    if (sel.length > 1) {
      singleView.classList.add('hidden');
      multiView.classList.remove('hidden');
      const activeSub = this.input.getActiveSubgroup();
      multiView.innerHTML = '';
      sel.forEach((u) => {
        const card = document.createElement('div');
        card.className = `multi-card ${activeSub.includes(u) ? 'subgroup-active' : ''}`;
        card.title = `${u.type.name} (${Math.ceil(u.hp)}/${Math.ceil(u.maxHp)})`;
        card.innerHTML = `
          <div class="multi-card-icon">${u.type.icon}</div>
          <div class="multi-card-hp"><div style="width:${(u.hp / u.maxHp) * 100}%"></div></div>
        `;
        card.addEventListener('click', () => {
          this.input.setSelection([u]);
          sound.click();
        });
        multiView.appendChild(card);
      });
    } else {
      singleView.classList.remove('hidden');
      multiView.classList.add('hidden');
      document.getElementById('unit-name').textContent = primary.isGate ? 'Fence Gate' : (primary.customName || primary.type.name);
      document.getElementById('unit-title').textContent =
        primary.kind === 'building' && !primary.constructed
          ? `Building... ${Math.round(primary.buildProgress * 100)}%`
          : primary.isGate
          ? primary.gateLocked
            ? 'Locked Shut'
            : 'Auto-Open Gate'
          : primary.type.title || primary.type.faction;

      // Hero XP bar
      if (primary.type.isHero) {
        xpWrap.classList.remove('hidden');
        const prevXp = XP_THRESHOLDS[primary.level - 1] || 0;
        const nextXp = XP_THRESHOLDS[primary.level] || prevXp + 1000;
        const pct = primary.level >= 10 ? 100 : Math.min(100, ((primary.xp - prevXp) / (nextXp - prevXp)) * 100);
        document.getElementById('hero-xp-fill').style.width = `${pct}%`;
        document.getElementById('hero-xp-label').textContent =
          primary.level >= 10
            ? `Level 10 (MAX)`
            : `Level ${primary.level} — ${primary.xp} / ${nextXp} XP`;
      } else {
        xpWrap.classList.add('hidden');
      }

      // Stats Grid
      const statsEl = document.getElementById('unit-stats-grid');
      if (primary.kind === 'unit') {
        statsEl.innerHTML = `
          <div class="stat-row"><span class="stat-label">Attack</span><span class="stat-val">${primary.damage}</span></div>
          <div class="stat-row"><span class="stat-label">Armor</span><span class="stat-val">${primary.armor}</span></div>
          <div class="stat-row"><span class="stat-label">Combat</span><span class="stat-val">${primary.type.attackRange > 3 ? `🎯 Ranged (${primary.type.attackRange}m)` : '⚔️ Melee (Up Close)'}</span></div>
          <div class="stat-row"><span class="stat-label">Speed</span><span class="stat-val">${primary.type.moveSpeed.toFixed(1)}</span></div>
        `;
        queueWrap.classList.add('hidden');
      } else {
        statsEl.innerHTML = `
          <div class="stat-row"><span class="stat-label">Armor</span><span class="stat-val">${primary.armor}</span></div>
          <div class="stat-row"><span class="stat-label">Status</span><span class="stat-val">${primary.constructed ? 'Active' : 'Constructing'}</span></div>
        `;
        if (primary.queue && primary.queue.length > 0) {
          queueWrap.classList.remove('hidden');
          const cur = primary.queue[0];
          const pct = Math.min(100, ((cur.total - cur.remaining) / cur.total) * 100);
          document.getElementById('queue-progress-fill').style.width = `${pct}%`;
          const slotsEl = document.getElementById('queue-slots');
          slotsEl.innerHTML = '';
          primary.queue.forEach((item, idx) => {
            const d = document.createElement('div');
            d.className = 'queue-slot';
            const icon = item.kind === 'unit' ? UNIT_TYPES[item.id]?.icon : UPGRADES[item.id]?.icon;
            d.textContent = icon || '?';
            d.title = 'Click to cancel & refund';
            d.addEventListener('click', () => {
              this.world.cancelQueueItem(primary, idx);
              this.markDirty();
            });
            slotsEl.appendChild(d);
          });
        } else {
          queueWrap.classList.add('hidden');
        }
      }
    }

    // Hero Inventory
    const heroInSel = this.input.getActiveSubgroup().find((u) => u.type.isHero) || (primary.type.isHero ? primary : null);
    bottomHudEl?.classList.toggle('has-hero', !!heroInSel);
    this.renderInventory(heroInSel);
  }

  attachAdaptiveTooltip(el, getTooltipArgs) {
    el.addEventListener('mouseenter', () => {
      if (this.cameraCtrl.touchActive || window.matchMedia('(hover: none)').matches) return;
      const [title, costs, desc] = getTooltipArgs();
      this.showTooltip(title, costs, desc);
    });
    el.addEventListener('mouseleave', () => this.hideTooltip());

    // Long-press (~400ms) on Phone/Tablet inspects cost & ability tooltip without firing click!
    let pressTimer = null;
    let showedOnHold = false;
    el.addEventListener(
      'touchstart',
      () => {
        showedOnHold = false;
        pressTimer = setTimeout(() => {
          showedOnHold = true;
          const [title, costs, desc] = getTooltipArgs();
          this.showTooltip(title, costs, desc);
        }, 400);
      },
      { passive: true }
    );
    const clearHold = (e) => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
      if (showedOnHold) {
        e?.preventDefault?.();
        setTimeout(() => this.hideTooltip(), 1600);
      }
    };
    el.addEventListener('touchend', clearHold);
    el.addEventListener('touchmove', () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    }, { passive: true });
    el.addEventListener('touchcancel', clearHold, { passive: true });
  }

  renderInventory(hero) {
    const grid = document.getElementById('inventory-grid');
    const sig = hero ? `${hero.id}:${hero.inventory.map((it) => (it ? it.id : '_')).join(',')}` : 'none';
    if (sig === this.lastInvSignature) return;
    this.lastInvSignature = sig;
    const keys = ['7', '8', '4', '5', '1', '2'];
    grid.innerHTML = '';
    for (let i = 0; i < 6; i++) {
      const item = hero ? hero.inventory[i] : null;
      const slot = document.createElement('div');
      slot.className = `inv-slot ${item ? 'filled' : ''}`;
      slot.innerHTML = `<span class="inv-key">${keys[i]}</span>${item ? item.icon : ''}`;
      if (item && hero.faction === this.world.localFaction) {
        this.attachAdaptiveTooltip(slot, () => [
          `${item.name} (Numpad ${keys[i]})`,
          item.consumable ? 'Click / Tap to Use' : 'Passive Gear — Always Active',
          item.desc,
        ]);
        slot.addEventListener('click', () => {
          this.hideTooltip();
          this.world.useHeroItem(hero, i);
          this.markDirty();
        });
      }
      grid.appendChild(slot);
    }
  }

  renderCommandCard() {
    const grid = document.getElementById('command-card');
    const slots = this.getCommandSlots();
    // Only rebuild Command Card DOM when its buttons/states actually change — eliminates hover flicker & jitter!
    const sig = slots
      .map((s) =>
        s ? `${s.label}|${s.hotkey}|${s.disabled ? 1 : 0}|${s.active ? 1 : 0}|${s.highlight ? 1 : 0}|${s.passiveActive ? 1 : 0}|${s.cooldown || 0}|${s.levelBadge || ''}|${s.badgeClass || ''}` : '_'
      )
      .join(';');
    if (sig === this.lastCmdSignature) return;
    this.lastCmdSignature = sig;
    grid.innerHTML = '';

    for (let i = 0; i < 12; i++) {
      const s = slots[i];
      const btn = document.createElement('button');
      if (!s) {
        btn.className = 'cmd-btn empty';
        grid.appendChild(btn);
        continue;
      }

      btn.className = `cmd-btn ${s.active ? 'active-mode' : ''} ${s.highlight ? 'skill-ready' : ''} ${s.passiveActive ? 'passive-active' : ''}`;
      btn.disabled = !!s.disabled;
      btn.innerHTML = `
        <span class="cmd-hotkey">${s.hotkey || ''}</span>
        ${s.levelBadge ? `<span class="cmd-level ${s.badgeClass || ''}">${s.levelBadge}</span>` : ''}
        <div class="cmd-icon">${s.icon}</div>
        <div class="cmd-label">${s.label}</div>
        ${s.cooldown > 0 ? `<div class="cmd-cd">${s.cooldown}</div>` : ''}
      `;

      this.attachAdaptiveTooltip(btn, () => [s.tooltipTitle, s.costs, s.desc]);
      btn.addEventListener('click', () => {
        if (s.action) s.action();
        this.hideTooltip();
        this.markDirty();
      });
      grid.appendChild(btn);
    }
  }

  renderMinimap() {
    const ctx = this.minimapCtx;
    const W = this.minimapCanvas.width;
    const H = this.minimapCanvas.height;
    const toX = (x) => ((x + MAP_SIZE * 0.5) / MAP_SIZE) * W;
    const toY = (z) => ((z + MAP_SIZE * 0.5) / MAP_SIZE) * H;

    // Clean city-matched minimap base (Skid Row gray, Tenderloin cool slate, El Monte warm ochre!)
    const mapStyle = this.world.mapConfig?.treeStyle;
    ctx.fillStyle = mapStyle === 'tenderloin' ? '#242c38' : mapStyle === 'el_monte' ? '#3d3428' : '#2f2e2c';
    ctx.fillRect(0, 0, W, H);

    // Clean straight city cross-streets (no diagonal runway!)
    ctx.strokeStyle = '#1b1d21';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(toX(-68), toY(0));
    ctx.lineTo(toX(68), toY(0));
    ctx.moveTo(toX(0), toY(-68));
    ctx.lineTo(toX(0), toY(68));
    ctx.stroke();

    // Clean Architectural City-Block Buildings on Minimap
    ctx.fillStyle = mapStyle === 'tenderloin' ? '#495363' : mapStyle === 'el_monte' ? '#6e5b48' : '#57534e';
    for (const obs of this.world.terrain.obstacles || []) {
      ctx.fillRect(toX(obs.x) - 3.5, toY(obs.z) - 3.5, 7, 7);
    }

    // Newspaper Stacks on Minimap
    ctx.fillStyle = '#d8d2be';
    for (const t of this.world.terrain.trees) {
      if (!t.alive) continue;
      ctx.fillRect(toX(t.x) - 1, toY(t.z) - 1, 2.2, 2.2);
    }

    // Gold Mines (Cash ATMs)
    ctx.fillStyle = '#ffd44d';
    for (const m of this.world.goldMines) {
      if (m.gold <= 0) continue;
      ctx.fillRect(toX(m.x) - 3, toY(m.z) - 3, 6, 6);
    }

    // Fog of War overlay drawn directly from terrain fog canvas!
    ctx.drawImage(this.world.terrain.fogCanvas, 0, 0, W, H);

    // Buildings (colored by each team's 7-Eleven / Lawson / FamilyMart theme!)
    const p1Theme = KONBINI_THEMES[this.world.teamBrand?.PLAYER];
    const p2Theme = KONBINI_THEMES[this.world.teamBrand?.ENEMY];
    for (const b of this.world.buildings) {
      if (!b.alive || !b.mesh.visible) continue;
      ctx.fillStyle =
        b.faction === 'PLAYER'
          ? p1Theme?.hex || '#3ba3ff'
          : b.faction === 'ENEMY'
          ? p2Theme?.hex || '#ff4545'
          : '#a8a29e';
      ctx.fillRect(toX(b.x) - 3.5, toY(b.z) - 3.5, 7, 7);
    }

    // Units
    for (const u of this.world.units) {
      if (!u.alive || !u.mesh.visible) continue;
      ctx.fillStyle =
        u.faction === 'PLAYER'
          ? u.type.isHero ? '#ffe055' : p1Theme?.unitHex || '#4dff88'
          : u.faction === 'ENEMY'
          ? p2Theme?.unitHex || '#ff4545'
          : '#e5a93c';
      const sz = u.type.isHero ? 5 : 3;
      ctx.fillRect(toX(u.x) - sz / 2, toY(u.z) - sz / 2, sz, sz);
    }

    // Camera viewport box
    const b = this.cameraCtrl.getViewportBounds();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(toX(b.minX), toY(b.minZ), toX(b.maxX) - toX(b.minX), toY(b.maxZ) - toY(b.minZ));
  }
}
