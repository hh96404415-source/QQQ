/* ──────────────────────────────────────────────────────────────
   player.js — 這部機屬於哪一位小朋友（一人一機）
   ──────────────────────────────────────────────────────────────
   規則（2026-11-14 家長定）：
   · 一部機只綁一位小朋友，登入一次就記住，之後開頁自動進去。
   · 機器上**沒有**「隨時換人」。要換人＝家長長按首頁標題解除綁定。
   · 名冊（姓名／乳名／6 位密碼）由家長在 Google Sheet 的 Users 表手動輸入。

   內部資料的做法（沿用）：
   不去改每一頁原有的 localStorage key（`dsh_stars`、`dsh_pet`…），
   綁定時把「當前這一位的所有 dsh_* 資料」整包存到 `dsh__p_<id>`，
   再把新那位的那包載回原本的 key。這樣四頁一行都不用改。
   `dsh__` 開頭的 key（__cur、__bind、__p_*）本身不算玩家資料，不會被搬。
   ────────────────────────────────────────────────────────────── */
(function () {
  var CUR = 'dsh__cur';
  var PKG = 'dsh__p_';
  var BIND = 'dsh__bind';

  /* 只在「未綁定 + 連不上名冊」時當示範用 */
  var PLAYERS = [
    { id: 'demo_a', name: '陳小明', nick: '小明', pet: '火苗龍', tag: '穩定進步型', emoji: '🐲' },
    { id: 'demo_b', name: '李美欣', nick: '美欣', pet: '竹筍熊', tag: '卡關型', emoji: '🐣' }
  ];

  /* session token 是「這部機」的憑證，不是小朋友資料——不能被 bind 換人時當資料清掉/搬走 */
  function isData(k) {
    if (k === 'dsh_sess') return false;
    return k.indexOf('dsh_') === 0 && k.indexOf('dsh__') !== 0;
  }

  function snapshot() {
    var o = {};
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (isData(k)) o[k] = localStorage.getItem(k);
    }
    return o;
  }

  function clearData() {
    var ks = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (isData(k)) ks.push(k);
    }
    ks.forEach(function (k) { localStorage.removeItem(k); });
  }

  function save(pid) {
    try { localStorage.setItem(PKG + pid, JSON.stringify(snapshot())); } catch (e) {}
  }

  function load(pid) {
    clearData();
    var box = {};
    try { box = JSON.parse(localStorage.getItem(PKG + pid) || '{}'); } catch (e) {}
    Object.keys(box).forEach(function (k) {
      try { localStorage.setItem(k, box[k]); } catch (e) {}
    });
  }

  function cur() {
    return localStorage.getItem(CUR) || '';
  }

  function bound() {
    var o = null;
    try { o = JSON.parse(localStorage.getItem(BIND) || 'null'); } catch (e) {}
    return o && o.id ? o : null;
  }

  function meta(id) {
    if (id) {
      for (var i = 0; i < PLAYERS.length; i++) if (PLAYERS[i].id === id) return PLAYERS[i];
      return { id: id, name: id, nick: id, emoji: '🐲', tag: '' };
    }
    var b = bound();
    if (b) {
      return {
        id: b.id,
        name: b.name || b.id,
        nick: b.nick || b.name || b.id,
        emoji: b.emoji || '🐲',
        tag: b.grade ? b.grade : '',
        family_id: b.family_id || 1
      };
    }
    var c = cur();
    for (var j = 0; j < PLAYERS.length; j++) if (PLAYERS[j].id === c) return PLAYERS[j];
    return { id: '', name: '未登入', nick: '未登入', emoji: '🐲', tag: '' };
  }

  /* 綁定這部機（登入成功時呼叫） */
  function bind(st) {
    if (!st || !st.id) return false;
    var prev = cur();
    if (prev && prev !== st.id) save(prev);
    load(st.id);
    localStorage.setItem(CUR, st.id);
    localStorage.setItem(BIND, JSON.stringify({
      id: String(st.id),
      name: st.name || '',
      nick: st.nick || st.name || '',
      emoji: st.emoji || '🐲',
      grade: st.grade || '',
      family_id: st.family_id || 1,
      t: Date.now()
    }));
    devTopUp();
    return true;
  }

  /* ── 開發者帳號：給滿滿的星星與時間，方便亂按測試 ──────────────
     判定：id = 3（名冊裡的「開發者」）或姓名含 開發／admin／test
     只會「補到 1000 顆 / 900 分鐘」，不會把已經更多的數字調低。
     ──────────────────────────────────────────────────────────── */
  var DEV_STARS = 1000;
  var DEV_MINUTES = 900;

  function isDev() {
    var b = bound();
    if (!b) return false;
    if (String(b.id) === '3') return true;
    return /開發|admin|test/i.test(b.name || '');
  }

  function devTopUp() {
    if (!isDev()) return false;
    try {
      var s = parseInt(localStorage.getItem('dsh_stars') || '0', 10) || 0;
      if (s < DEV_STARS) localStorage.setItem('dsh_stars', String(DEV_STARS));
      var t = null;
      try { t = JSON.parse(localStorage.getItem('dsh_time') || 'null'); } catch (e) {}
      if (!t || typeof t !== 'object') t = {};
      if ((t.earned || 0) < DEV_MINUTES) {
        var d = new Date();
        t.day = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
        t.earned = DEV_MINUTES;
        t.used = t.used || 0;
        t.star = t.star || 0;
        localStorage.setItem('dsh_time', JSON.stringify(t));
      }
      return true;
    } catch (e) { return false; }
  }

  /* 解除綁定（家長長按首頁標題） */
  function unbind() {
    var c = cur();
    if (c) save(c);
    localStorage.removeItem(CUR);
    localStorage.removeItem(BIND);
  }

  /* 舊 API 保留：登入頁以外不要用 */
  function switchTo(pid) {
    if (!pid || pid === cur()) return;
    save(cur());
    load(pid);
    localStorage.setItem(CUR, pid);
    location.reload();
  }

  function login(pid) {
    if (!pid || pid === cur()) return;
    save(cur());
    load(pid);
    localStorage.setItem(CUR, pid);
  }

  /* ── 雲端存檔（GAS 的 State 表）──────────────────────────────
     這台機的 localStorage 是「快取」，Sheet 才是「正本」。
     · 登入／第一次開頁：拉下來（雲端較新才覆蓋）
     · 加星星／餵食：1.2 秒後推上去（節流，避免連續答題一直打 GAS）
     · 回社區前：立刻推一次
     ───────────────────────────────────────────────────────────── */
  var GAS_DEFAULT = {
    url: 'https://script.google.com/macros/s/AKfycbydbycnfQsKkirktxFhKOB9p847SlW3e7Jd8oudLykEgkh_zp4ATPde4XIc476JcWNl/exec'
  };
  var SYNC_KEYS = ['dsh_stars', 'dsh_pet', 'dsh_pick', 'dsh_hw_done', 'dsh_time', 'dsh_time_cap', 'dsh_ans_log', 'dsh_fac'];
  var pushTimer = null, pushing = false;

  function gasCfg() {
    var c = {};
    try { c = JSON.parse(localStorage.getItem('dsh_qa') || '{}') || {}; } catch (e) { c = {}; }
    return { url: c.url || GAS_DEFAULT.url };
  }

  function post(body, cb) {
    var g = gasCfg();
    var payload = { action: body.action, user_id: body.user_id, state: body.state };
    /* 帶上孩子 session，state_get/state_put 要靠它驗身分 */
    var s = null;
    try { s = localStorage.getItem('dsh_sess') || ''; } catch (e) {}
    if (s) payload.session = s;
    fetch(g.url, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (d && d.ok) cb(null, d); else cb((d && d.error) || '存檔失敗', d);
    }).catch(function () { cb('連不上'); });
  }

  function pack() {
    var st = { v: 1 };
    SYNC_KEYS.forEach(function (k) {
      var v = localStorage.getItem(k);
      if (v !== null) st[k] = v;
    });
    try {   /* ans_log 只帶最近 80 筆，免得超過 Sheet 儲存格上限 */
      var a = JSON.parse(st.dsh_ans_log || '[]');
      if (a.length > 80) st.dsh_ans_log = JSON.stringify(a.slice(-80));
    } catch (e) {}
    return st;
  }

  function apply(st) {
    if (!st) return false;
    SYNC_KEYS.forEach(function (k) {
      if (typeof st[k] === 'string') { try { localStorage.setItem(k, st[k]); } catch (e) {} }
    });
    return true;
  }

  function pull(cb) {
    var b = bound();
    if (!b) return cb && cb('未綁定');
    post({ action: 'state_get', user_id: b.id }, function (err, d) {
      if (err) return cb && cb(err);
      cb && cb(null, d.state, Number(d.updated) || 0);
    });
  }

  function push(cb) {
    var b = bound();
    if (!b) return cb && cb('未綁定');
    if (pushing) return cb && cb('忙碌中');
    pushing = true;
    post({ action: 'state_put', user_id: b.id, state: pack() }, function (err, d) {
      pushing = false;
      if (!err) {
        try { localStorage.setItem('dsh__sync', String(d.updated || Date.now())); } catch (e) {}
      }
      cb && cb(err, d);
    });
  }

  function pushSoon(ms) {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () { push(); }, ms || 1500);
  }

  /* 開頁時拉雲端存檔；回傳 changed=true 表示有覆蓋本地，頁面要重畫 */
  function hydrate(cb) {
    var b = bound();
    if (!b) return cb && cb(null, false);
    if (sessionStorage.getItem('dsh__hyd')) return cb && cb(null, false);
    sessionStorage.setItem('dsh__hyd', '1');
    pull(function (err, st, upd) {
      if (err || !st) return cb && cb(err, false);
      var prev = Number(localStorage.getItem('dsh__sync') || 0);
      if (upd <= prev) return cb && cb(null, false);
      apply(st);
      try { localStorage.setItem('dsh__sync', String(upd)); } catch (e) {}
      devTopUp();
      cb && cb(null, true);
    });
  }

  /* ── 右上角的名字：只有一個，沒有下拉、不能換人 ── */
  function mount(host) {
    if (!host || document.getElementById('whoChip')) return;
    var m = meta();
    if (!m.id) return;

    var wrap = document.createElement('div');
    wrap.id = 'whoChip';
    wrap.className = 'whoChip';
    wrap.innerHTML = '<span class="whoBtn" title="' + m.name + '">' +
      '<span class="whoDot">' + m.emoji + '</span>' +
      '<span class="whoName">' + (m.nick || m.name) + '</span></span>';
    host.appendChild(wrap);
  }

  function installStyles() {
    if (document.getElementById('whoChipCss')) return;
    var s = document.createElement('style');
    s.id = 'whoChipCss';
    s.textContent = [
      '.whoChip{position:relative;display:inline-block;font-family:inherit}',
      '.whoChip .whoBtn{display:flex;align-items:center;gap:6px;padding:6px 12px 6px 8px;',
      '  border-radius:999px;border:1px solid rgba(255,255,255,.18);',
      '  background:rgba(15,23,42,.72);color:#e2e8f0;font-size:14px;font-weight:800;',
      '  cursor:default;user-select:none}',
      '.whoChip .whoDot{font-size:16px;line-height:1}'
    ].join('');
    document.head.appendChild(s);
  }

  window.Player = {
    players: PLAYERS,
    cur: cur,
    bound: bound,
    meta: meta,
    name: function () { var m = meta(); return m.nick || m.name; },
    fullName: function () { return meta().name; },
    bind: bind,
    unbind: unbind,
    switchTo: switchTo,
    login: login,
    pull: pull,
    push: push,
    pushSoon: pushSoon,
    hydrate: hydrate,
    isDev: isDev,
    devTopUp: devTopUp,
    syncInfo: function () { return { last: Number(localStorage.getItem('dsh__sync') || 0) }; },
    mount: function (host) { installStyles(); mount(host); }
  };

  /* 開頁就補（player.js 比頁面的主程式先載入，所以頁面讀 localStorage 時已經補好） */
  devTopUp();
})();
