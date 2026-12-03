/* ─────────────────────────────────────────────────────────────
   snd.js — 音效開關（三支 demo 共用）
   localStorage['dsh_sound'] = '1' | '0'
   頁面的音效入口只要加一句 if (!SND.on()) return;
   ───────────────────────────────────────────────────────────── */
(function (w) {
  'use strict';
  var KEY = 'dsh_sound';
  var btn = null;

  function on() {
    try { return localStorage.getItem(KEY) !== '0'; } catch (e) { return true; }
  }
  function set(v) {
    try { localStorage.setItem(KEY, v ? '1' : '0'); } catch (e) {}
    paint();
    if (v) tryPlay(); else tryPause();
  }
  function toggle() { set(!on()); }

  function paint() {
    if (!btn) return;
    var yes = on();
    btn.textContent = yes ? '🔊' : '🔇';
    btn.classList.toggle('off', !yes);
    btn.setAttribute('aria-label', yes ? '音效開' : '音效關');
    btn.title = yes ? '音效開（點一下關）' : '音效關（點一下開）';
  }

  function mount(host, style) {
    if (btn || !host) return btn;
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'sndBtn';
    btn.className = 'sndBtn';
    if (style) btn.setAttribute('style', style);
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      toggle();
    });
    host.appendChild(btn);
    paint();
    return btn;
  }

  function installStyles() {
    if (document.getElementById('snd-css')) return;
    var st = document.createElement('style');
    st.id = 'snd-css';
    st.textContent =
      '.sndBtn{appearance:none;border:1px solid rgba(255,255,255,.16);cursor:pointer;' +
      'width:40px;height:40px;border-radius:999px;background:rgba(15,23,42,.72);color:#e2e8f0;' +
      'font-size:18px;line-height:1;padding:0;display:inline-flex;align-items:center;' +
      'justify-content:center;font-family:inherit;transition:transform .1s, opacity .15s;' +
      'backdrop-filter:blur(4px)}' +
      '.sndBtn:hover{transform:scale(1.08)}' +
      '.sndBtn:active{transform:scale(.94)}' +
      '.sndBtn.off{opacity:.55}';
    document.head.appendChild(st);
  }

  /* ── 背景音樂 ──────────────────────────────────────────────
     SND.bgm('bgm_farm.mp3', 0.28, { start: 0 })
     · 瀏覽器不許自動播音，所以第一次使用者碰畫面/按鍵才開始播
     · 音效關掉時一併暫停；重新開啟會接回原本的進度
     · 切到別的頁籤（hidden）也暫停，回來再播
     · start：跳過前面的鋪陳（那些「空氣」），loop 時也從這裡接
     · 播放位置存在 sessionStorage，換頁（例如選完蛋重載）不會從頭播

     曲目授權（詳見 CREDITS.md）：
     · bgm_farm.mp3   = Kevin MacLeod《Magic Forest》 CC-BY 3.0（農場/社區/遊樂場）
     · bgm_battle.mp3 = Kevin MacLeod《Monkeys Spinning Monkeys》 CC-BY 3.0（挑戰頁）
     兩首均已重壓成 64kbps 單聲道以省流量。
     ────────────────────────────────────────────────────────── */
  var bgmEl = null, bgmWanted = false, bgmVolume = 0.35, unlocked = false;
  var bgmStart = 0, bgmSrc = '', bgmSaveT = null;
  var POS_KEY = 'dsh_bgm_pos';   /* '檔名|秒數' */

  function readPos(src) {
    try {
      var v = (sessionStorage.getItem(POS_KEY) || '').split('|');
      if (v[0] === src && v[1]) return parseFloat(v[1]) || 0;
    } catch (e) {}
    return 0;
  }
  function savePos() {
    if (!bgmEl || !bgmSrc) return;
    try { sessionStorage.setItem(POS_KEY, bgmSrc + '|' + Math.round(bgmEl.currentTime * 10) / 10); } catch (e) {}
  }

  function tryPlay() {
    if (!bgmEl || !bgmWanted || !unlocked || !on()) return;
    if (document.hidden) return;
    var p = bgmEl.play();
    if (p && p.catch) p.catch(function () {});
  }
  function tryPause() {
    if (bgmEl && !bgmEl.paused) bgmEl.pause();
  }
  function unlock() {
    if (unlocked) return;
    unlocked = true;
    tryPlay();
  }
  function bgm(src, vol, opt) {
    if (!src) return null;
    if (typeof vol === 'number') bgmVolume = vol;
    var startAt = (opt && typeof opt.start === 'number') ? opt.start : 0;
    if (!bgmEl) {
      bgmEl = document.createElement('audio');
      bgmEl.id = 'bgm';
      bgmEl.loop = false;          /* 自己處理 loop，才能每次都從 start 接 */
      bgmEl.preload = 'metadata';   /* 只載長度（fire loadedmetadata 供續播），不預載整首省流量 */
      bgmEl.volume = bgmVolume;
      bgmEl.setAttribute('playsinline', '');
      document.body.appendChild(bgmEl);
      bgmEl.addEventListener('ended', function () {
        bgmEl.currentTime = bgmStart;
        tryPlay();
      });
      bgmEl.addEventListener('loadedmetadata', function () {
        var pos = readPos(bgmSrc);
        var to = pos > bgmStart ? pos : bgmStart;
        if (to > 0 && to < (bgmEl.duration || 1e9) - 1) {
          try { bgmEl.currentTime = to; } catch (e) {}
        }
      });
      bgmSaveT = setInterval(savePos, 2000);
      w.addEventListener('pagehide', savePos);
      ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
        w.addEventListener(ev, unlock, { once: true, passive: true });
      });
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) { savePos(); tryPause(); } else tryPlay();
      });
    }
    if (bgmSrc !== src) {
      bgmSrc = src;
      bgmStart = startAt;
      bgmEl.src = src;
      try { bgmEl.load(); } catch (e) {}
    } else if (startAt && !bgmStart) {
      bgmStart = startAt;
    }
    bgmEl.volume = bgmVolume;
    bgmWanted = true;
    tryPlay();
    return bgmEl;
  }

  /* ── iOS 音訊解鎖：第一次觸碰，把所有 AudioContext 都喚醒 ─────────
     1. 建立/恢復一個臨時 Web Audio context，並播一段 0 音量的短音，
        強制 iOS Safari 從 suspended → running（這是官方標準的 unlock 手法）。
     2. 喚醒 Juice 的音效層（若有載入）。
     3. 背景音樂（<audio>）照舊由上面的 unlock() 啟動。 */
  function unlockAll() {
    try {
      var C = w.AudioContext || w.webkitAudioContext;
      if (C) {
        var c = new C();
        if (c.state === 'suspended') { try { c.resume(); } catch (e) {} }
        var o = c.createOscillator(), g = c.createGain();
        g.gain.value = 0.0001;
        o.connect(g); g.connect(c.destination);
        o.start(0); try { o.stop(0.02); } catch (e) {}
        setTimeout(function () { try { c.close(); } catch (e) {} }, 300);
      }
    } catch (e) {}
    if (w.Juice && w.Juice.fx) { try { w.Juice.fx('unlock'); } catch (e) {} }
    unlock();
  }
  ['pointerdown', 'touchstart', 'keydown'].forEach(function (ev) {
    w.addEventListener(ev, unlockAll, { once: true, passive: true });
  });

  // 音效開關改變時，跟著播/停背景音樂
  w.SND = { on: on, set: set, toggle: toggle, mount: mount, installStyles: installStyles,
            bgm: bgm, _onEnable: tryPlay, _bgmEl: function () { return bgmEl; } };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', installStyles);
  } else {
    installStyles();
  }
})(window);
