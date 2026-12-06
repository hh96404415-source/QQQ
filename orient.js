/* 橫屏鎖（orient.js）— 孩子三頁只支援橫放，不做直屏 UI。
   掛載頁面：community.html（寵物社區demo）、challenge.html（挑戰頁demo）、playground.html（遊樂場demo）。
   登入頁／家長頁／開發者頁／寫字頁**不掛**（家長要在自己手機直屏看報告）。
   瀏覽器模式下直屏時蓋一層全屏遮罩「請把手機橫放」，轉回橫屏自動消失。
   用 (orientation: portrait) 判斷，iOS Safari 沒有 screen.orientation 也不會失準。*/
(function () {
  'use strict';
  var W = window, D = document;
  if (W.__orientLockReady) return;
  W.__orientLockReady = true;

  var mq = W.matchMedia ? W.matchMedia('(orientation: portrait)') : null;
  var el = null;

  function build() {
    var st = D.createElement('style');
    st.textContent =
      '#orientLock{position:fixed;inset:0;z-index:2147483000;display:none;' +
      'align-items:center;justify-content:center;flex-direction:column;gap:16px;' +
      'background:radial-gradient(circle at 50% 42%,#1e293b,#050a14 72%);' +
      'color:#e2e8f0;text-align:center;padding:24px;' +
      'font-family:"Huninn","Noto Sans TC",system-ui,-apple-system,sans-serif}' +
      '#orientLock.on{display:flex}' +
      '#orientLock .olIcon{font-size:64px;line-height:1;display:inline-block;' +
      'animation:olTilt 1.8s ease-in-out infinite}' +
      '#orientLock .olT{font-size:26px;font-weight:900;letter-spacing:2px;color:#fde68a}' +
      '#orientLock .olS{font-size:15px;font-weight:800;color:#93a4bd}' +
      '@keyframes olTilt{0%,100%{transform:rotate(-78deg)}50%{transform:rotate(-100deg)}}' +
      '@media (prefers-reduced-motion:reduce){#orientLock .olIcon{animation:none}}';
    D.head.appendChild(st);

    var box = D.createElement('div');
    box.id = 'orientLock';
    box.setAttribute('role', 'status');
    box.innerHTML =
      '<div class="olIcon">📱</div>' +
      '<div class="olT">請把手機橫放</div>' +
      '<div class="olS">這個遊戲只在橫屏玩 · 轉過去就繼續</div>';
    D.body.appendChild(box);
    return box;
  }

  function sync() {
    if (!mq) return;
    if (!el) {
      if (!D.body) return;
      el = build();
    }
    if (mq.matches) el.classList.add('on');
    else el.classList.remove('on');
  }

  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', sync);
  else sync();

  if (mq) {
    if (mq.addEventListener) mq.addEventListener('change', sync);
    else if (mq.addListener) mq.addListener(sync);
  }
  /* orientationchange 在部分機種會比 mq 事件晚觸發，補一次延遲同步 */
  W.addEventListener('orientationchange', function () { setTimeout(sync, 150); });
  W.addEventListener('resize', sync);
})();
