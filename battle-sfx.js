/* ─────────────────────────────────────────────────────────────
   battle-sfx.js — 戰鬥打擊／防禦音效（SF3_打擊防禦音效 31 個 WAV）
   2026-12-18

   用法（挑戰頁）：
     BattleSfx.swing(petKey)           寵物出手（揮擊）
     BattleSfx.hit(monKey, isBoss)     打到怪物
     BattleSfx.kill(monKey, isBoss)    擊殺怪物（必殺能量 + 怪物終結聲）
     BattleSfx.defend(monKey, isBoss)  答錯時怪物衝過來、寵物格擋
     BattleSfx.boss(monKey)            BOSS 登場重擊
   回傳 true = 已用 WAV 播放；false = 未載入／音效關閉 → 呼叫端用原本合成音 fallback。

   · WAV 由 Juice 的 AudioContext 解碼播放（共用 master gain 與 BGM duck），受 SND.on() 控制。
   · 音效檔在 sfx/battle/（ASCII 檔名，避免中文路徑在 CDN 上編碼出錯）。
   · 映射規則：每隻怪物 3 個聲（被打 hit／被殺 kill／防禦 defend，按屬性＋體型＋性格），
     每隻寵物 1 個出手聲；BOSS 一律加重（超重打擊 → 破防重砸）。
   ───────────────────────────────────────────────────────────── */
(function (w) {
  'use strict';

  var DIR = 'sfx/battle/';

  /* 31 個 WAV：key → 檔名（原名見 CREDITS.md） */
  var FILES = {
    /* 防禦 Block / Parry */
    guard_parry:  'guard_parry.wav',   /* 01_Parry_經典格擋 */
    guard_normal: 'guard_normal.wav',  /* 02_Guard_一般防禦 */
    guard_heavy:  'guard_heavy.wav',   /* 03_Guard_重防禦悶擋 */
    guard_metal:  'guard_metal.wav',   /* 04_Guard_金屬格擋碰撞 */
    guard_light:  'guard_light.wav',   /* 05_Guard_輕擋短防禦 */
    /* 打擊 Hit / Impact */
    hit_light1:   'hit_light1.wav',    /* 01_Hit_輕打擊1 */
    hit_mid1:     'hit_mid1.wav',      /* 02_Hit_中打擊1 */
    hit_heavy1:   'hit_heavy1.wav',    /* 03_Hit_重打擊1 */
    hit_xheavy1:  'hit_xheavy1.wav',   /* 04_Hit_超重打擊1 */
    hit_light2:   'hit_light2.wav',    /* 05_Hit_輕打擊2 */
    hit_mid2:     'hit_mid2.wav',      /* 06_Hit_中打擊2 */
    hit_heavy2:   'hit_heavy2.wav',    /* 07_Hit_重打擊2 */
    hit_xheavy2:  'hit_xheavy2.wav',   /* 08_Hit_超重打擊2 */
    slash_hit:    'slash_hit.wav',     /* 09_Hit_斬擊命中 */
    impact_slam:  'impact_slam.wav',   /* 10_Hit_衝擊摔擊 */
    hit_tiny:     'hit_tiny.wav',      /* 11_Hit_極短輕打 */
    hit_muffled:  'hit_muffled.wav',   /* 12_Hit_短悶擊 */
    hit_crisp1:   'hit_crisp1.wav',    /* 13_Hit_清脆擊打1 */
    hit_crisp2:   'hit_crisp2.wav',    /* 14_Hit_清脆擊打2 */
    slash_fast:   'slash_fast.wav',    /* 15_Hit_快速斬擊 */
    slam_heavy:   'slam_heavy.wav',    /* 16_Hit_重摔撞擊 */
    hit_punch:    'hit_punch.wav',     /* 17_Hit_拳擊碰撞 */
    hit_ult:      'hit_ult.wav',       /* 18_Hit_必殺能量擊中 */
    blast1:       'blast1.wav',        /* 19_Hit_爆裂重擊1 */
    blast2:       'blast2.wav',        /* 20_Hit_爆裂重擊2 */
    punch_short:  'punch_short.wav',   /* 21_Hit_短拳打擊 */
    punch_dull:   'punch_dull.wav',    /* 22_Hit_悶重拳擊 */
    slap_crisp:   'slap_crisp.wav',    /* 23_Hit_清脆拍擊 */
    slam_guardbreak: 'slam_guardbreak.wav', /* 24_Hit_破防重砸 */
    knockback:    'knockback.wav',     /* 25_Hit_擊飛重撞 */
    finisher:     'finisher.wav'       /* 26_Hit_終結重擊 */
  };

  /* 寵物出手聲（11 隻，按種族性格：龍／獅用爆裂、豹／鹿用斬擊、龜／鯨用悶重、鳥用清脆…） */
  var PET = {
    bamboo_panda:   'punch_short',   /* 竹熊貓：短拳 */
    fire_dragon:    'blast1',        /* 火龍：爆裂重擊 */
    fire_lion:      'hit_punch',     /* 火獅：拳擊碰撞 */
    forest_deer:    'slash_fast',    /* 森林鹿：快速斬擊 */
    galaxy_panther: 'slash_hit',     /* 星河豹：斬擊命中 */
    pegasus:        'hit_crisp1',    /* 飛馬：清脆擊打 */
    sea_turtle:     'punch_dull',    /* 海龜：悶重拳擊 */
    star_unicorn:   'hit_crisp2',    /* 星光獨角獸：清脆擊打 */
    thunder_bird:   'slap_crisp',    /* 雷鳥：清脆拍擊 */
    thunder_cat:    'hit_tiny',      /* 雷貓：極短輕打 */
    water_whale:    'impact_slam'    /* 水鯨：衝擊摔擊 */
  };

  /* 36 隻怪物：key → [被打 hit, 被殺 kill, 防禦 defend]
     屬性色調：森林＝悶／軟；熔岩＝重／爆；冰＝脆／玻璃；幽靈＝悶／空；機械＝金屬；
               沙漠＝乾／拳；海洋＝濕／軟；糖果＝脆／甜；天空＝電／利。 */
  var MON = {
    /* 森林 Forest */
    mud_blob:       ['punch_dull',   'slam_heavy',      'guard_heavy'],
    piranha:        ['slash_fast',   'knockback',       'guard_light'],
    spore:          ['hit_tiny',     'knockback',       'guard_light'],
    bee:            ['hit_light2',   'slam_heavy',      'guard_parry'],
    /* 熔岩 Lava */
    scorpion:       ['hit_mid1',     'slam_guardbreak', 'guard_metal'],
    lava:           ['hit_xheavy1',  'blast1',          'guard_metal'],
    fire_lizard:    ['hit_heavy1',   'blast2',          'guard_metal'],
    rock_turtle:    ['hit_heavy2',   'slam_guardbreak', 'guard_heavy'],
    /* 冰 Ice */
    snow:           ['hit_crisp1',   'knockback',       'guard_heavy'],
    penguin:        ['hit_crisp2',   'knockback',       'guard_normal'],
    ice_wolf:       ['slash_fast',   'blast2',          'guard_parry'],
    crystal_dragon: ['slash_hit',    'blast2',          'guard_metal'],
    /* 幽靈 Ghost */
    ghost:          ['hit_muffled',  'knockback',       'guard_normal'],
    mushroom:       ['hit_light2',   'slam_heavy',      'guard_light'],
    lantern:        ['hit_muffled',  'slam_heavy',      'guard_normal'],
    mummy:          ['hit_light2',   'knockback',       'guard_heavy'],
    /* 機械 Tech */
    robot:          ['hit_punch',    'slam_guardbreak', 'guard_metal'],
    gear:           ['hit_punch',    'blast1',          'guard_metal'],
    ufo:            ['hit_crisp1',   'blast1',          'guard_metal'],
    circuit_golem:  ['hit_punch',    'slam_guardbreak', 'guard_metal'],
    /* 沙漠 Desert */
    cactus:         ['hit_mid1',     'slam_heavy',      'guard_normal'],
    sandworm:       ['hit_mid2',     'knockback',       'guard_heavy'],
    cobra:          ['slash_fast',   'knockback',       'guard_parry'],
    sand_bird:      ['hit_light1',   'slam_heavy',      'guard_light'],
    /* 海洋 Ocean */
    octopus:        ['punch_short',  'impact_slam',     'guard_light'],
    angler:         ['hit_light1',   'impact_slam',     'guard_normal'],
    jellyfish:      ['hit_muffled',  'impact_slam',     'guard_normal'],
    crab:           ['slap_crisp',   'slam_heavy',      'guard_metal'],
    /* 糖果 Candy */
    gummy:          ['hit_crisp2',   'blast2',          'guard_light'],
    cupcake:        ['hit_tiny',     'finisher',        'guard_parry'],
    lollipop:       ['hit_crisp2',   'finisher',        'guard_light'],
    icecream:       ['hit_tiny',     'blast2',          'guard_parry'],
    /* 天空 Sky */
    cloud_sheep:    ['hit_light2',   'knockback',       'guard_light'],
    star_bird:      ['slash_fast',   'finisher',        'guard_parry'],
    thunder_cloud:  ['slap_crisp',   'finisher',        'guard_metal'],
    rainbow_bird:   ['slash_fast',   'finisher',        'guard_parry']
  };

  /* BOSS（首領，cur.s === 2）：一律加重，唔跟普通怪 */
  var BOSS = {
    hit:   'hit_xheavy2',      /* 超重打擊2 */
    kill:  'slam_guardbreak',  /* 破防重砸（1.2s） */
    def:   'guard_parry',      /* 經典格擋 */
    intro: 'hit_xheavy1'       /* 登場重擊 */
  };

  var DEF_MON = ['hit_mid1', 'knockback', 'guard_normal'];  /* 未登記的新怪 fallback */

  var buf = {}, loading = {};

  function on() { return !w.SND || w.SND.on(); }

  function load() {
    var J = w.Juice;
    if (!J || !J.ctx) return;
    var c = J.ctx();
    if (!c) return;
    for (var k in FILES) {
      if (buf[k] || loading[k]) continue;
      loading[k] = true;
      (function (k, url) {
        try {
          fetch(url).then(function (r) { if (!r.ok) throw 0; return r.arrayBuffer(); })
            .then(function (ab) { return c.decodeAudioData(ab); })
            .then(function (b) { buf[k] = b; })
            .catch(function () { loading[k] = false; });
        } catch (e) { loading[k] = false; }
      })(k, DIR + FILES[k]);
    }
  }

  /* 播放一個緩衝；at = 延遲秒數。回傳 true 代表真的播了。 */
  function play(key, gain, rate, at, duckMs) {
    if (!on()) return false;
    var J = w.Juice;
    if (!J || !J.ctx || !J.out) return false;
    var c = J.ctx();
    if (!c) return false;
    var b = buf[key];
    if (!b) { load(); return false; }
    try {
      var src = c.createBufferSource();
      src.buffer = b;
      if (rate && rate !== 1) src.playbackRate.value = rate;
      var g = c.createGain();
      g.gain.value = (gain == null ? 0.9 : gain);
      src.connect(g);
      g.connect(J.out());
      var t0 = c.currentTime + (at || 0);
      src.start(t0);
      if (J.duck) J.duck(Math.max(250, b.duration * 1000 / (rate || 1) + (at || 0) * 1000 + 60));
      return true;
    } catch (e) { return false; }
  }

  function mrow(k) { return MON[k] || DEF_MON; }

  function swing(petKey) {
    return play(PET[petKey] || 'slash_fast', 0.85);
  }
  function hit(monKey, boss) {
    var r = mrow(monKey);
    return play(boss ? BOSS.hit : r[0], boss ? 0.95 : 0.9);
  }
  function kill(monKey, boss) {
    var r = mrow(monKey);
    /* 第 3 下＝必殺：先「必殺能量擊中」再 130ms 後怪物終結重擊（兩層唔會撞到爆音） */
    var ok = play('hit_ult', 0.38, 1, 0, 900);
    if (play(boss ? BOSS.kill : r[1], 0.8, 1, 0.13, 1300)) ok = true;
    return ok;
  }
  function defend(monKey, boss) {
    var r = mrow(monKey);
    return play(boss ? BOSS.def : r[2], 0.85);
  }
  function boss(monKey) {
    return play(BOSS.intro, 0.7);
  }

  /* 第一次觸碰就開始背景預載（31 個 WAV 共 932KB） */
  ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
    w.addEventListener(ev, function () { load(); }, { once: true, passive: true });
  });

  w.BattleSfx = {
    preload: load,
    swing: swing, hit: hit, kill: kill, defend: defend, boss: boss,
    table: { pet: PET, mon: MON, boss: BOSS },
    state: function () {
      var n = 0, t = 0;
      for (var k in FILES) { t++; if (buf[k]) n++; }
      return { loaded: n, total: t };
    }
  };
})(window);
