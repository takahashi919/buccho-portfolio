/*
 * Portfolio core — ポートフォリオページのデータ読み込みと「プロフィール編集」機能。
 * （「デザイン作品ポートフォリオ」の器を写し、動画の作品 (videos) と連絡の一言 (contact.note) を足した）
 *
 * ページ側の使い方:
 *   Portfolio.mount(function render(view) { ...view から DOM を組み立てる... });
 * render は初回読み込み時と、編集のたびに毎回呼ばれる（何度呼ばれても同じ結果になるよう、
 * コンテナの中身を作り直すこと）。view の形は buildView() を参照。
 *
 * データは同じフォルダの content.json。編集できる人（オーナー・編集者）にだけ編集ボタンが出て、
 * 保存すると content.json だけを新しい版として公開し直す。
 */
(function () {
  'use strict';

  var PH = {
    name: 'お名前',
    nameEn: 'Your Name',
    title: '肩書きがここに入ります',
    tagline: 'ひとことキャッチコピーがここに入ります',
    bio: '自己紹介文がここに入ります。これまでの経験、得意なこと、制作で大切にしていることを 3〜5 行で書いてください。',
    desired: '希望する職種・働き方がここに入ります',
    email: 'メールアドレス',
    role: '担当範囲（例：企画・構成・デザイン）',
    toolsNote: 'ツールについての補足がここに入ります',
    contactNote: 'ご依頼・ご相談の受け付け方がここに入ります'
  };
  var PH_LIST = {
    skills: ['スキル 1', 'スキル 2', 'スキル 3'],
    tools: ['使用ツール'],
    career: ['20XX – 20XX | 所属・活動の場 | 担当した仕事の内容がここに入ります'],
    links: ['クラウドワークス | https://'],
    hobbies: ['趣味 1', '趣味 2'],
    availability: ['平日 | 対応できる時間帯がここに入ります']
  };
  // 空でも来訪者に必ず見せる項目（ページの骨格になるもの）。それ以外は空なら来訪者には隠す。
  var ALWAYS = { name: 1, title: 1, tagline: 1, bio: 1 };

  var DRAFT_KEY = 'buccho-portfolio-draft-v1';
  var state = {
    loaded: null,      // 公開されている content.json の内容
    data: null,        // 画面に出している内容（編集中はここが変わる）
    canEdit: false,
    devMode: false,    // ローカルプレビュー（保存はできない）
    editing: false,
    dirty: false,
    photoUrls: {},     // ファイル名 -> この画面でだけ有効な object URL
    pendingPhoto: null,
    renderers: [],
    artifact: undefined
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function lines(text) {
    return String(text || '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
  }
  function splitBar(s) {
    return String(s).split(/\s*[|｜]\s*/).map(function (x) { return x.trim(); });
  }
  function safeUrl(u) {
    u = String(u || '').trim();
    return /^https?:\/\/[^\s]+$/i.test(u) ? u : '';
  }

  function normalize(d) {
    d = d && typeof d === 'object' ? d : {};
    var p = d.profile && typeof d.profile === 'object' ? d.profile : {};
    var c = p.contact && typeof p.contact === 'object' ? p.contact : {};
    function str(v) { return typeof v === 'string' ? v : ''; }
    function arr(v) { return Array.isArray(v) ? v.filter(function (x) { return typeof x === 'string' && x.trim(); }) : []; }
    return {
      version: 1,
      profile: {
        name: str(p.name), nameEn: str(p.nameEn), title: str(p.title), tagline: str(p.tagline),
        bio: str(p.bio), photo: str(p.photo), desired: str(p.desired),
        skills: arr(p.skills), tools: arr(p.tools), career: arr(p.career),
        toolsNote: str(p.toolsNote), hobbies: arr(p.hobbies), availability: arr(p.availability),
        contact: { email: str(c.email), links: arr(c.links), note: str(c.note) }
      },
      works: (Array.isArray(d.works) ? d.works : []).filter(function (w) { return w && w.id && (Array.isArray(w.images) || Array.isArray(w.videos)); }).map(function (w) {
        return {
          id: str(w.id), title: str(w.title), category: str(w.category), categoryLabel: str(w.categoryLabel),
          format: str(w.format), series: str(w.series), year: str(w.year), tools: str(w.tools),
          summary: str(w.summary), points: arr(w.points), role: str(w.role), hidden: !!w.hidden,
          images: (Array.isArray(w.images) ? w.images : []).filter(function (im) { return im && im.src; }).map(function (im) {
            return { src: str(im.src), thumb: str(im.thumb) || str(im.src), w: +im.w || 0, h: +im.h || 0, alt: str(im.alt) };
          }),
          videos: (Array.isArray(w.videos) ? w.videos : []).filter(function (v) { return v && (v.src || v.link || v.poster || v.youtube); }).map(function (v) {
            return { label: str(v.label), src: str(v.src), youtube: /^[A-Za-z0-9_-]{6,20}$/.test(str(v.youtube)) ? str(v.youtube) : '', poster: str(v.poster), link: safeUrl(v.link), linkLabel: str(v.linkLabel),
              duration: str(v.duration), ratio: v.ratio === '9:16' ? '9:16' : '16:9', pw: +v.pw || 0, ph: +v.ph || 0 };
          })
        };
      })
    };
  }

  function field(key, value) {
    var empty = !String(value || '').trim();
    return { text: empty ? PH[key] || '' : value, empty: empty, show: !empty || state.canEdit || !!ALWAYS[key] };
  }
  function listField(key, items, map) {
    var empty = !items.length;
    var src = empty ? (state.canEdit ? PH_LIST[key] : []) : items;
    return src.map(function (s) { var o = map(s); o.empty = empty; return o; });
  }

  function buildView() {
    var d = state.data, p = d.profile;
    var photo = p.photo ? (state.photoUrls[p.photo] || p.photo) : '';
    var works = d.works.filter(function (w) { return !w.hidden; }).map(function (w) {
      var o = clone(w);
      var v0 = o.videos[0];
      o.cover = v0 && v0.poster ? { src: v0.poster, thumb: v0.poster, w: v0.pw || (v0.ratio === '9:16' ? 1080 : 1920), h: v0.ph || (v0.ratio === '9:16' ? 1920 : 1080), alt: o.title + ' の 1 コマ' } : o.images[0];
      o.roleF = field('role', w.role);
      return o;
    });
    var cats = [], seen = {};
    works.forEach(function (w) {
      if (!seen[w.category]) { seen[w.category] = { id: w.category, label: w.categoryLabel || w.category, count: 0 }; cats.push(seen[w.category]); }
      seen[w.category].count++;
    });
    return {
      profile: {
        name: field('name', p.name), nameEn: field('nameEn', p.nameEn), title: field('title', p.title),
        tagline: field('tagline', p.tagline), bio: field('bio', p.bio), desired: field('desired', p.desired),
        email: field('email', p.contact.email),
        contactNote: field('contactNote', p.contact.note),
        photo: photo,
        skills: listField('skills', p.skills, function (s) { return { text: s }; }),
        tools: listField('tools', p.tools, function (s) { return { text: s }; }),
        toolsNote: field('toolsNote', p.toolsNote),
        hobbies: listField('hobbies', p.hobbies, function (s) { return { text: s }; }),
        availability: listField('availability', p.availability, function (s) {
          var a = splitBar(s);
          return a.length > 1 ? { label: a[0], text: a.slice(1).join(' | ') } : { label: '', text: a[0] };
        }),
        career: listField('career', p.career, function (s) {
          var a = splitBar(s);
          if (a.length >= 3) return { period: a[0], org: a[1], detail: a.slice(2).join(' | ') };
          if (a.length === 2) return { period: a[0], org: a[1], detail: '' };
          return { period: '', org: a[0], detail: '' };
        }),
        links: listField('links', p.contact.links, function (s) {
          var a = splitBar(s), url = safeUrl(a.length > 1 ? a[a.length - 1] : a[0]);
          var label = a.length > 1 ? a[0] : (url ? url.replace(/^https?:\/\//i, '').replace(/\/.*$/, '') : a[0]);
          return { label: label, url: url };
        })
      },
      works: works,
      categories: cats,
      canEdit: state.canEdit,
      editing: state.editing
    };
  }

  var renderQueued = false;
  function renderNow() {
    renderQueued = false;
    if (!state.data) return;
    var view = buildView();
    document.documentElement.toggleAttribute('data-pf-can-edit', state.canEdit);
    state.renderers.forEach(function (fn) {
      try { fn(view); } catch (e) { console.error('[portfolio] render failed', e); }
    });
  }
  function render() {
    if (renderQueued) return;
    renderQueued = true;
    (window.requestAnimationFrame || setTimeout)(renderNow);
  }

  /* ---------- 読み込み ---------- */
  // 1 ファイルに書き出したモックでは、データがページに埋め込まれている。
  var ready = (window.__PF_CONTENT__ ? Promise.resolve(window.__PF_CONTENT__) : fetch('content.json', { cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw new Error('content.json ' + r.status); return r.json(); }))
    .catch(function (e) { console.error('[portfolio] content.json を読めませんでした', e); return {}; })
    .then(function (json) {
      state.loaded = normalize(json);
      state.data = clone(state.loaded);
      renderNow();
      return state.data;
    });

  function getClaude() { return window.claude && typeof window.claude.use === 'function' ? window.claude : null; }

  ready.then(function () {
    if (window.__PF_STATIC__) return; // 書き出したモックは閲覧専用
    var c = getClaude();
    var local = /^(localhost|127\.0\.0\.1|)$/.test(location.hostname);
    if (!c) {
      // ローカルで来訪者の見え方を確かめるときは URL の末尾に #visitor を付ける。
      if (local && location.hash !== '#visitor') { state.devMode = true; state.canEdit = true; initEditor(); render(); }
      return;
    }
    c.use('user').then(function (user) {
      return user ? user.canEdit() : false;
    }).then(function (ok) {
      if (!ok) return;
      state.canEdit = true; initEditor(); render();
    }).catch(function () { /* 読み取り専用のまま */ });
  });

  /* ---------- 下書き（このブラウザだけ） ---------- */
  function baseKey() { return JSON.stringify(state.loaded); }
  function saveDraft() {
    try {
      var d = clone(state.data);
      if (state.pendingPhoto) d.profile.photo = state.loaded.profile.photo; // 未保存の写真は下書きに残せない
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ base: baseKey(), data: d }));
    } catch (e) { /* 保存できない環境では下書きなし */ }
  }
  function readDraft() {
    try {
      var raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || o.base !== baseKey()) { localStorage.removeItem(DRAFT_KEY); return null; }
      var d = normalize(o.data);
      return JSON.stringify(d) === baseKey() ? null : d;
    } catch (e) { return null; }
  }
  function clearDraft() { try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* noop */ } }

  /* ---------- 編集パネル ---------- */
  var ui = null;

  var CSS = [
    ':host{all:initial;position:fixed;inset:0;z-index:2147483000;pointer-events:none;',
    'font-family:"Hiragino Sans","Noto Sans JP","Yu Gothic UI",system-ui,sans-serif;font-size:14px;line-height:1.6;color:#1d2330}',
    '*{box-sizing:border-box}[hidden]{display:none!important}',
    '.fab{pointer-events:auto;position:absolute;right:calc(16px + env(safe-area-inset-right,0px));bottom:calc(16px + env(safe-area-inset-bottom,0px));',
    'display:flex;align-items:center;gap:8px;padding:12px 18px;border:0;border-radius:999px;background:#1d2330;color:#fff;font:inherit;font-weight:700;cursor:pointer;',
    'box-shadow:0 6px 24px rgba(15,20,35,.35)}',
    '.fab:hover{background:#2c3447}.fab:focus-visible,button:focus-visible,input:focus-visible,textarea:focus-visible,summary:focus-visible{outline:3px solid #f2a900;outline-offset:2px}',
    '.fab .dot{width:9px;height:9px;border-radius:50%;background:#f2a900;display:none}.fab.dirty .dot{display:block}',
    '.panel{pointer-events:auto;position:absolute;top:0;right:0;bottom:0;width:min(440px,100%);background:#f6f7f9;display:flex;flex-direction:column;',
    'box-shadow:-8px 0 32px rgba(15,20,35,.28);transform:translateX(105%);transition:transform .22s ease;visibility:hidden}',
    '.panel.open{transform:none;visibility:visible}',
    '@media (prefers-reduced-motion:reduce){.panel{transition:none}}',
    'header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:calc(14px + env(safe-area-inset-top,0px)) 18px 12px;background:#1d2330;color:#fff}',
    'header h2{margin:0;font-size:16px;font-weight:700}header p{margin:2px 0 0;font-size:12px;color:#c5cbd8}',
    '.x{border:0;background:rgba(255,255,255,.14);color:#fff;border-radius:8px;padding:8px 12px;font:inherit;cursor:pointer}',
    '.body{flex:1;overflow-y:auto;padding:14px 16px 24px;display:flex;flex-direction:column;gap:10px}',
    '.note{background:#fff7dd;border:1px solid #ecd58a;border-radius:8px;padding:10px 12px;font-size:13px;color:#5a4500}',
    '.note button{margin-left:6px}',
    'details{background:#fff;border:1px solid #dfe3ea;border-radius:10px}',
    'summary{cursor:pointer;padding:12px 14px;font-weight:700;list-style:none;display:flex;justify-content:space-between;align-items:center;gap:8px}',
    'summary::-webkit-details-marker{display:none}summary::after{content:"＋";color:#6b7385;font-weight:400}details[open]>summary::after{content:"－"}',
    'summary small{font-weight:400;color:#6b7385;font-size:12px}',
    '.fields{padding:2px 14px 14px;display:flex;flex-direction:column;gap:12px}',
    'label{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;color:#3b4354}',
    'label span.h{font-weight:400;color:#6b7385}',
    'input[type=text],input[type=email],input[type=url],textarea{width:100%;font:inherit;font-size:16px;color:#1d2330;background:#fff;border:1px solid #c4cad6;border-radius:8px;padding:9px 10px}',
    'textarea{min-height:88px;resize:vertical}',
    '.check{flex-direction:row;align-items:center;gap:8px;font-weight:400;font-size:13px}',
    '.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}',
    '.btn{font:inherit;border:1px solid #c4cad6;background:#fff;color:#1d2330;border-radius:8px;padding:8px 12px;cursor:pointer}',
    '.btn:hover{background:#eef0f4}.btn.primary{background:#1d2330;border-color:#1d2330;color:#fff;font-weight:700;padding:11px 18px}.btn.primary:hover{background:#2c3447}',
    '.btn[disabled]{opacity:.5;cursor:default}',
    '.photo{width:72px;height:72px;border-radius:12px;object-fit:cover;background:#e3e6ec;border:1px solid #c4cad6}',
    '.work{border-top:1px solid #e6e9ef;padding-top:10px}.work:first-child{border-top:0;padding-top:0}',
    '.work>details{border:0;border-radius:0}.work summary{padding:6px 0;font-weight:700;font-size:13px}.work .fields{padding:6px 0 4px}',
    'footer{padding:12px 16px calc(12px + env(safe-area-inset-bottom,0px));background:#fff;border-top:1px solid #dfe3ea;display:flex;flex-direction:column;gap:8px}',
    '.status{font-size:13px;color:#3b4354;min-height:1.4em}.status.err{color:#a3261c}.status.ok{color:#146a3a}',
    '.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}'
  ].join('');

  function h(tag, attrs, children) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') el.textContent = attrs[k];
      else if (k === 'class') el.className = attrs[k];
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return el;
  }

  function initEditor() {
    if (ui) return;
    var host = document.createElement('div');
    host.id = 'pf-editor-host';
    var root = host.attachShadow({ mode: 'open' });
    root.appendChild(h('style', { text: CSS }));
    ui = { host: host, root: root };
    ui.fab = h('button', { class: 'fab', type: 'button', onclick: function () { openEditor(); } }, [
      h('span', { class: 'dot', 'aria-hidden': 'true' }), h('span', { text: 'プロフィールを編集' })
    ]);
    ui.panel = h('section', { class: 'panel', role: 'dialog', 'aria-label': 'プロフィールと作品の編集' });
    root.appendChild(ui.fab);
    root.appendChild(ui.panel);
    document.body.appendChild(host);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && state.editing) closeEditor(); });
  }

  function setStatus(msg, kind) {
    if (!ui || !ui.status) return;
    ui.status.textContent = msg || '';
    ui.status.className = 'status' + (kind ? ' ' + kind : '');
  }
  function markDirty() {
    state.dirty = JSON.stringify(state.data) !== baseKey() || !!state.pendingPhoto;
    if (ui) ui.fab.classList.toggle('dirty', state.dirty);
    if (state.dirty) saveDraft(); else clearDraft();
    render();
  }

  var uid = 0;
  function textInput(label, hint, get, set, opts) {
    opts = opts || {};
    var id = 'pf-f-' + (opts.id || ++uid);
    var input = h(opts.multiline ? 'textarea' : 'input', { id: id, placeholder: opts.placeholder || '', rows: opts.rows || null, type: opts.multiline ? null : (opts.type || 'text') });
    input.value = get();
    input.addEventListener('input', function () { set(input.value); markDirty(); });
    return h('label', { for: id }, [h('span', { text: label }), hint ? h('span', { class: 'h', text: hint }) : null, input]);
  }

  function buildPanel() {
    var d = state.data, p = d.profile;
    uid = 0;
    ui.panel.textContent = '';
    ui.status = h('div', { class: 'status', role: 'status', 'aria-live': 'polite' });

    var header = h('header', null, [
      h('div', null, [h('h2', { text: 'ポートフォリオを編集' }), h('p', { text: '入力するとページにすぐ反映されます。最後に「保存する」を押してください。' })]),
      h('button', { class: 'x', type: 'button', text: '閉じる', onclick: closeEditor })
    ]);
    var body = h('div', { class: 'body' });

    if (state.devMode) body.appendChild(h('div', { class: 'note', text: 'ローカルプレビューです。ここでの入力は保存されません。' }));
    if (ui.restored) {
      var note = h('div', { class: 'note' }, ['前回保存していなかった下書きを復元しました。']);
      note.appendChild(h('button', { class: 'btn', type: 'button', text: '下書きを捨てる', onclick: revert }));
      body.appendChild(note);
    }

    // 基本情報
    body.appendChild(h('details', { open: true }, [
      h('summary', null, [h('span', { text: '基本情報' })]),
      h('div', { class: 'fields' }, [
        textInput('お名前', '', function () { return p.name; }, function (v) { p.name = v; }, { id: 'name', placeholder: '例：ぶっちょ' }),
        textInput('お名前（ローマ字）', '任意', function () { return p.nameEn; }, function (v) { p.nameEn = v; }, { id: 'nameEn', placeholder: '例：Buccho' }),
        textInput('肩書き', '', function () { return p.title; }, function (v) { p.title = v; }, { id: 'title', placeholder: '例：動画クリエイター（解説動画・ショート）' }),
        textInput('キャッチコピー', 'ページのいちばん上に大きく出ます', function () { return p.tagline; }, function (v) { p.tagline = v; }, { id: 'tagline', multiline: true, rows: 2, placeholder: '例：むずかしい話を、最後まで見たくなる動画に。' }),
        textInput('自己紹介', '3〜5 行が読みやすい長さです。改行はそのまま反映されます', function () { return p.bio; }, function (v) { p.bio = v; }, { id: 'bio', multiline: true, rows: 6 }),
        textInput('希望する職種・働き方', '任意', function () { return p.desired; }, function (v) { p.desired = v; }, { id: 'desired', multiline: true, rows: 2 })
      ])
    ]));

    // 写真
    var img = h('img', { class: 'photo', alt: '' });
    function refreshPhoto() {
      var src = p.photo ? (state.photoUrls[p.photo] || p.photo) : '';
      if (src) { img.src = src; img.hidden = false; } else { img.removeAttribute('src'); img.hidden = true; }
    }
    refreshPhoto();
    var file = h('input', { type: 'file', accept: 'image/*', id: 'pf-f-photo', class: 'sr' });
    file.addEventListener('change', function () {
      var f = file.files && file.files[0];
      if (!f) return;
      resizePhoto(f).then(function (blob) {
        var name = 'photo-' + Date.now() + '.jpg';
        state.pendingPhoto = { name: name, blob: blob };
        state.photoUrls[name] = URL.createObjectURL(blob);
        p.photo = name; refreshPhoto(); markDirty();
        setStatus('写真を読み込みました。「保存する」で公開されます。');
      }).catch(function () { setStatus('この画像は読み込めませんでした。JPEG か PNG で試してください。', 'err'); });
      file.value = '';
    });
    body.appendChild(h('details', null, [
      h('summary', null, [h('span', { text: '写真・アイコン' }), h('small', { text: '任意' })]),
      h('div', { class: 'fields' }, [
        h('div', { class: 'row' }, [
          img, file,
          h('button', { class: 'btn', type: 'button', text: '画像を選ぶ', onclick: function () { file.click(); } }),
          h('button', { class: 'btn', type: 'button', text: '写真を外す', onclick: function () { p.photo = ''; state.pendingPhoto = null; refreshPhoto(); markDirty(); } })
        ]),
        h('span', { class: 'h', text: '顔写真でなくても、ロゴやイラストで大丈夫です。' })
      ])
    ]));

    // スキル・経歴
    function listInput(label, hint, arr, setArr, id, ph) {
      return textInput(label, hint, function () { return arr().join('\n'); }, function (v) { setArr(lines(v)); }, { id: id, multiline: true, rows: 4, placeholder: ph });
    }
    body.appendChild(h('details', null, [
      h('summary', null, [h('span', { text: '対応できる業務・ツール・経歴・趣味' })]),
      h('div', { class: 'fields' }, [
        listInput('対応できる業務', '1 行に 1 つ', function () { return p.skills; }, function (a) { p.skills = a; }, 'skills', '解説動画の台本\n動画編集（カット・テロップ）\n縦型ショート'),
        listInput('使えるツール', '1 行に 1 つ', function () { return p.tools; }, function (a) { p.tools = a; }, 'tools', 'Remotion\nFish Audio'),
        textInput('ツールについての補足', '任意', function () { return p.toolsNote; }, function (v) { p.toolsNote = v; }, { id: 'toolsNote', multiline: true, rows: 2 }),
        listInput('経歴', '1 行に 1 件。「期間 | 会社名・所属 | 内容」の順に、たて棒 | で区切ります', function () { return p.career; }, function (a) { p.career = a; }, 'career', '2026 – | YouTube（個人） | 解説動画の企画・台本・編集'),
        listInput('仕事に対応できる時間', '1 行に 1 件。「曜日・時間帯 | 補足」', function () { return p.availability; }, function (a) { p.availability = a; }, 'availability', '平日 夜 | 1 日 2〜3 時間'),
        listInput('趣味', '1 行に 1 つ', function () { return p.hobbies; }, function (a) { p.hobbies = a; }, 'hobbies', '映画\nゲーム')
      ])
    ]));

    // 連絡先
    body.appendChild(h('details', null, [
      h('summary', null, [h('span', { text: '連絡先' })]),
      h('div', { class: 'fields' }, [
        textInput('メールアドレス', 'ページを見た人全員に表示されます', function () { return p.contact.email; }, function (v) { p.contact.email = v.trim(); }, { id: 'email', type: 'email', placeholder: 'name@example.com' }),
        listInput('リンク', '1 行に 1 件。「表示名 | URL」', function () { return p.contact.links; }, function (a) { p.contact.links = a; }, 'links', 'クラウドワークス | https://crowdworks.jp/…'),
        textInput('連絡についての一言', '任意。例：ご相談はクラウドワークスのメッセージからお願いします', function () { return p.contact.note; }, function (v) { p.contact.note = v; }, { id: 'contactNote', multiline: true, rows: 2 })
      ])
    ]));

    // 作品
    var worksBox = h('div', { class: 'fields' });
    d.works.forEach(function (w) {
      var hide = h('input', { type: 'checkbox', id: 'pf-f-hide-' + w.id });
      hide.checked = w.hidden;
      hide.addEventListener('change', function () { w.hidden = hide.checked; markDirty(); });
      worksBox.appendChild(h('div', { class: 'work' }, [h('details', null, [
        h('summary', null, [h('span', { text: w.title })]),
        h('div', { class: 'fields' }, [
          textInput('タイトル', '', function () { return w.title; }, function (v) { w.title = v; }, { id: 'w-title-' + w.id }),
          textInput('担当範囲', '例：企画・構成・デザイン／素材は〇〇を使用', function () { return w.role; }, function (v) { w.role = v; }, { id: 'w-role-' + w.id }),
          textInput('説明', '', function () { return w.summary; }, function (v) { w.summary = v; }, { id: 'w-summary-' + w.id, multiline: true, rows: 4 }),
          textInput('工夫したポイント', '1 行に 1 つ', function () { return w.points.join('\n'); }, function (v) { w.points = lines(v); }, { id: 'w-points-' + w.id, multiline: true, rows: 3 }),
          textInput('使用ツール', '', function () { return w.tools; }, function (v) { w.tools = v; }, { id: 'w-tools-' + w.id }),
          textInput('制作年', '', function () { return w.year; }, function (v) { w.year = v; }, { id: 'w-year-' + w.id }),
          w.videos.length ? h('div', { class: 'fields' }, w.videos.map(function (v, i) {
            return textInput('動画のリンク' + (v.label ? '（' + v.label + '）' : ''), 'Google ドライブなどの共有リンク（https:// から）', function () { return v.link; }, function (x) { v.link = safeUrl(x); }, { id: 'w-link-' + w.id + '-' + i, type: 'url' });
          })) : null,
          h('label', { class: 'check', for: 'pf-f-hide-' + w.id }, [hide, h('span', { text: 'この作品をページに出さない' })])
        ])
      ])]));
    });
    body.appendChild(h('details', null, [
      h('summary', null, [h('span', { text: '作品の説明' }), h('small', { text: d.works.length + ' 点' })]),
      worksBox
    ]));

    // 入力内容のコピー・貼り付け
    var paste = h('textarea', { id: 'pf-f-paste', rows: 3, placeholder: 'コピーしておいた内容をここに貼り付け' });
    body.appendChild(h('details', null, [
      h('summary', null, [h('span', { text: '入力内容のコピー・貼り付け' })]),
      h('div', { class: 'fields' }, [
        h('span', { class: 'h', text: 'ここで保存できないときは、入力内容をコピーして Claude に渡すと反映できます。コピーした内容を貼り付けて戻すこともできます。' }),
        h('div', { class: 'row' }, [
          h('button', { class: 'btn', type: 'button', text: '入力内容をコピー', onclick: function () {
            copyText(JSON.stringify(exportShared())).then(function (ok) {
              if (ok) setStatus('コピーしました。', 'ok');
              else { paste.value = JSON.stringify(exportShared()); paste.select(); setStatus('自動コピーができませんでした。下の枠の内容を手動でコピーしてください。'); }
            });
          } })
        ]),
        h('label', { for: 'pf-f-paste' }, [h('span', { text: '貼り付け' }), paste]),
        h('div', { class: 'row' }, [
          h('button', { class: 'btn', type: 'button', text: '貼り付けた内容を反映', onclick: function () {
            try { importShared(JSON.parse(paste.value)); paste.value = ''; buildPanel(); markDirty(); setStatus('反映しました。「保存する」で公開されます。', 'ok'); }
            catch (e) { setStatus('貼り付けた内容を読み取れませんでした。コピーし直してください。', 'err'); }
          } })
        ])
      ])
    ]));

    var footer = h('footer', null, [
      ui.status,
      h('div', { class: 'row' }, [
        ui.saveBtn = h('button', { class: 'btn primary', type: 'button', text: '保存する', onclick: save }),
        h('button', { class: 'btn', type: 'button', text: '変更を取り消す', onclick: revert })
      ])
    ]);
    ui.panel.appendChild(header); ui.panel.appendChild(body); ui.panel.appendChild(footer);
  }

  function exportShared() {
    var d = state.data, p = clone(d.profile);
    p.photo = ''; // 写真はページごとに選ぶ
    return { portfolio: 1, profile: p, works: d.works.map(function (w) { return { id: w.id, title: w.title, role: w.role, summary: w.summary, points: w.points, tools: w.tools, year: w.year, hidden: w.hidden, links: w.videos.map(function (v) { return v.link; }) }; }) };
  }
  function importShared(o) {
    if (!o || o.portfolio !== 1 || !o.profile) throw new Error('bad');
    var keep = state.data.profile.photo;
    var merged = normalize({ profile: o.profile, works: state.data.works });
    merged.profile.photo = keep;
    (o.works || []).forEach(function (x) {
      var w = merged.works.filter(function (w) { return w.id === x.id; })[0];
      if (!w) return;
      ['title', 'role', 'summary', 'tools', 'year'].forEach(function (k) { if (typeof x[k] === 'string') w[k] = x[k]; });
      if (Array.isArray(x.points)) w.points = x.points.filter(function (s) { return typeof s === 'string'; });
      w.hidden = !!x.hidden;
      if (Array.isArray(x.links)) x.links.forEach(function (u, i) { if (w.videos[i]) w.videos[i].link = safeUrl(u); });
    });
    state.data = merged;
  }

  function copyText(text) {
    try {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return false; });
    } catch (e) { return Promise.resolve(false); }
  }

  function resizePhoto(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        var max = 900, s = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.round(im.naturalWidth * s); c.height = Math.round(im.naturalHeight * s);
        var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? resolve(b) : reject(new Error('toBlob')); }, 'image/jpeg', 0.88);
      };
      im.onerror = function () { URL.revokeObjectURL(url); reject(new Error('load')); };
      im.src = url;
    });
  }

  function openEditor() {
    if (!ui) return;
    ui.restored = false;
    if (!state.dirty) {
      var draft = readDraft();
      if (draft) { state.data = draft; ui.restored = true; state.dirty = true; ui.fab.classList.add('dirty'); }
    }
    state.editing = true;
    buildPanel();
    ui.panel.classList.add('open');
    ui.fab.hidden = true;
    document.documentElement.setAttribute('data-pf-editing', '');
    render();
    var first = ui.panel.querySelector('input,textarea');
    if (first) first.focus({ preventScroll: true });
  }
  function closeEditor() {
    if (!ui) return;
    state.editing = false;
    ui.panel.classList.remove('open');
    ui.fab.hidden = false;
    document.documentElement.removeAttribute('data-pf-editing');
    render();
    ui.fab.focus({ preventScroll: true });
  }
  function revert() {
    state.data = clone(state.loaded);
    state.pendingPhoto = null; state.dirty = false; ui.restored = false;
    clearDraft();
    ui.fab.classList.remove('dirty');
    buildPanel(); render();
    setStatus('公開中の内容に戻しました。');
  }

  function getArtifact() {
    if (state.artifact !== undefined) return Promise.resolve(state.artifact);
    var c = getClaude();
    if (!c) { state.artifact = null; return Promise.resolve(null); }
    return c.use('artifact').then(function (a) { state.artifact = a || null; return state.artifact; }, function () { state.artifact = null; return null; });
  }

  var SAVE_HELP = '「入力内容のコピー・貼り付け」の「入力内容をコピー」でコピーし、Claude に貼り付けて反映を頼んでください。';
  function save() {
    if (!state.dirty) { setStatus('変更はありません。'); return; }
    if (state.devMode) { setStatus('ローカルプレビューでは保存できません（下書きはこのブラウザに残ります）。'); return; }
    ui.saveBtn.disabled = true;
    setStatus('保存しています…');
    getArtifact().then(function (artifact) {
      if (!artifact) throw { code: 'capability_disabled' };
      var files = { 'content.json': { content: JSON.stringify(state.data, null, 1), contentType: 'application/json' } };
      if (state.pendingPhoto && state.data.profile.photo === state.pendingPhoto.name) files[state.pendingPhoto.name] = state.pendingPhoto.blob;
      return artifact.publish(files);
    }).then(function () {
      state.loaded = clone(state.data);
      state.pendingPhoto = null; state.dirty = false; ui.restored = false;
      clearDraft();
      ui.fab.classList.remove('dirty');
      setStatus('保存しました。このリンクを開いた人に新しい内容が表示されます。', 'ok');
    }).catch(function (e) {
      var code = e && e.code;
      if (code === 'conflict') setStatus('別の画面で先に更新されました。ページが新しい内容に切り替わります。入力内容は下書きとして残っています。', 'err');
      else if (code === 'not_writer' || code === 'not_granted' || code === 'consent_required' || code === 'not_declared') setStatus('このアカウントには保存する権限がありません。ページの持ち主のアカウントで開いてください。', 'err');
      else if (code === 'capability_disabled' || code === 'capability_removed') setStatus('この表示では直接保存できません（リンクを公開共有している間は保存できません）。' + SAVE_HELP, 'err');
      else if (code === 'too_large') setStatus('データが大きすぎて保存できませんでした。写真を小さいものに変えてください。', 'err');
      else if (code === 'rate_limited') setStatus('保存の回数が多すぎます。1 分ほど待ってからもう一度押してください。', 'err');
      else setStatus('保存できませんでした。少し待ってもう一度押してください。続く場合は、' + SAVE_HELP, 'err');
    }).then(function () { ui.saveBtn.disabled = false; });
  }

  window.addEventListener('beforeunload', function () { if (state.dirty) saveDraft(); });

  window.Portfolio = {
    ready: ready,
    mount: function (fn) { state.renderers.push(fn); if (state.data) { try { fn(buildView()); } catch (e) { console.error(e); } } },
    esc: esc,
    copy: copyText,
    openEditor: function () { if (state.canEdit) openEditor(); }
  };
})();
