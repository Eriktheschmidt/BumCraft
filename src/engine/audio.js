// Procedural Web Audio API SFX Engine + Real Neural Street Voice Clips
import { VOICE_MANIFEST } from '../data/voiceManifest.js';

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.lobbyMusicMuted = false;
    this.lobbyMusicTimer = null;
    this.lobbyStep = 0;
    this.lobbyMood = 'normal'; // 'easy' | 'normal' | 'hard'
    this.voiceEnabled = true;
    this.lastHitTime = 0;
    this.lastVoiceTime = 0;
    this.lastSpeechTime = 0;
    this.lastWorkerSpeechTime = 0;
    this._voiceBufferCache = new Map();
    this._activeVoiceSrc = null;
    this._activeVoicePlaying = false;
    this._gritCurves = new Map();
    this.voices = [];
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const load = () => {
        this.voices = window.speechSynthesis.getVoices() || [];
      };
      load();
      window.speechSynthesis.onvoiceschanged = load;
    }
  }

  _getGritCurve(amount) {
    const key = Math.round(amount * 100);
    if (this._gritCurves.has(key)) return this._gritCurves.get(key);
    const n = 2048;
    const curve = new Float32Array(n);
    const k = Math.max(0.5, amount * 18);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      // Subtle asymmetric tube/rasp saturation: adds crusty street vocal grit while keeping speech 100% intelligible
      const asym = x >= 0 ? x : x * 0.92;
      curve[i] = ((1 + k * 0.14) * asym) / (1 + k * 0.14 * Math.abs(asym));
    }
    this._gritCurves.set(key, curve);
    return curve;
  }

  playVoiceClip(unitId, context = 'select', { force = false, volume = 0.92 } = {}) {
    if (this.muted || !this.voiceEnabled) return true;
    const entry = VOICE_MANIFEST[unitId];
    const list = entry?.clips?.[context] || entry?.clips?.select;
    if (!list || list.length === 0) return false;

    const now = performance.now();
    if (!force && (this._activeVoicePlaying || now - this.lastSpeechTime < 4200)) return true;
    this.lastSpeechTime = now;

    const url = list[Math.floor(Math.random() * list.length)];
    const grit = entry.grit ?? 0.4;
    const ctx = this.ensureContext();
    if (!ctx) return true;

    const playBuffer = (buf) => {
      if (this.muted || !this.voiceEnabled) return;
      try {
        if (this._activeVoiceSrc) {
          try { this._activeVoiceSrc.stop(); } catch {}
          this._activeVoiceSrc = null;
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        // Tiny organic playback-rate jitter (+/- 2.5%) so repeated lines feel alive, never identical!
        src.playbackRate.value = 0.975 + Math.random() * 0.05;

        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = grit > 0.5 ? 125 : 85;

        const presence = ctx.createBiquadFilter();
        presence.type = 'peaking';
        presence.frequency.value = grit > 0.5 ? 1950 : 2400;
        presence.Q.value = 1.1;
        presence.gain.value = grit > 0.5 ? 4.0 : 2.0;

        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -18;
        comp.ratio.value = 4.5;
        comp.attack.value = 0.005;
        comp.release.value = 0.12;

        const gain = ctx.createGain();
        gain.gain.value = volume;

        if (grit > 0.25) {
          const shaper = ctx.createWaveShaper();
          shaper.curve = this._getGritCurve(grit);
          shaper.oversample = '2x';
          src.connect(hp);
          hp.connect(presence);
          presence.connect(shaper);
          shaper.connect(comp);
        } else {
          src.connect(hp);
          hp.connect(presence);
          presence.connect(comp);
        }
        comp.connect(gain);
        gain.connect(ctx.destination);

        this._activeVoiceSrc = src;
        this._activeVoicePlaying = true;
        src.onended = () => {
          if (this._activeVoiceSrc === src) {
            this._activeVoiceSrc = null;
            this._activeVoicePlaying = false;
          }
        };
        src.start(0);
      } catch {}
    };

    if (this._voiceBufferCache.has(url)) {
      const cached = this._voiceBufferCache.get(url);
      if (cached && cached !== 'loading') playBuffer(cached);
      return true;
    }

    this._voiceBufferCache.set(url, 'loading');
    fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('HTTP ' + r.status))))
      .then((ab) => ctx.decodeAudioData(ab))
      .then((buf) => {
        this._voiceBufferCache.set(url, buf);
        playBuffer(buf);
      })
      .catch(() => {
        this._voiceBufferCache.delete(url);
      });
    return true;
  }

  _selectVoice(voiceSlot = 0, preferFemale = false) {
    const all = this.voices || [];
    if (all.length === 0) return null;
    // Strictly prefer American English (en-US) so Can Collectors & LA street bums never sound British/UK!
    const nonUsNameRe = /\b(uk|british|england|australia|australian|indian|irish|scottish|south african|new zealand)\b/i;
    const us = all.filter((v) => /^en[-_]US/i.test(v.lang) && !nonUsNameRe.test(v.name || ''));
    const en = all.filter((v) => /^en([-_]|$)/i.test(v.lang) && !nonUsNameRe.test(v.name || ''));
    const pool = us.length > 0 ? us : en.length > 0 ? en : all;

    const femaleRe = /\b(female|zira|samantha|victoria|karen|moira|tessa|fiona|kate|serena|allison|ava|susan|hazel|aria|jenny|ana|michelle|emma|sonia|libby|maisie|natasha|clara|sara|elena|cora|monica|heather|linda|catherine)\b/i;
    const maleRe = /\b(male|david|mark|daniel|alex|fred|aaron|arthur|oliver|gordon|guy|andrew|brian|christopher|eric|roger|steffan|ryan|thomas|william|liam|connor|james|mitchell|george|martin|tom|reed|rocko|grandpa|eddy|richard|sean)\b/i;
    const naturalRe = /natural|neural|online|enhanced|premium|wavenet|studio/i;
    const roboticRe = /compact|espeak|festival|robot|zira|david|mark|hazel|george|susan/i;

    const score = (v) => {
      let s = 0;
      const name = v.name || '';
      if (naturalRe.test(name)) s += 55;
      if (/google/i.test(name)) s += 35;
      if (/en[-_]US/i.test(v.lang)) s += 20;
      if (roboticRe.test(name)) s -= 25;
      if (preferFemale) {
        if (femaleRe.test(name)) s += 40;
        else if (maleRe.test(name)) s -= 30;
      } else {
        if (maleRe.test(name)) s += 40;
        else if (femaleRe.test(name)) s -= 45;
      }
      return s;
    };

    const ranked = [...pool].sort((a, b) => score(b) - score(a));
    const topScore = score(ranked[0]);
    const topTier = ranked.filter((v) => score(v) >= topScore - 20);
    const slot = Math.abs(Math.floor(voiceSlot || 0)) % topTier.length;
    return topTier[slot] || ranked[0];
  }

  _normalizeSpeechText(text) {
    let t = String(text || '')
      .replace(/\bA{3,}H+!*/gi, 'Ugh!')
      .replace(/\bA{3,}RGH!*/gi, 'Argh!')
      .replace(/\bN+O{3,}!*/gi, 'No!')
      .replace(/\bSHEE+SH\b/gi, 'Sheesh');
    // Convert ALL-CAPS shouting to natural sentence case so browser TTS doesn't spell out words or sound robotic
    const letters = t.replace(/[^A-Za-z]/g, '');
    const uppers = t.replace(/[^A-Z]/g, '');
    if (letters.length > 6 && uppers.length / letters.length > 0.72) {
      t = t.toLowerCase().replace(/(^\s*|[.!?]\s+)([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
      t = t.replace(/\bi\b/g, 'I').replace(/\b(kfc|bart|faa|gpu|pc|it)\b/gi, (m) => m.toUpperCase());
    }
    return t;
  }

  speak(text, { pitch = 0.82, rate = 0.96, volume = 0.85, voiceSlot = 0, preferFemale = false, force = false } = {}) {
    if (this.muted || !this.voiceEnabled) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (!this.voices || this.voices.length === 0) {
      this.voices = window.speechSynthesis.getVoices() || [];
    }
    const now = performance.now();
    // Never cut off a line mid-sentence, and keep ~5.5s breathing room so clicking around stays fun, not spammy!
    if (!force && (window.speechSynthesis.speaking || now - this.lastSpeechTime < 5500)) return;
    this.lastSpeechTime = now;

    try {
      if (force) window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(this._normalizeSpeechText(text));
      utter.pitch = Math.max(0.35, Math.min(1.35, pitch));
      utter.rate = Math.max(0.7, Math.min(1.25, rate));
      utter.volume = volume;
      const chosen = this._selectVoice(voiceSlot, preferFemale);
      if (chosen) utter.voice = chosen;
      window.speechSynthesis.speak(utter);
    } catch {}
  }

  pickLine(lines) {
    return lines[Math.floor(Math.random() * lines.length)];
  }

  playUnitVoice(unitOrTypeId, context = 'select', mapName = 'Monrovia') {
    const typeId = typeof unitOrTypeId === 'string' ? unitOrTypeId : unitOrTypeId?.typeId;
    const unitName = typeof unitOrTypeId === 'object' ? unitOrTypeId?.type?.name : null;

    // Always play crisp subtle SFX/grunts immediately, but pace spoken voice lines naturally!
    if (typeId === 'hans_moleman' && (context === 'attack' || Math.random() < 0.45)) {
      this.molemanGrunt(context === 'attack' ? 1.05 : 0.78);
    } else if (typeId === 'warthog' && (context === 'attack' || Math.random() < 0.45)) {
      this.warthogYell(context === 'attack' ? 1.1 : 0.85);
    } else if (
      (typeId === 'hustler' || typeId === 'cart_charger' || typeId === 'cardboard_prophet') &&
      (context === 'attack' || context === 'select' || Math.random() < 0.35)
    ) {
      this.crustyGrunt(context === 'attack' ? 1.0 : 0.72);
    } else if (context === 'move') {
      this.order();
    } else if (context === 'attack') {
      this.attackOrder();
    }

    // Can Collectors (workers) get clicked constantly, so keep their chatter super chill & rare!
    if (typeId === 'hustler' && context !== 'death') {
      const now = performance.now();
      if (context !== 'ready' && (now - this.lastWorkerSpeechTime < 11000 || Math.random() > 0.18)) {
        return;
      }
      this.lastWorkerSpeechTime = now;
    }

    // Pace spoken dialogue: 100% on ready/levelup/death, ~55% on attack/build, ~32% on select/move
    const chance =
      context === 'ready' || context === 'levelup' || context === 'death'
        ? 1.0
        : context === 'attack' || context === 'build'
        ? 0.55
        : 0.32;
    if (typeId !== 'hustler' && Math.random() > chance) return;

    // Play real high-quality neural street voice MP3 clip (with Web Audio vocal grit & compression) first!
    if (typeId && VOICE_MANIFEST[typeId]) {
      const force = context === 'ready' || context === 'levelup' || context === 'death';
      if (typeId === 'matt_kelly' && (context === 'ready' || context === 'levelup')) {
        this.tacoBellBong();
      }
      if (this.playVoiceClip(typeId, context, { force })) return;
    } else if (context === 'death' && VOICE_MANIFEST.rival_death) {
      if (this.playVoiceClip('rival_death', 'death', { force: false })) return;
    }

    if (typeId === 'hustler') {
      const lines = {
        ready: [
          'Heh-heh! Shiny cans! Where are the cans?! Got any copper wire?!',
          'I heard a helicopter! No wait, that is just a dumpster! Let us go!',
        ],
        select: [
          'Hey! Hey man! You got a lighter? Or fifty cents? Or a shopping cart?',
          'Shhh! The pigeons are watching my traffic cone! What do you need?!',
          'Cans, cans, cans! Five cents each! Do not touch my bag!',
          'I have not slept since Tuesday! Point me at the aluminum!',
        ],
        move: [
          'Yep yep yep, going right now, moving fast, nobody follow me!',
          'Gotta hustle, gotta hustle, I think I saw a nickel over there!',
          'Running! Watch out for the sewer grates, they talk to me!',
        ],
        build: [
          'Tape it down! Nail it! Nobody is getting into this fortress!',
          'Hammering fast! Building it real quick before the street sweeper comes!',
          'Yeah yeah, cardboard, plywood, zip-ties—she is gonna hold!',
        ],
        attack: [
          'HEY! GET YOUR HANDS OFF MY COPPER WIRE!',
          'BACK OFF! THAT DUMPSTER IS MINE! AAAAAH!',
        ],
        death: [
          'AAAAAH! MY TRAFFIC CONE! MY SHINY CANS!',
          'NOOO! THEY GOT MY BAG! MY FIVE CENTS!',
          'THE PIGEONS WARNED ME! AAAAAH!',
        ],
      };
      const jitterPitch = (Math.random() - 0.5) * 0.10;
      this.speak(this.pickLine(lines[context] || lines.select), {
        pitch: context === 'death' ? 0.78 : 0.62 + jitterPitch,
        rate: context === 'death' ? 1.04 : 0.90 + Math.random() * 0.08,
        voiceSlot: 0,
        force: context === 'ready' || context === 'death',
      });
      return;
    }

    if (typeId === 'hans_moleman') {
      const lines = {
        ready: ['Hans Moleman here... spare a quarter for a thirty one year old?', 'Can you spare some change? My back is lowkey cooked.'],
        select: ['Excuse me... could you spare a quarter?', 'I just need fifty cents for a bus ticket... sheesh.', 'Nobody has spare change for Moleman...', 'My cardboard blanket is bussin tonight...'],
        move: ['Shuffling down the alley... say less.', 'Oh dear, heading toward the burn barrel...', 'Coming right up... got a nickel?'],
        attack: ['Give me a quarter or take my cane!', 'You are cooked... ow, my groin!', 'Stay away from my shopping cart!'],
        death: ['AAAAAH! MY GROIN! I AM ONLY THIRTY ONE!', 'NOOO! HE TOOK MY LAST QUARTER!', 'AAAAAH! MY GLASSES ARE COOKED!'],
      };
      this.speak(this.pickLine(lines[context] || lines.select), {
        pitch: context === 'death' ? 0.66 : 0.52,
        rate: context === 'death' ? 0.94 : 0.82,
        voiceSlot: 1,
        force: context === 'ready' || context === 'death',
      });
      return;
    }

    if (typeId === 'warthog') {
      const lines = {
        ready: ['THE WARTHOG IS HERE! SPARE A QUARTER OR EAT TRASH!', 'SHEEESH! THIS ALLEY DUMPSTER IS BUSSIN!'],
        select: ['HEY BUDDY, GOT FIFTY CENTS? I AM THE TRASH MAN!', 'WARMING MY HANDS BY THE BURN BARREL, LET ME COOK!', 'ANYBODY GOT A DOLLAR FOR SOME GARBAGE?'],
        move: ['OUTTA MY WAY, HEADING DOWN SKID ROW!', 'SAY LESS, MOVING IN HOT!', 'KEEP YOUR CHANGE, I WANT THE WHOLE DUMPSTER!'],
        attack: ['EAT BUSSIN GARBAGE!', 'BRO IS ABSOLUTELY COOKED! EMPTY YOUR POCKETS!', 'CATCH THIS TRASH BAG, SHEEESH!'],
        death: ['AAAAAH! JUST THROW ME IN THE BURN BARREL!', 'NOOO! MY SPARE CHANGE WAS IN THAT BAG!', 'AAAARGH! THE TRASH MAN IS COOKED!'],
      };
      this.speak(this.pickLine(lines[context] || lines.select), {
        pitch: context === 'death' ? 0.68 : 0.56,
        rate: context === 'death' ? 1.08 : 1.02,
        voiceSlot: 2,
        force: context === 'ready' || context === 'death',
      });
      return;
    }

    if (typeId === 'cart_charger') {
      const lines = {
        ready: ['Shopping Cart Larry! Got a quarter for a new wheel?'],
        select: ['Hey pal, spare a dollar? This cart pulls to the left!', 'All my earthly possessions are in this cart, sheesh!'],
        move: ['Full speed down the alley, say less!', 'Skrrt skrrt! Squeaky wheel coming through!'],
        attack: ['Ramming speed! Empty your change jar!', 'Beep beep, built different!'],
        death: ['AAAAAH! MY SHOPPING CART FLIPPED!', 'NOOO! MY CANS ARE EVERYWHERE!'],
      };
      this.speak(this.pickLine(lines[context] || lines.select), {
        pitch: context === 'death' ? 0.84 : 0.72,
        rate: 0.96,
        voiceSlot: 3,
        force: context === 'ready' || context === 'death',
      });
      return;
    }

    if (typeId === 'cardboard_prophet') {
      const lines = {
        ready: ['The Cardboard Prophet arrives! Donate a quarter to save your soul!'],
        select: ['The end is near... got any spare change?', 'The burn barrel has spoken, for real for real!', 'Will prophesy for fifty cents!'],
        move: ['Following the alley vibes...', 'As foretold on my cardboard sign, say less!'],
        attack: ['Feel the cosmic alley, bro is cooked!', 'Donate cans or face judgment!'],
        death: ['AAAAAH! THE PROPHECY WAS RIGHT!', 'NOOO! NOT MY TINFOIL HAT!'],
      };
      this.speak(this.pickLine(lines[context] || lines.select), {
        pitch: context === 'death' ? 0.74 : 0.64,
        rate: 0.88,
        voiceSlot: 4,
        force: context === 'ready' || context === 'death',
      });
      return;
    }

    if (typeId === 'alley_medic') {
      const lines = {
        ready: ['Social Worker on the block! Got Narcan, Band Aids, and housing forms!', 'City Social Worker here! Who needs Narcan and a Band Aid?'],
        select: ['Hi, I am your caseworker! Need some Narcan or a Band Aid?', 'Did you fill out your housing voucher? Here is a Band Aid!', 'Social Worker reporting in, keeping Skid Row patched up!'],
        move: ['Outreach team on the way with Narcan!', 'Say less, bringing Band Aids and a clipboard!'],
        attack: ['Narcan outreach incoming!', 'Slapping a Band Aid on you, please sign this clipboard!'],
        death: ['AAAAAH! MY CLIPBOARD! SOMEBODY HIT ME WITH THE NARCAN!', 'NOOO! MY CASE FILES ARE COOKED!'],
      };
      this.speak(this.pickLine(lines[context] || lines.select), {
        pitch: context === 'death' ? 1.06 : 0.98,
        rate: 0.98,
        voiceSlot: 0,
        preferFemale: true,
        force: context === 'ready' || context === 'death',
      });
      return;
    }

    // Your 5 Custom Friend Heroes — each with their own distinct voice slot, natural lower pitch, and pacing!
    const heroPitches = {
      jason_schmidt: { pitch: 0.78, rate: 0.92, voiceSlot: 0 },
      andrew_holcomb: { pitch: 0.88, rate: 0.98, voiceSlot: 1 },
      matt_kelly: { pitch: 0.72, rate: 0.94, voiceSlot: 2 },
      dan_biggle: { pitch: 0.94, rate: 1.02, voiceSlot: 3 },
      tyler_pitterle: { pitch: 0.84, rate: 1.0, voiceSlot: 4 },
    };
    if (typeId === 'andrew_holcomb') {
      const shortCity = mapName.split(',')[0];
      const lines = {
        ready: [`Andrew Holcomb, BART station janitor! Who clogged platform two in ${shortCity}?`, `BART janitorial crew arriving! Grab the plunger and watch the wet floor!`],
        select: ['Andrew Holcomb here, BART janitor on duty! Just mopped the Escalator!', 'I have seen things in the BART bathrooms you would not believe, sheesh!', 'Plunger is locked and loaded, let me clean up this alley!'],
        move: ['Grabbing the mop bucket, on my way!', 'Heading down to the BART restroom, say less!', 'Watch your step, wet floor coming through!'],
        attack: ['Catch this BART toilet plunger to the face!', 'Time to unclog this alley, bro is cooked!', 'Cleanup on platform one!'],
        levelup: ['Andrew Holcomb leveled up! Heavy duty industrial plunger unlocked!'],
        death: ['AAAAAH! SOMEBODY CLOGGED THE WHOLE STATION!', 'NOOO! I NEED MORE BLEACH!'],
      };
      this.speak(this.pickLine(lines[context] || lines.select), {
        ...heroPitches.andrew_holcomb,
        force: context === 'ready' || context === 'levelup' || context === 'death',
      });
      return;
    }

    if (typeId === 'dan_biggle') {
      const lines = {
        ready: ['Daniel Biggle logging in from Kaiser Permanente IT! Have you tried rebooting your alley?', 'Daniel Biggle online! Deploying server upgrades and medical records!'],
        select: ['Hold on, my Linux kernel is compiling, what is up?', 'Kaiser IT support here, did you submit a ticket?', 'Ackchyually, my custom PC build is straight bussin!'],
        move: ['Routing packets over there, say less!', 'Low latency path found, moving out!', 'Running diagnostics down the alley!'],
        attack: ['Sorry, you are out of network at Kaiser! Catch this fade!', 'Deploying a critical hotfix to your face!', 'Overclocked and ready, bro is cooked!'],
        levelup: ['Daniel Biggle leveled up! Just upgraded my GPU and Kaiser clearance!'],
        death: ['AAAAAH! BLUE SCREEN OF DEATH!', 'NOOO! MY HARD DRIVE IS CORRUPTED!'],
      };
      this.speak(this.pickLine(lines[context] || lines.select), {
        ...heroPitches.dan_biggle,
        force: context === 'ready' || context === 'levelup' || context === 'death',
      });
      return;
    }

    if (typeId === 'tyler_pitterle') {
      const lines = {
        ready: [
          'Yo bro, Tyler Pitterle dropping in! Three-sixty nose manual to backside fakie, straight bolts!',
          'Stoked to shred! About to pull a switch nollie hardflip into a backside tailslide!'
        ],
        select: [
          'Gnarly! Wanna see a three-sixty nose manual to backside fakie over that dumpster?',
          'Super steezy, bro! Just waxed the curb for a switch crooked grind to kickflip out!',
          'Keep it gnarly! Nollie inward heelflip to revert, landed it clean bolts!',
          'Sick line, dude! Varials, tre-flips, darkslides, whatever you need!'
        ],
        move: [
          'Pushing mongo into a three-sixty nose manual to backside fakie!',
          'Carving over there, switch stance nose-grind all day!',
          'Shredding down the alley, fakie bigspin to boardslide!'
        ],
        attack: [
          'Catch a razor-tail three-sixty tre-flip straight to the shins, bro!',
          'Dropping a gnarly backside smith grind right on your head!',
          'Switch laser flip to darkslide! You just got totally bodied!'
        ],
        levelup: ['Super stoked! Tyler Pitterle leveled up! Unlocked the switch nine-hundred McTwist to fakie!'],
        death: ['AAAAAH! I WHEEL-BIT ON A FAKIE THREE-SIXTY NOSE MANUAL!', 'NOOO! TOTAL CREDIT CARD! MY DECK SNAPPED IN HALF!'],
      };
      this.speak(this.pickLine(lines[context] || lines.select), {
        ...heroPitches.tyler_pitterle,
        force: context === 'ready' || context === 'levelup' || context === 'death',
      });
      return;
    }

    if (typeId === 'matt_kelly') {
      if (context === 'ready' || context === 'levelup') this.tacoBellBong();
      const lines = {
        ready: [
          'Live Mas! Bow down to the Taco King! Matt Kelly pulling through the Taco Bell drive-thru!',
          'Fourthmeal has arrived! Extra Baja Blast and a twelve-pack of Doritos Locos Tacos!'
        ],
        select: [
          'Yo, make it supreme! Cheesy Gordita Crunch with extra Fire Sauce!',
          'Welcome to the Taco King court! Can I get a Crunchwrap Supreme and a large Baja Blast Freeze?',
          'Beefy Five-Layer Burrito, Nacho Fries, and twenty packets of Diablo Sauce, Live Mas!',
          'Double-Decker Taco Supreme, no lettuce, extra nacho cheese! Let us eat!'
        ],
        move: [
          'Pulling up to the second window, Live Mas!',
          'Heading to the Taco Bell drive-thru for Fourthmeal!',
          'Crunchwrap Supreme on the move, extra sour cream!'
        ],
        attack: [
          'Catch a blazing Diablo Sauce packet straight to the face!',
          'Think outside the bun! You are getting Crunchwrapped!',
          'Baja Blast overload! Feel the wrath of the Mexican Pizza!'
        ],
        levelup: ['Live Mas! The Taco King leveled up! Unlocked the Volcano Burrito and infinite Baja Blast!'],
        death: ['AAAAAH! THEY FORGOT MY NACHO FRIES AND MY BAJA BLAST!', 'NOOO! MY CHEESY GORDITA CRUNCH HIT THE FLOOR!'],
      };
      this.speak(this.pickLine(lines[context] || lines.select), {
        ...heroPitches.matt_kelly,
        force: context === 'ready' || context === 'levelup' || context === 'death',
      });
      return;
    }

    if (typeId === 'jason_schmidt') {
      const lines = {
        ready: ['Hic... Jason Schmidt here! Hold my beer while I duct tape this jet engine back on!', 'Drunk aircraft mechanic reporting! I only had six tallboys before signing the FAA logbook!'],
        select: ['Psst... hic... I already signed the flight log, she is totally safe to fly!', 'Three leftover bolts? Eh, weight reduction! Pass me another tallboy!', 'Hold my beer and watch me fix this alley with a torque wrench!', 'Who is flying this plane? Probably fine, let me cook!'],
        move: ['Stumbling down the tarmac, watch for the FAA!', 'Heading to the hangar, hold my brewski!', 'Say less, bringing the zip ties and a forty ounce!'],
        attack: ['Catch this aircraft torque wrench to the dome! Hic!', 'Cleared for takeoff, bro is cooked!', 'Signing off your flight log permanently!'],
        levelup: ['Hic! Jason Schmidt leveled up! Double tallboys and heavy duty aviation tape!'],
        death: ['AAAAAH! THE FAA BREATHALYZER! SCATTER!', 'NOOO! I SPILLED MY TALLBOY AND THE ENGINE FELL OFF!'],
      };
      this.speak(this.pickLine(lines[context] || lines.select), {
        ...heroPitches.jason_schmidt,
        force: context === 'ready' || context === 'levelup' || context === 'death',
      });
      return;
    }

    if (typeId in heroPitches) {
      const name = unitName || typeId.replace('_', ' ');
      const shortCity = mapName.split(',')[0];
      const lines = {
        ready: [`${name} just pulled up to ${shortCity}! Got a quarter? Let me cook!`, `${name} is running this alley, that is what I am talking about!`],
        select: [`${name} ready! Can you spare fifty cents for some Taco Bell?`, `Sheesh, who owns this alley?`, `Got any spare change? Let us run ${shortCity}!`, `Let me cook, boss!`],
        move: ['Say less, rolling down the alley!', 'Leading the bums, built different!', 'Big vibes, got it covered!'],
        attack: ['Time for bussin Diablo Sauce!', 'They are absolutely cooked, empty your pockets!', 'Watch me collapse their whole block, sheesh!'],
        levelup: [`Sheesh! ${name} leveled up! Free quarters for everybody!`],
        death: [`AAAAAH! GET ME SOME BAJA BLAST!`, `NOOO! ${name} IS ABSOLUTELY COOKED!`, `AAAAAH! DO NOT TOUCH MY CARDBOARD FORT!`],
      };
      this.speak(this.pickLine(lines[context] || lines.select), {
        ...heroPitches[typeId],
        force: context === 'ready' || context === 'levelup' || context === 'death',
      });
      return;
    }

    // Rivals & Creeps ridiculous death yells!
    if (context === 'death') {
      const lines = [
        'AAAAAH! BRO REALLY COOKED ME!',
        'NOOO! THAT WAS NOT BUSSIN!',
        'AAAAAH! TELL MY MOM I TRIED!',
        'AAAARGH! I AM DONE FOR REAL FOR REAL!',
      ];
      this.speak(this.pickLine(lines), { pitch: 0.62 + Math.random() * 0.24, rate: 0.98, voiceSlot: Math.floor(Math.random() * 4), force: false });
    }
  }

  // Dramatic falling Wilhelm-style synthesized death yell!
  deathYell() {
    this.tone(420 + Math.random() * 120, 125, 0.42, 'sawtooth', 0.09);
    this.noiseBurst(0.32, 1100, 2.5, 0.05, 0.02);
  }

  // Crisp shattering glass bottle SFX!
  glassShatter() {
    this.noiseBurst(0.16, 4200, 1.4, 0.09, 0);
    this.tone(2400 + Math.random() * 600, 1200, 0.08, 'triangle', 0.06, 0.01);
    this.tone(3600 + Math.random() * 700, 1900, 0.07, 'sine', 0.05, 0.035);
    this.tone(1800 + Math.random() * 500, 900, 0.09, 'triangle', 0.04, 0.06);
  }

  // Noise burst helper for gravelly throat/raspy vocal texture
  noiseBurst(duration, filterFreq, q, gainVal, delay = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, now);
    filter.Q.setValueAtTime(q, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + duration);
  }

  // Gravelly, raspy, crusty bum throat-grunt / smoker's rasp for Can Collectors & street units
  crustyGrunt(intensity = 1) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastVoiceTime < 260) return;
    this.lastVoiceTime = nowMs;

    const now = ctx.currentTime;
    const dur = 0.16 + Math.random() * 0.10;
    const base = 76 + Math.random() * 22;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(base * 1.08, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.74, now + dur);

    // Vocal-fry rattle LFO
    const fry = ctx.createOscillator();
    const fryGain = ctx.createGain();
    fry.frequency.setValueAtTime(34 + Math.random() * 14, now);
    fryGain.gain.setValueAtTime(14, now);
    fry.connect(fryGain);
    fryGain.connect(osc.frequency);

    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(420 + Math.random() * 140, now);
    formant.Q.setValueAtTime(2.6, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.065 * intensity, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(formant);
    formant.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    fry.start(now);
    osc.stop(now + dur);
    fry.stop(now + dur);

    // Raspy smoker's breath grit
    this.noiseBurst(dur * 0.8, 560, 3.2, 0.032 * intensity, 0.015);
  }

  // Gross, wheezy, phlegmy old-man grunt for Hans Moleman!
  molemanGrunt(intensity = 1) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastVoiceTime < 220) return;
    this.lastVoiceTime = nowMs;

    const now = ctx.currentTime;
    const dur = 0.24 + Math.random() * 0.14;
    const base = 92 + Math.random() * 24;

    // Croaky vocal cords oscillator through nasal formant filter
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(base * 1.12, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.72, now + dur);

    // Wobble LFO for wet, raspy phlegm rattle
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.setValueAtTime(28 + Math.random() * 14, now);
    lfoGain.gain.setValueAtTime(16, now);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(520 + Math.random() * 160, now);
    formant.Q.setValueAtTime(3.2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.09 * intensity, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(formant);
    formant.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    lfo.start(now);
    osc.stop(now + dur);
    lfo.stop(now + dur);

    // Wet raspy wheeze layer
    this.noiseBurst(dur * 0.85, 680, 4.5, 0.045 * intensity, 0.02);
  }

  // Aggressive, loud, gravelly yell/bark for The Warthog!
  warthogYell(intensity = 1) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastVoiceTime < 220) return;
    this.lastVoiceTime = nowMs;

    const now = ctx.currentTime;
    const dur = 0.28 + Math.random() * 0.14;
    const startFreq = 165 + Math.random() * 45;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.linearRampToValueAtTime(startFreq * 1.32, now + dur * 0.35);
    osc.frequency.exponentialRampToValueAtTime(startFreq * 0.68, now + dur);

    const growlLfo = ctx.createOscillator();
    const growlGain = ctx.createGain();
    growlLfo.frequency.setValueAtTime(42, now);
    growlGain.gain.setValueAtTime(22, now);
    growlLfo.connect(growlGain);
    growlGain.connect(osc.frequency);

    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(980 + Math.random() * 240, now);
    formant.Q.setValueAtTime(2.2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.11 * intensity, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(formant);
    formant.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    growlLfo.start(now);
    osc.stop(now + dur);
    growlLfo.stop(now + dur);

    // Aggressive shouted grit burst
    this.noiseBurst(dur * 0.75, 1350, 2.0, 0.055 * intensity, 0.01);
  }

  ensureContext() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  tone(freq, endFreq, duration, type = 'triangle', gainVal = 0.08, delay = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  click() {
    // Crisp, satisfying tactile UI pop (clean double-transient chime — feels snappy & professional!)
    this.tone(620, 960, 0.036, 'sine', 0.065, 0);
    this.tone(1180, 740, 0.028, 'triangle', 0.032, 0.012);
  }

  selectPop(isHero = false) {
    // Distinct warm confirmation pop when selecting a unit, hero, or building
    const base = isHero ? 580 : 480;
    this.tone(base, base * 1.48, 0.052, 'sine', 0.072, 0);
    this.tone(base * 1.5, base * 1.9, 0.045, 'triangle', 0.038, 0.028);
  }

  order() {
    // Clean, crisp 2-tone RTS order confirmation pop
    this.tone(520, 760, 0.048, 'sine', 0.06, 0);
    this.tone(760, 920, 0.055, 'triangle', 0.035, 0.032);
  }

  attackOrder() {
    // Tight tactical red-ping pop for attack orders
    this.tone(360, 220, 0.065, 'triangle', 0.068, 0);
    this.tone(240, 150, 0.07, 'sawtooth', 0.038, 0.025);
  }

  hit() {
    const now = performance.now();
    if (now - this.lastHitTime < 90) return;
    this.lastHitTime = now;
    this.tone(170 + Math.random() * 60, 70, 0.07, 'square', 0.045);
  }

  trashThrow() {
    // Warthog flying garbage bag whoosh + tin can clink!
    this.tone(340, 130, 0.13, 'sawtooth', 0.05);
    this.tone(1120, 880, 0.06, 'square', 0.025, 0.04);
  }

  trashSplat() {
    // Garbage bag landing splat + metal rattle
    this.tone(120, 52, 0.11, 'sawtooth', 0.06);
    this.tone(760, 420, 0.08, 'triangle', 0.035, 0.03);
  }

  tacoBellBong() {
    // Iconic resonant Taco Bell chime when KFC/Taco Bell completes or spawns Hans Moleman!
    this.tone(246.94, 245, 0.85, 'sine', 0.11, 0);
    this.tone(493.88, 491, 0.65, 'triangle', 0.055, 0);
    this.tone(740, 735, 0.4, 'sine', 0.025, 0.01);
  }

  librarySpawn() {
    // Crisp civic library chime when spawning The Warthog or Cardboard Prophet
    this.tone(659.25, 659.25, 0.14, 'sine', 0.065, 0);
    this.tone(880, 880, 0.22, 'sine', 0.07, 0.1);
  }

  wallClank() {
    this.tone(190, 95, 0.12, 'square', 0.07);
    this.tone(410, 220, 0.09, 'triangle', 0.05, 0.03);
  }

  gold() {
    // Crisp cash register ka-ching!
    this.tone(980, 1480, 0.08, 'sine', 0.055);
    this.tone(1480, 1980, 0.14, 'triangle', 0.045, 0.06);
  }

  buildComplete() {
    this.tone(392, 392, 0.12, 'triangle', 0.07, 0);
    this.tone(523, 523, 0.18, 'triangle', 0.08, 0.11);
  }

  hammerTap() {
    this.tone(240 + Math.random() * 70, 95, 0.06, 'square', 0.035);
    this.noiseBurst(0.05, 1600, 1.8, 0.03, 0);
  }

  buildingCollapse() {
    // Deep multi-stage demolition rumble + cracking concrete + final crash!
    this.tone(92, 34, 0.95, 'sawtooth', 0.12, 0);
    this.noiseBurst(0.55, 380, 0.9, 0.11, 0.02);
    this.noiseBurst(0.45, 720, 1.2, 0.09, 0.28);
    this.tone(110, 28, 0.65, 'triangle', 0.13, 0.58);
    this.noiseBurst(0.75, 480, 0.8, 0.13, 0.62);
  }

  unitReady() {
    this.tone(440, 587, 0.14, 'triangle', 0.07);
  }

  spellCast() {
    this.tone(520, 1180, 0.25, 'sine', 0.08);
    this.tone(260, 640, 0.28, 'triangle', 0.06, 0.04);
  }

  ultimateNova() {
    this.tone(110, 55, 0.55, 'sawtooth', 0.1, 0);
    this.tone(330, 880, 0.45, 'triangle', 0.08, 0.05);
    this.tone(660, 1320, 0.4, 'sine', 0.06, 0.14);
  }

  planeDive() {
    // Screaming Doppler aircraft engine dive whine!
    this.tone(680, 145, 0.85, 'sawtooth', 0.1, 0);
    this.tone(340, 82, 0.85, 'triangle', 0.09, 0.03);
    this.noiseBurst(0.75, 920, 0.7, 0.07, 0);
  }

  c4Explosion() {
    // Colossal C4 sub-bass concussion + crackling fireball roar!
    this.tone(135, 24, 0.95, 'sawtooth', 0.18, 0);
    this.tone(78, 18, 1.05, 'triangle', 0.2, 0.02);
    this.noiseBurst(0.42, 320, 0.65, 0.19, 0);
    this.noiseBurst(0.85, 680, 0.85, 0.15, 0.08);
    this.noiseBurst(0.65, 1400, 1.1, 0.09, 0.16);
  }

  burritoBeep(high = false) {
    const f = high ? 1480 : 1040;
    this.tone(f, f, high ? 0.14 : 0.08, 'square', 0.08, 0);
  }

  toiletFlood() {
    // Violently gurgling plumbing eruption + rushing tidal wave splash!
    this.tone(180, 65, 0.48, 'sawtooth', 0.11, 0);
    this.noiseBurst(1.15, 540, 0.9, 0.14, 0.04);
    this.noiseBurst(0.95, 1350, 0.7, 0.11, 0.18);
    this.tone(240, 420, 0.45, 'sine', 0.08, 0.12);
  }

  cyberZap() {
    // High-voltage Mainframe Electro-Hack crackling lightning chorus!
    this.tone(1320, 220, 0.22, 'sawtooth', 0.11, 0);
    this.tone(880, 1760, 0.18, 'square', 0.08, 0.06);
    this.tone(1560, 180, 0.32, 'sawtooth', 0.1, 0.14);
    this.noiseBurst(0.45, 2400, 1.4, 0.11, 0.02);
  }

  levelUp() {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, i) => this.tone(n, n * 1.02, 0.22, 'triangle', 0.09, i * 0.09));
  }

  alert() {
    this.tone(480, 360, 0.15, 'sawtooth', 0.07);
    this.tone(480, 340, 0.18, 'sawtooth', 0.07, 0.18);
  }

  error() {
    this.tone(160, 115, 0.12, 'sawtooth', 0.06);
  }

  horn() {
    this.tone(196, 196, 0.35, 'sawtooth', 0.06, 0);
    this.tone(293.66, 293.66, 0.55, 'sawtooth', 0.07, 0.28);
  }

  // === RIDICULOUS 8-BIT NES CHIPTUNE LOBBY ANTHEM ("ALLEY BOUNCE 1989") ===
  _midiHz(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }

  _chipNote(freq, dur, type = 'square', vol = 0.045, slideTo = null) {
    const ctx = this.ensureContext();
    if (!ctx || !freq || this.muted || this.lobbyMusicMuted) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), now + dur);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.015);
  }

  // Warm dark cinematic synth voice (smooth low-pass filter, soft attack, zero harsh buzz!)
  _heavyNote(freq, dur, type = 'sawtooth', vol = 0.048, cutoff = 460, slideTo = null) {
    const ctx = this.ensureContext();
    if (!ctx || !freq || this.muted || this.lobbyMusicMuted) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(28, slideTo), now + dur);
    }
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(140, cutoff * 0.55), now + dur);
    filter.Q.value = 0.85;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.028);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  setLobbyMood(mood = 'normal') {
    const next = mood === 'easy' || mood === 'hard' ? mood : 'normal';
    const changed = this.lobbyMood !== next;
    this.lobbyMood = next;
    if (this.muted || this.lobbyMusicMuted) return;
    if (this.lobbyMusicTimer) {
      if (changed) {
        this.stopLobbyMusic();
        this.lobbyStep = 0;
        this.startLobbyMusic(next);
      }
    } else {
      this.lobbyStep = 0;
      this.startLobbyMusic(next);
    }
  }

  startLobbyMusic(moodOverride = null) {
    if (moodOverride === 'easy' || moodOverride === 'normal' || moodOverride === 'hard') {
      this.lobbyMood = moodOverride;
    }
    if (this.lobbyMusicTimer) return;
    if (this.muted || this.lobbyMusicMuted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const mood = this.lobbyMood || 'normal';

    // === 1. EASY: "CURBSIDE LO-FI CHILL" (~78 BPM warm sine/triangle sunset groove) ===
    const easyTrack = {
      stepMs: 192,
      lead: [
        76, 0, 0, 79, 0, 0, 74, 0, 72, 0, 0, 0, 69, 0, 72, 0,
        74, 0, 0, 72, 0, 0, 69, 0, 67, 0, 0, 0, 0, 0, 72, 0,
        77, 0, 0, 76, 0, 0, 72, 0, 74, 0, 0, 72, 0, 0, 69, 0,
        71, 0, 0, 74, 0, 0, 76, 0, 72, 0, 0, 0, 0, 0, 0, 0,
      ],
      bass: [
        48, 0, 0, 0, 0, 0, 48, 0, 45, 0, 0, 0, 0, 0, 45, 0,
        41, 0, 0, 0, 0, 0, 41, 0, 43, 0, 0, 0, 43, 0, 47, 0,
        41, 0, 0, 0, 0, 0, 45, 0, 48, 0, 0, 0, 0, 0, 45, 0,
        43, 0, 0, 0, 47, 0, 0, 0, 48, 0, 0, 0, 0, 0, 43, 0,
      ],
      chords: [
        [60, 64, 67, 71], null, null, null, null, null, null, null,
        [57, 60, 64, 67], null, null, null, null, null, null, null,
        [53, 57, 60, 64], null, null, null, null, null, null, null,
        [55, 59, 62, 67], null, null, null, null, null, null, null,
        [53, 57, 60, 64], null, null, null, null, null, null, null,
        [60, 64, 67, 71], null, null, null, null, null, null, null,
        [55, 59, 62, 69], null, null, null, null, null, null, null,
        [60, 64, 67, 71], null, null, null, null, null, null, null,
      ],
    };

    // === 2. NORMAL: "WEST COAST ALLEY CRUISE" (~99 BPM GTA San Andreas / G-Funk street beat!) ===
    const normalTrack = {
      stepMs: 152,
      // Bouncy G-minor Moog funk bassline
      bass: [
        43, 0, 0, 43, 0, 0, 46, 0, 48, 0, 46, 0, 43, 0, 41, 0,
        43, 0, 0, 43, 0, 46, 48, 0, 50, 0, 48, 0, 46, 0, 43, 0,
        48, 0, 0, 48, 0, 0, 50, 0, 51, 0, 50, 0, 48, 0, 46, 0,
        45, 0, 0, 45, 0, 48, 50, 0, 43, 0, 41, 0, 43, 0, 0, 0,
      ],
      // Warm Rhodes electric piano minor-7th offbeat stabs
      chords: [
        null, null, [55, 58, 62, 65], null, null, null, null, null,
        null, null, [55, 58, 62, 65], null, null, null, [53, 57, 60, 65], null,
        null, null, [55, 58, 62, 65], null, null, null, null, null,
        null, null, [58, 62, 65, 69], null, null, null, null, null,
        null, null, [60, 63, 67, 70], null, null, null, null, null,
        null, null, [60, 63, 67, 70], null, null, null, [58, 62, 65, 69], null,
        null, null, [57, 60, 62, 66], null, null, null, null, null,
        null, null, [55, 58, 62, 65], null, null, null, null, null,
      ],
      // Smooth West Coast gliding synth lead (pure sine/triangle, zero shrill chiptune honks!)
      lead: [
        0, 0, 0, 0, 67, 0, 70, 0, 72, 0, 70, 0, 67, 0, 0, 0,
        0, 0, 65, 67, 70, 0, 0, 0, 74, 0, 72, 0, 70, 0, 67, 0,
        0, 0, 0, 0, 72, 0, 75, 0, 74, 0, 72, 0, 70, 0, 67, 0,
        69, 0, 0, 70, 74, 0, 72, 0, 67, 0, 0, 0, 0, 0, 0, 0,
      ],
    };

    // === 3. HARD: "DARK BOSS WARPATH" (~108 BPM deep cinematic war drums, warm sub-bass & dark brass horns!) ===
    const hardTrack = {
      stepMs: 138,
      // Deep pulsing bassline in D minor (warm, menacing, spacious — zero shrill buzzing!)
      bass: [
        38, 0, 0, 38, 0, 0, 41, 0, 38, 0, 0, 38, 0, 43, 41, 0,
        38, 0, 0, 38, 0, 0, 45, 0, 43, 0, 41, 0, 36, 0, 38, 0,
        34, 0, 0, 34, 0, 0, 38, 0, 36, 0, 0, 36, 0, 41, 36, 0,
        38, 0, 0, 38, 0, 43, 41, 0, 38, 0, 36, 0, 38, 0, 0, 0,
      ],
      // Deep cinematic dark brass power swells (long resonant sustains on bar hits!)
      brass: [
        [38, 45, 50], null, null, null, null, null, null, null,
        [38, 45, 53], null, null, null, null, null, null, null,
        [38, 45, 50], null, null, null, null, null, null, null,
        [36, 43, 48], null, null, null, [38, 45, 50], null, null, null,
        [34, 41, 46], null, null, null, null, null, null, null,
        [36, 43, 48], null, null, null, null, null, null, null,
        [38, 45, 50], null, null, null, [36, 43, 48], null, null, null,
        [38, 45, 50], null, null, null, null, null, null, null,
      ],
      // Moody dark synth melody (smooth filtered triangle/sine in warm mid-low register)
      lead: [
        50, 0, 0, 0, 53, 0, 0, 0, 57, 0, 0, 55, 53, 0, 50, 0,
        0, 0, 50, 0, 53, 0, 57, 0, 55, 0, 0, 53, 52, 0, 50, 0,
        46, 0, 0, 0, 50, 0, 53, 0, 55, 0, 0, 0, 53, 0, 50, 0,
        50, 0, 0, 53, 55, 0, 53, 0, 50, 0, 0, 0, 0, 0, 0, 0,
      ],
    };

    const stepMs = mood === 'easy' ? easyTrack.stepMs : mood === 'hard' ? hardTrack.stepMs : normalTrack.stepMs;

    const tick = () => {
      if (this.muted || this.lobbyMusicMuted) {
        this.stopLobbyMusic();
        return;
      }
      const s = this.lobbyStep % 64;
      this.lobbyStep++;
      const beat = s % 16;

      if (mood === 'easy') {
        // Warm Rhodes-style chill pads + mellow sine melody + laid-back lo-fi brush beat
        const l = easyTrack.lead[s];
        if (l > 0) {
          this._chipNote(this._midiHz(l), 0.34, 'sine', 0.036);
          this._chipNote(this._midiHz(l - 12), 0.28, 'triangle', 0.014);
        }
        const b = easyTrack.bass[s];
        if (b > 0) {
          this._chipNote(this._midiHz(b), 0.36, 'triangle', 0.055);
        }
        const ch = easyTrack.chords[s];
        if (ch) {
          for (const note of ch) {
            this._chipNote(this._midiHz(note), 0.85, 'sine', 0.015);
          }
        }
        if (beat === 0 || beat === 10) {
          this._chipNote(105, 0.12, 'sine', 0.065, 42);
        }
        if (beat === 4 || beat === 12) {
          this.noiseBurst(0.055, 1600, 0.8, 0.022);
        } else if (beat % 4 === 2) {
          this.noiseBurst(0.02, 5200, 1.8, 0.01);
        }
        return;
      }

      if (mood === 'hard') {
        // Dark cinematic war-drums, deep warm sub-bass, rich low-passed brass swells & moody minor lead!
        const b = hardTrack.bass[s];
        if (b > 0) {
          this._heavyNote(this._midiHz(b), 0.24, 'sawtooth', 0.046, 380);
          this._chipNote(this._midiHz(b), 0.26, 'sine', 0.085);
        }

        const br = hardTrack.brass[s];
        if (br) {
          for (const note of br) {
            this._heavyNote(this._midiHz(note), 0.85, 'sawtooth', 0.022, 440);
          }
        }

        const l = hardTrack.lead[s];
        if (l > 0) {
          const hz = this._midiHz(l);
          this._heavyNote(hz, 0.42, 'triangle', 0.048, 720);
          this._heavyNote(hz * 0.5, 0.42, 'sine', 0.032, 420);
        }

        // Deep chest-thumping war drums & low taiko toms (zero harsh high-frequency hiss!)
        if (beat === 0 || beat === 6 || beat === 8 || beat === 14) {
          this._chipNote(96, 0.16, 'sine', 0.13, 30);
          this._chipNote(68, 0.12, 'triangle', 0.06, 28);
        }
        if (beat === 4 || beat === 12) {
          this._chipNote(142, 0.12, 'triangle', 0.09, 52);
          this.noiseBurst(0.11, 780, 0.65, 0.048);
        } else if (beat === 3 || beat === 11) {
          this._chipNote(118, 0.09, 'sine', 0.06, 58);
        }
        return;
      }

      // NORMAL: Smooth ~99 BPM West Coast G-Funk Street Beat (Moog bass + Rhodes stabs + mellow synth glide + boom-bap!)
      const b = normalTrack.bass[s];
      if (b > 0) {
        this._heavyNote(this._midiHz(b), 0.24, 'sawtooth', 0.044, 410);
        this._chipNote(this._midiHz(b), 0.26, 'sine', 0.075);
      }

      const ch = normalTrack.chords[s];
      if (ch) {
        for (const note of ch) {
          this._heavyNote(this._midiHz(note), 0.36, 'triangle', 0.022, 920);
        }
      }

      const l = normalTrack.lead[s];
      if (l > 0) {
        const hz = this._midiHz(l);
        this._heavyNote(hz, 0.34, 'sine', 0.036, 1250, hz * 1.008);
        this._heavyNote(hz * 0.5, 0.3, 'triangle', 0.016, 680);
      }

      // Crisp West Coast Boom-Bap drums
      if (beat === 0 || beat === 7 || beat === 10) {
        this._chipNote(112, 0.12, 'sine', 0.1, 36);
      }
      if (beat === 4 || beat === 12) {
        this.noiseBurst(0.08, 1650, 0.9, 0.046);
        this._chipNote(190, 0.06, 'triangle', 0.05, 88);
      } else if (beat % 2 === 0) {
        this.noiseBurst(0.022, 4600, 1.8, 0.014);
      }
    };

    tick();
    this.lobbyMusicTimer = setInterval(tick, stepMs);
  }

  stopLobbyMusic() {
    if (this.lobbyMusicTimer) {
      clearInterval(this.lobbyMusicTimer);
      this.lobbyMusicTimer = null;
    }
  }

  toggleLobbyMusic() {
    this.lobbyMusicMuted = !this.lobbyMusicMuted;
    if (this.lobbyMusicMuted) {
      this.stopLobbyMusic();
    } else {
      this.startLobbyMusic();
    }
    return !this.lobbyMusicMuted;
  }
}

export const sound = new SoundEngine();
