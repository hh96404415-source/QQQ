/* 共用：家長家庭頁／孩子個人頁 的週報措辭與統計工具
   （對齊 GAS-Code.gs 的 SKILL_NAME / ACT / tagOf_ / verdictOf_；唔好兩邊各寫一套） */
(function (w) {
  'use strict';

  var SKILL_NAME = {
    'M.ADD': '加法', 'M.SUB': '減法', 'M.COMP': '比較大小', 'M.WORD': '應用題',
    'M.MUL': '乘法', 'M.DIV': '除法',
    'C.MW': '量詞', 'C.SENT': '句子', 'C.FORM': '部首字形', 'C.VOCAB': '詞彙',
    'E.VOCAB': '英文詞彙', 'E.SENT': '英文短句', 'E.LETTER': '英文字母', 'E.SPELL': '英文串字',
    'C.WRITE': '寫字（筆順）'
  };

  var ACT = {
    'M.ADD': { why: '加數係之後所有數學嘅地基，唔熟就會一路卡。',
      do: '用 10 粒豆做 5 題「8 加 5」：先講「8 加 2 夠 10」，再數剩低 3 粒。',
      ok: '做到 3 題唔使數手指。' },
    'M.SUB': { why: '減數要借位，係小二最容易斷嘅一環。',
      do: '用 10 粒豆做 5 題「15 減 7」：先拿走 5 粒到 10，再拿走 2 粒。',
      ok: '佢講得出「我拿走咗幾多」。' },
    'M.COMP': { why: '比較大小係應用題嘅前置。',
      do: '寫 5 對數字（例如 47 同 74），叫佢圈大嗰個，再講「點解」。',
      ok: '5 對圈中 4 對。' },
    'M.WORD': { why: '應用題要「讀得明」先「算得到」。',
      do: '讀 3 題應用題，每題叫佢畫圖畫出「有幾多、發生咩事」，唔使計答案。',
      ok: '畫到圖，講得出件事。' },
    'M.MUL': { why: '乘數要由「幾個幾」開始，硬背乘數表會唔明。',
      do: '用 3 排 x 4 粒豆，問「總共幾多」，先數一排再一齊數。',
      ok: '講得出「4 個 3 係 12」。' },
    'M.DIV': { why: '除數係乘數嘅倒轉，唔熟乘數就會卡。',
      do: '12 粒豆平均分 3 碟，問「每碟幾多」，再問「點知」。',
      ok: '分完講得出每碟 4 粒。' },
    'C.MW': { why: '量詞錯，句子聽落就唔自然，影響寫作同自信。',
      do: '喺屋企搵 10 樣嘢，一人講「一 ___ 」，講錯就交換。',
      ok: '10 樣中 8 樣啱。' },
    'C.SENT': { why: '句子結構係理解同作文嘅骨架。',
      do: '揀 3 句課文句子，讀 3 次，遮住再講返出嚟。',
      ok: '3 句講返到 2 句。' },
    'C.FORM': { why: '部首同字形係認字嘅鎖匙，識咗就唔使死記。',
      do: '寫 5 個字，逐個圈部首，講「呢個字同咩有關」。',
      ok: '5 個圈中 4 個。' },
    'C.VOCAB': { why: '詞彙量直接決定佢聽唔聽得明題目。',
      do: '做 5 張字卡：正面字、背面圖或動作，每日 3 分鐘。',
      ok: '5 張認到 4 張。' },
    'E.VOCAB': { why: '英文詞彙係 listening 同 reading 嘅底。',
      do: '指住屋企 10 樣嘢（門、窗、雪櫃）講英文，一日 2 次。',
      ok: '10 樣講到 7 樣。' },
    'E.SENT': { why: '短句係由「識字」去「講到」嘅橋。',
      do: '揀 3 句短句，你讀一次、佢讀一次，每人 3 次。',
      ok: '3 句讀到 2 句順。' },
    'E.LETTER': { why: '字母唔熟，串字同拼讀都會慢。',
      do: '字母卡 A 至 Z，抽 10 張認名兼認音，錯嘅放埋一邊再抽。',
      ok: '10 張認到 8 張。' },
    'E.SPELL': { why: '串字係英文寫作同默書嘅第一步。',
      do: '揀 5 個三字母字（cat / dog / bus），用字母磚砌，砌完讀一次。',
      ok: '5 個砌到 4 個。' },
    'C.WRITE': { why: '筆順錯，寫字慢又容易寫錯，之後抄寫同默書都會蝕底。',
      do: '揀 3 個今個星期寫過嘅字，叫佢用手指喺半空寫一次出聲數筆畫，再寫落紙。',
      ok: '3 個字都寫得順、筆畫數得出。' }
  };

  var ACT_SUBJ = {
    Math: { why: '數學基礎要逐格補。', do: '用實物做 5 題，邊做邊講出聲。', ok: '5 題做到 4 題。' },
    Chinese: { why: '中文要由認字同句子入手。', do: '讀 3 句、寫 5 個字，逐個講意思。', ok: '讀到同寫到大部分。' },
    English: { why: '英文要由聽同講入手。', do: '每日 5 分鐘：指物講英文、跟讀 3 句。', ok: '講到七成。' }
  };

  function tagOf_(rate, sec, n) {
    if (!n) return '未有數據';
    if (rate < 40) return '未掌握';
    if (rate < 60) return '未穩';
    if (rate < 80) return '差少少';
    if (sec > 20) return '識，但慢';
    return '穩';
  }
  function tagIdx(t) {
    return ({ '未掌握': 0, '未穩': 1, '差少少': 2, '識，但慢': 3, '穩': 4 })[t];
  }
  function verdictOf_(rate, sec, n) {
    if (n < 6) return '今週數據太少（少過 6 題），做多兩三組先有結論。';
    if (rate >= 85 && sec > 20) return '佢識，但未熟。唔使再教，要練快。';
    if (rate >= 85) return '穩定。可以開始加少少難度。';
    if (rate >= 70) return '大致得，仲有兩三個位要補。';
    if (rate >= 50 && sec <= 10) return '做得快但錯得多，多數係估。要停一停，逐題講。';
    if (rate >= 50) return '一半半。呢個星期揀一兩個重點攻，唔好貪多。';
    if (sec <= 10) return '多數係猜，唔係唔識。要慢返落嚟，一題一題講。';
    return '未掌握。要由最基礎重教，唔好趕進度。';
  }
  /* 家庭頁孩子卡用：一句短判語 */
  function verdictShort(r) {
    var n = r.n || 0, rate = r.rate || 0, sec = r.medSec || 0;
    if (n < 6) return '數據太少（今週 ' + n + ' 題）';
    if (rate >= 85 && sec > 20) return '識，但未熟——要練快';
    if (rate >= 85) return '穩定，可以加少少難度';
    if (rate >= 70) return '大致得，仲有兩三個位要補';
    if (rate >= 50 && sec <= 10) return '做得快但錯得多，多數係估';
    if (rate >= 50) return '一半半，揀一兩個重點攻';
    if (sec <= 10) return '多數係猜，唔係唔識';
    return '未掌握，要由最基礎重教';
  }

  function median(a) {
    if (!a.length) return 0;
    var b = a.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(b.length / 2);
    return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
  }
  function dayKey(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function mmss(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(sec / 60), s = sec % 60;
    return (m > 9 ? m : '0' + m) + ':' + (s > 9 ? s : '0' + s);
  }
  function enrichSkill(s) {
    return {
      skill: s.skill, subject: s.subject, n: s.n, rate: s.rate, sec: s.sec,
      tag: tagOf_(s.rate, s.sec, s.n),
      act: ACT[s.skill] || ACT_SUBJ[s.subject] || ACT_SUBJ.Math
    };
  }
  function sortedSkills(list) {
    var a = (list || []).map(enrichSkill);
    a.sort(function (x, y) {
      var nx = x.n >= 3 ? 2 : (x.n >= 2 ? 1 : 0);
      var ny = y.n >= 3 ? 2 : (y.n >= 2 ? 1 : 0);
      if (nx !== ny) return ny - nx;
      var rx = (x.rate >= 80 && x.sec > 20) ? 55 : x.rate;
      var ry = (y.rate >= 80 && y.sec > 20) ? 55 : y.rate;
      if (rx !== ry) return rx - ry;
      return y.n - x.n;
    });
    return a;
  }

  w.SKILL_NAME = SKILL_NAME;
  w.ACT = ACT;
  w.ACT_SUBJ = ACT_SUBJ;
  w.tagOf_ = tagOf_;
  w.tagIdx = tagIdx;
  w.verdictOf_ = verdictOf_;
  w.verdictShort = verdictShort;
  w.median = median;
  w.dayKey = dayKey;
  w.esc = esc;
  w.mmss = mmss;
  w.enrichSkill = enrichSkill;
  w.sortedSkills = sortedSkills;
  w.ReportLib = {
    SKILL_NAME: SKILL_NAME, ACT: ACT, ACT_SUBJ: ACT_SUBJ,
    tagOf_: tagOf_, tagIdx: tagIdx, verdictOf_: verdictOf_, verdictShort: verdictShort,
    median: median, dayKey: dayKey, esc: esc, mmss: mmss,
    enrichSkill: enrichSkill, sortedSkills: sortedSkills
  };
})(window);
