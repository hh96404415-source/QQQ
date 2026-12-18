/* qa-audio.js — 題目語音（粵語→國語；英文題：英文選項→粵→國）
   設計：
   - 音檔全部預先生成（edge-tts），放在 jsDelivr CDN，$0 流量、不佔 Pages。
   - 每題附「逐字時間碼」→ 讀到哪個字，哪個字變色（卡拉 OK）。
   - 按了才讀；任何觸碰／換題／答題，立即停止（全站只有一個播放器）。
   - 播放走 Web Audio（AudioBufferSourceNode）→ iPhone「靜音開關」靜音不掉題目語音；
     Web Audio 不可用／抓取失敗時，才退回 <audio>（會受靜音開關影響，但至少能播）。
   對外：window.QAudio = { mount, play, stop, ready } */
(function () {
  /* 主：jsDelivr（快、有邊緣快取）；備：raw.githubusercontent（jsDelivr 未收錄時救急） */
  var CDNS = [
    'https://cdn.jsdelivr.net/gh/hh96404415-source/QQQ-audio@main/',
    'https://raw.githubusercontent.com/hh96404415-source/QQQ-audio/main/'
  ];
  var base = CDNS[0];
  /* manifest 會隨題庫更新（分桶／修正）；CDN 對固定路徑有長快取，
     所以用「版本化目錄」manifest/v2/ —— 改版時只改這裡的 v2→v3，快取自動失效。 */
  var MANS = [
    'https://raw.githubusercontent.com/hh96404415-source/QQQ-audio/main/manifest/v4/',
    'https://cdn.jsdelivr.net/gh/hh96404415-source/QQQ-audio@main/manifest/v4/',
    'https://raw.githubusercontent.com/hh96404415-source/QQQ-audio/main/manifest/v3/',
    'https://cdn.jsdelivr.net/gh/hh96404415-source/QQQ-audio@main/manifest/v3/',
    'https://raw.githubusercontent.com/hh96404415-source/QQQ-audio/main/manifest/v2/',
    'https://cdn.jsdelivr.net/gh/hh96404415-source/QQQ-audio@main/manifest/v2/'
  ];

  var cache = {};        /* bucketKey -> { qid: {disp, clips} } */
  var loading = {};
  var audio = new Audio();          /* fallback <audio>（iOS 靜音開關會靜音它） */
  audio.preload = 'auto';
  var pre = new Audio();            /* 預抓下一段，避免粵→國之間停頓 */
  pre.preload = 'auto';

  var raf = null, ctx = null, playing = false, btnEl = null;
  var doneCb = null;                /* 整段讀完的回呼（挑戰頁用來擋「未讀完就作答」） */

  /* ── Web Audio（繞過 iOS 靜音開關：題目語音一定要聽得到）── */
  var AC = null;
  var buffers = {};                 /* url -> AudioBuffer */
  var pending = {};                 /* url -> [cb] */
  var curSrc = null;                /* 目前 BufferSource */
  var startAt = 0;                  /* 目前 clip 的 AudioContext 起始時刻 */
  var useWA = false;                /* 目前這 clip 是否走 Web Audio（false=fallback <audio>） */

  function actx() {
    if (AC) { if (AC.state === 'suspended') { try { AC.resume(); } catch (e) {} } return AC; }
    var C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    try { AC = new C(); } catch (e) { return null; }
    return AC;
  }

  function loadBuffer(url, cb) {
    if (buffers[url]) { cb(buffers[url]); return; }
    if (pending[url]) { pending[url].push(cb); return; }
    pending[url] = [cb];
    try {
      fetch(url, { mode: 'cors' }).then(function (r) {
        if (!r.ok) throw new Error('http ' + r.status);
        return r.arrayBuffer();
      }).then(function (ab) {
        var c = actx();
        if (!c) throw new Error('no ac');
        return new Promise(function (res, rej) { c.decodeAudioData(ab, res, rej); });
      }).then(function (buf) {
        buffers[url] = buf;
        var q = pending[url]; delete pending[url];
        (q || []).forEach(function (f) { f(buf); });
      }).catch(function () {
        var q = pending[url]; delete pending[url];
        (q || []).forEach(function (f) { f(null); });
      });
    } catch (e) {
      var q = pending[url]; delete pending[url];
      (q || []).forEach(function (f) { f(null); });
    }
  }

  function bkey(level, subject) {
    var L = Number(level);
    if (!isFinite(L) || L < 0) L = 0;
    return 'L' + L + '_' + subject;
  }

  function getJson(url, cb) {
    var x = new XMLHttpRequest();
    x.open('GET', url, true);
    x.timeout = 12000;
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return;
      if (x.status >= 200 && x.status < 300) {
        var d = null;
        try { d = JSON.parse(x.responseText || 'null'); } catch (e) { d = null; }
        cb(null, d);
      } else cb('HTTP ' + x.status, null);
    };
    x.onerror = function () { cb('net', null); };
    x.ontimeout = function () { cb('timeout', null); };
    x.send();
  }

  function loadBucket(key, cb) {
    if (cache[key]) { cb(cache[key]); return; }
    if (loading[key]) { setTimeout(function () { loadBucket(key, cb); }, 120); return; }
    loading[key] = true;
    (function attempt(i) {
      getJson(MANS[i] + key + '.json', function (err, d) {
        if ((err || !d || !d.q) && i + 1 < MANS.length) { attempt(i + 1); return; }
        loading[key] = false;
        cache[key] = (!err && d && d.q) ? d.q : {};
        cb(cache[key]);
      });
    })(0);
  }

  function entry(qid, level, subject) {
    var b = cache[bkey(level, subject)];
    return (b && b[qid]) || null;
  }

  function stop() {
    if (curSrc) { try { curSrc.onended = null; curSrc.stop(); } catch (e) {} curSrc = null; }
    try { audio.pause(); audio.currentTime = 0; } catch (e) { }
    useWA = false;
    if (raf) { cancelAnimationFrame(raf); raf = null; }
    playing = false;
    doneCb = null;
    if (btnEl) btnEl.classList.remove('playing');
    if (ctx) {
      ctx.spans.forEach(function (s) { s.classList.remove('on', 'done'); });
      ctx.opts.forEach(function (b) { if (b) b.classList.remove('qsaying'); });
    }
  }

  /* 把題目文字改成 span（用伺服器切好的 disp，索引才對得上時間碼） */
  /* disp 的尾部會接上「選項」的 token（英文題才有），長度＝選項數；
     其他科目沒有接，所以 optStart = disp.length */
  function buildSpans(e, optCount, subject) {
    var disp = e.disp || [];
    var optStart = disp.length;
    /* manifest 的 optc＝disp 尾端有幾個「選項」token（中文題 3.9.8 起也會讀選項）。
       舊 manifest 沒有 optc：只有英文題會把選項接在後面。 */
    var n = (e.optc != null) ? Number(e.optc) : (String(subject) === 'English' ? optCount : 0);
    if (n > 0) optStart = Math.max(0, disp.length - n);
    return { disp: disp, optStart: optStart };
  }

  /* 目前 clip 的播放進度（毫秒）：Web Audio 走自己的時鐘，fallback 走 <audio> */
  function nowMs() {
    return useWA ? (AC ? (AC.currentTime - startAt) * 1000 : 0) : audio.currentTime * 1000;
  }

  function paint(c) {
    var spans = ctx.spans, opts = ctx.opts, optStart = ctx.optStart;
    var marks = c.marks || [];
    function tick() {
      if (!playing) return;
      var t = nowMs();
      var act = -1;
      for (var i = 0; i < marks.length; i++) {
        var mk = marks[i];
        if (t >= mk[1]) mark(mk[2], 'done');
        if (t >= mk[0] && t < mk[1]) act = mk[2];
      }
      ctx.spans.forEach(function (s) { s.classList.remove('on'); });
      opts.forEach(function (b) { if (b) b.classList.remove('qsaying'); });
      if (act >= 0) mark(act, 'on');
      raf = requestAnimationFrame(tick);
    }
    function mark(idx, cls) {
      if (idx < optStart) {
        var s = spans[idx];
        if (s) { s.classList.remove('done'); s.classList.add(cls); }
      } else {
        var b = opts[idx - optStart];
        if (!b) return;
        if (b) {
          if (cls === 'on') { b.classList.remove('done'); b.classList.add('qsaying'); b.classList.add('done'); }
          else b.classList.add('done');
        }
      }
    }
    raf = requestAnimationFrame(tick);
  }

  function nextClip(clips, i) {
    if (raf) { cancelAnimationFrame(raf); raf = null; }
    setTimeout(function () { playSeq(clips, i); }, 260);
  }

  function playSeq(clips, i) {
    i = i || 0;
    if (i >= clips.length) {
      playing = false; if (raf) { cancelAnimationFrame(raf); raf = null; }
      if (btnEl) btnEl.classList.remove('playing');
      if (ctx) { ctx.spans.forEach(function (s) { s.classList.remove('on'); }); ctx.opts.forEach(function (b) { b.classList.remove('qsaying'); }); }
      if (doneCb) { var f = doneCb; doneCb = null; try { f(); } catch (e) {} }
      return;
    }
    var c = clips[i];
    var url = base + c.f;
    loadBuffer(url, function (buf) {
      if (!playing) return;                       /* 載入途中被停了 */
      if (buf) playBuffer(buf, c, clips, i);
      else playAudioFallback(c, clips, i);
    });
    if (clips[i + 1]) loadBuffer(base + clips[i + 1].f, function () {});
  }

  function playBuffer(buf, c, clips, i) {
    var ac = actx();
    if (!ac) { playAudioFallback(c, clips, i); return; }
    if (curSrc) { try { curSrc.stop(); } catch (e) {} }
    var src = ac.createBufferSource();
    src.buffer = buf;
    src.connect(ac.destination);
    curSrc = src;
    useWA = true;
    startAt = ac.currentTime;
    src.onended = function () {
      if (curSrc === src) curSrc = null;
      nextClip(clips, i + 1);
    };
    src.start();
    paint(c);
  }

  function playAudioFallback(c, clips, i) {
    useWA = false;
    audio.src = base + c.f;
    if (clips[i + 1]) { try { pre.src = base + clips[i + 1].f; pre.load(); } catch (e) { } }
    audio.play().catch(function () { });
    paint(c);
    audio.onended = function () { nextClip(clips, i + 1); };
  }

  function unmount() {
    stop();
    ctx = null;
    if (btnEl) { btnEl.style.display = 'none'; btnEl.classList.remove('on', 'playing'); }
  }

  /* mount：qEl=題目元素、opts=選項按鈕陣列、btn=🔊 按鈕 */
  function mount(o) {
    stop();
    ctx = null;
    btnEl = o.btn || null;
    if (o.btn) o.btn.classList.remove('on', 'playing');
    var key = bkey(o.level, o.subject);
    loadBucket(key, function (bucket) {
      var e = bucket[o.qid];
      if (!e || !e.clips || !e.clips.length) { if (o.btn) o.btn.style.display = 'none'; return; }
      if (o.plain) {   /* 寫字題：畫面文字與朗讀稿不同，只播不畫 */
        ctx = { spans: [], opts: [], optStart: 1e9, clips: e.clips, qid: o.qid };
        if (o.btn) { o.btn.style.display = ''; o.btn.classList.add('on'); }
        return;
      }
      var info = buildSpans(e, (o.opts || []).length, o.subject);
      var html = '';
      for (var i = 0; i < info.disp.length; i++) {
        if (i >= info.optStart) break;
        html += '<span>' + esc(info.disp[i]) + '</span>';
      }
      o.qEl.innerHTML = html;
      var spans = o.qEl.querySelectorAll('span');
      var optEls = [];
      for (var j = info.optStart; j < info.disp.length; j++) {
        var want = String(info.disp[j]).trim();
        var found = null;
        for (var k = 0; k < o.opts.length; k++) {
          if (String(o.opts[k].textContent).trim() === want) { found = o.opts[k]; break; }
        }
        optEls.push(found);
      }
      ctx = { spans: spans, opts: optEls, optStart: info.optStart, clips: e.clips, qid: o.qid };
      if (o.btn) { o.btn.style.display = ''; o.btn.classList.add('on'); }
    });
  }

  function play(cb) {
    if (!ctx) return false;
    stop();
    doneCb = cb || null;
    playing = true;
    if (btnEl) btnEl.classList.add('playing');
    ctx.spans.forEach(function (s) { s.classList.remove('on', 'done'); });
    playSeq(ctx.clips, 0);
    return true;
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /* 任何觸碰立即停（capture 先於按鈕自己的 click，所以按 🔊 會先停再播，不會疊音）。
     3.12.4：記住「朗讀中被觸碰打斷」的時刻，挑戰頁據此拒絕作答（唔可以撳一下跳過讀題）。 */
  var cutAtMs = 0;
  document.addEventListener('pointerdown', function () {
    if (playing) { cutAtMs = Date.now(); stop(); }
  }, true);
  window.addEventListener('blur', function () { if (playing) stop(); });

  window.QAudio = {
    mount: mount,
    unmount: unmount,
    play: play,
    stop: stop,
    /* 正在讀題（挑戰頁據此擋住作答：題目還沒讀完不准答） */
    playing: function () { return playing; },
    /* 上次「朗讀中被打斷」的時間戳（0＝冇試過）；挑戰頁用 500ms 窗口擋亂撳 */
    cutAt: function () { return cutAtMs; },
    ready: function (qid, level, subject) { return !!entry(qid, level, subject); }
  };
})();
