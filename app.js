/* 共笔 · 前端逻辑（Supabase Auth + Postgres + RLS） */
(function () {
  'use strict';

  const cfg = window.APP_CONFIG || {};
  const $ = (id) => document.getElementById(id);

  let client = null;
  let me = null;          // { id, email }
  let profile = null;     // { id, username }
  let state = {
    tab: 'notes',
    notes: [],
    editorId: null,
    readingNote: null,
    friends: [],          // [{ id, username }]
  };

  /* ---------------- 通用 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  let toastTimer = null;
  function toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  function fmtTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    const diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
    if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
    if (diff < 86400 * 7) return Math.floor(diff / 86400) + ' 天前';
    return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
  }

  function setMsg(id, text) { const el = $(id); if (el) el.textContent = text || ''; }

  function friendlyError(err) {
    const m = (err && (err.message || err.error_description)) || '未知错误';
    if (/Invalid login credentials/i.test(m)) return '邮箱或密码不正确';
    if (/User already registered/i.test(m)) return '该邮箱已注册，请直接登录';
    if (/Password should be at least/i.test(m)) return '密码至少 6 位';
    if (/Email not confirmed/i.test(m)) return '邮箱还没验证，请先到邮箱点确认链接';
    if (/duplicate key value/i.test(m)) return '用户名已被占用，换一个试试';
    if (/Failed to fetch/i.test(m)) return '连不上服务，检查网络或 Supabase 配置';
    return m;
  }

  /* ---------------- 初始化 ---------------- */
  function boot() {
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      setMsg('auth-msg', '加载依赖失败，刷新页面重试');
      return;
    }
    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) {
      setMsg('auth-msg', '尚未配置 Supabase：请在 site/config.js 填入项目 URL 与 anon key');
      $('auth-submit').disabled = true;
      return;
    }
    client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true }
    });

    clearStaleSupabaseStorage();

    client.auth.getSession().then(({ data }) => {
      const session = data && data.session;
      if (session && session.user) enterApp(session.user);
      else showAuth();
    });

    client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') { me = null; profile = null; showAuth(); }
    });
  }

  // 防呆：只有换了 Supabase 项目才清旧会话，正常启动绝不能动它
  function clearStaleSupabaseStorage() {
    try {
      const marker = localStorage.getItem('wjxjh_sb_url') || '';
      if (marker && marker !== cfg.SUPABASE_URL) {
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const k = localStorage.key(i);
          if (k && k.indexOf('sb-') === 0) localStorage.removeItem(k);
        }
      }
      localStorage.setItem('wjxjh_sb_url', cfg.SUPABASE_URL);
    } catch (e) { /* 忽略 */ }
  }

  function showAuth() {
    $('main-view').hidden = true;
    $('auth-view').hidden = false;
    closeSheets();
  }

  /* ---------------- 登录 / 注册 ---------------- */
  let authMode = 'login';
  $('auth-mode').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mode]');
    if (!btn) return;
    authMode = btn.dataset.mode;
    Array.from($('auth-mode').children).forEach((b) => b.classList.toggle('active', b === btn));
    $('username-field').hidden = authMode !== 'signup';
    $('auth-submit').textContent = authMode === 'signup' ? '注册' : '登录';
    setMsg('auth-msg', '');
  });

  $('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('auth-email').value.trim();
    const password = $('auth-password').value;
    const username = $('auth-username').value.trim();
    setMsg('auth-msg', '');

    if (!email || !password) { setMsg('auth-msg', '请填写邮箱和密码'); return; }
    if (authMode === 'signup' && !/^[\w\u4e00-\u9fa5]{2,20}$/.test(username)) {
      setMsg('auth-msg', '用户名需 2～20 位，可用中文、字母、数字、下划线');
      return;
    }

    $('auth-submit').disabled = true;
    try {
      if (authMode === 'signup') {
        const { data, error } = await client.auth.signUp({
          email, password, options: { data: { username } }
        });
        if (error) throw error;
        if (data.session && data.session.user) {
          await enterApp(data.session.user, username);
        } else {
          setMsg('auth-msg', '注册成功。若开启邮箱验证，请到邮箱点确认链接后再登录。');
        }
      } else {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        await enterApp(data.user);
      }
    } catch (err) {
      setMsg('auth-msg', friendlyError(err));
    } finally {
      $('auth-submit').disabled = false;
    }
  });

  /* ---------------- 进入应用 ---------------- */
  async function enterApp(user, signupUsername) {
    me = { id: user.id, email: user.email };
    $('auth-view').hidden = true;
    $('main-view').hidden = false;

    profile = await ensureProfile(user, signupUsername);
    $('me-name').textContent = profile ? profile.username : (user.email || '').split('@')[0];

    switchTab('notes');
    askConsent();
    await Promise.all([loadNotes(), loadFriends()]);
    loadHome();
    startPingWatch();
    startBackgroundPush();
    if (!pushAuthBound) {
      pushAuthBound = true;
      try {
        client.auth.onAuthStateChange(function (event, session) {
          if (session && window.WjPush && WjPush.start) {
            const cfg = window.APP_CONFIG || {};
            try { WjPush.start(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, session.access_token, session.refresh_token || '', session.user.id); } catch (e) {}
          }
        });
      } catch (e) {}
    }
  }

  async function ensureProfile(user, signupUsername) {
    const { data: existing } = await client.from('profiles').select('id, username').eq('id', user.id).maybeSingle();
    if (existing) return existing;

    const metaName = signupUsername || (user.user_metadata && user.user_metadata.username) || '';
    let name = metaName && /^[\w\u4e00-\u9fa5]{2,20}$/.test(metaName)
      ? metaName
      : (user.email || 'user').split('@')[0].replace(/[^\w\u4e00-\u9fa5]/g, '').slice(0, 14) || 'user';

    for (let attempt = 0; attempt < 3; attempt++) {
      const { data, error } = await client.from('profiles')
        .insert({ id: user.id, username: name })
        .select('id, username').maybeSingle();
      if (!error && data) return data;
      if (error && /duplicate key/i.test(error.message)) {
        name = name.slice(0, 12) + Math.floor(Math.random() * 9000 + 1000);
        continue;
      }
      toast(friendlyError(error));
      break;
    }
    return null;
  }

  /* ---------------- 标签切换 ---------------- */
  function switchTab(tab) {
    state.tab = tab;
    Array.from($('tabs').children).forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    ['notes', 'feed', 'friends', 'where', 'ping'].forEach((t) => { $(t + '-panel').hidden = (t !== tab); });
    if (tab === 'feed') loadFeed();
    if (tab === 'friends') loadFriends();
    if (tab === 'where') loadWhere();
    if (tab === 'ping') { renderPingPanel(); loadPings(); }
  }

  $('tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (btn) switchTab(btn.dataset.tab);
  });

  $('refresh-feed').addEventListener('click', () => loadFeed(true));

  /* ---------------- 我的笔记 ---------------- */
  async function loadNotes() {
    const { data, error } = await client.from('notes')
      .select('id, owner, title, content, image_path, updated_at')
      .eq('owner', me.id)
      .order('updated_at', { ascending: false });
    if (error) { toast(friendlyError(error)); return; }
    state.notes = data || [];
    state.noteStats = await statsFor(state.notes.map((n) => n.id));
    renderNotes();
  }

  function avatar(name) {
    return '<span class="avatar">' + esc(((name || '我').slice(0, 1))) + '</span>';
  }

  function postCard(n, o) {
    o = o || {};
    return `
      <article class="post" data-post="${esc(n.id)}">
        <div class="post-head">
          ${avatar(o.name)}
          <div class="post-who">
            <div class="post-name">${esc(o.name || '好友')}${o.mine ? '<span class="tag">我</span>' : ''}</div>
            <div class="post-time">${fmtTime(n.updated_at)}</div>
          </div>
        </div>
        ${n.title ? `<h3 class="post-title">${esc(n.title)}</h3>` : ''}
        ${n.content ? `<p class="post-text">${esc(n.content)}</p>` : ''}
        ${n.image_path ? `<img class="post-img" src="${esc(n.image_path)}" alt="" loading="lazy" />` : ''}
        <div class="post-foot">
          <button class="act ${o.liked ? 'on' : ''}" data-like="${esc(n.id)}">${o.liked ? '♥' : '♡'} <span>${o.likes || 0}</span></button>
          <span class="act-static">💬 <span>${o.comments || 0}</span></span>
        </div>
      </article>`;
  }

  async function statsFor(ids) {
    const list = (ids || []).filter(Boolean);
    if (!list.length) return { likeCount: {}, liked: {}, cCount: {} };
    const [l, c] = await Promise.all([
      client.from('likes').select('note_id, user_id').in('note_id', list),
      client.from('comments').select('note_id').in('note_id', list)
    ]);
    const likeCount = {}, liked = {}, cCount = {};
    ((l && l.data) || []).forEach((r) => {
      likeCount[r.note_id] = (likeCount[r.note_id] || 0) + 1;
      if (r.user_id === me.id) liked[r.note_id] = true;
    });
    ((c && c.data) || []).forEach((r) => { cCount[r.note_id] = (cCount[r.note_id] || 0) + 1; });
    return { likeCount, liked, cCount };
  }

  async function toggleLike(noteId, btn) {
    if (!btn) return;
    const on = btn.classList.contains('on');
    const n = parseInt(btn.querySelector('span').textContent, 10) || 0;
    try {
      if (on) {
        const { error } = await client.from('likes').delete().eq('note_id', noteId).eq('user_id', me.id);
        if (error) throw error;
        btn.classList.remove('on');
        btn.innerHTML = '♡ <span>' + Math.max(0, n - 1) + '</span>';
      } else {
        const { error } = await client.from('likes').insert({ note_id: noteId, user_id: me.id });
        if (error) throw error;
        btn.classList.add('on');
        btn.innerHTML = '♥ <span>' + (n + 1) + '</span>';
      }
    } catch (err) { toast(friendlyError(err)); }
  }

  function renderNotes() {
    const box = $('notes-list');
    if (!state.notes.length) {
      box.innerHTML = '<p class="empty">还没有动态，点“发布”写第一条。</p>';
      return;
    }
    const st = state.noteStats || {};
    box.innerHTML = state.notes.map((n) => postCard(n, {
      name: (profile && profile.username) || '我', mine: true,
      likes: (st.likeCount || {})[n.id], liked: (st.liked || {})[n.id], comments: (st.cCount || {})[n.id]
    })).join('');
  }

  $('notes-list').addEventListener('click', (e) => {
    const like = e.target.closest('[data-like]');
    if (like) { toggleLike(like.dataset.like, like); return; }
    const card = e.target.closest('[data-post]');
    if (!card) return;
    const note = state.notes.find((n) => n.id === card.dataset.post);
    if (note) openEditor(note);
  });

  $('new-note').addEventListener('click', () => openEditor(null));

  /* ---------------- 编辑器 ---------------- */
  function openEditor(note) {
    state.editorId = note ? note.id : null;
    state.pickedImage = null;
    state.currentImage = note ? (note.image_path || null) : null;
    showEditorImage(state.currentImage);
    $('note-title').value = note ? note.title : '';
    $('note-body').value = note ? note.content : '';
    $('editor-state').textContent = note ? '编辑笔记' : '新建笔记';
    $('editor-delete').hidden = !note;
    $('own-comments').hidden = true;
    $('editor-view').hidden = false;
    $('note-title').focus();
    if (note) loadOwnComments(note.id);
  }

  function closeSheets() {
    $('editor-view').hidden = true;
    $('reader-view').hidden = true;
  }

  /* 物理返回键 / 手势返回：先关最上层的页面，再退出 */
  window.__appBack = function () {
    const order = ['consent', 'np-sheet', 'player-sheet', 'music-sheet', 'ai-sheet', 'wish-sheet', 'period-sheet', 'loveclock-sheet', 'moments-sheet', 'menu-sheet', 'editor-view', 'reader-view'];
    for (let i = 0; i < order.length; i++) {
      const el = $(order[i]);
      if (el && !el.hidden) {
        if (order[i] === 'consent') { $('consent').hidden = true; return 'handled'; }
        if (order[i] === 'editor-view' || order[i] === 'reader-view') { closeSheets(); return 'handled'; }
        el.hidden = true;
        return 'handled';
      }
    }
    return 'exit';
  };

  function showEditorImage(url) {
    if (url) { $('editor-image-el').src = url; $('editor-image-preview').hidden = false; }
    else { $('editor-image-el').removeAttribute('src'); $('editor-image-preview').hidden = true; }
  }

  async function uploadImage(file) {
    const ext = ((file.name.split('.').pop() || 'jpg').toLowerCase()).replace(/[^a-z0-9]/g, '') || 'jpg';
    const path = me.id + '/' + Date.now() + '.' + ext;
    const { error } = await client.storage.from('photos').upload(path, file, {
      contentType: file.type || 'image/jpeg', upsert: false
    });
    if (error) throw error;
    const { data } = client.storage.from('photos').getPublicUrl(path);
    return data.publicUrl;
  }

  $('pick-image').addEventListener('click', () => $('note-image').click());
  $('note-image').addEventListener('change', (e) => {
    const f = (e.target.files || [])[0];
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) { toast('图片建议小于 10MB'); return; }
    state.pickedImage = f;
    showEditorImage(URL.createObjectURL(f));
    e.target.value = '';
  });
  $('remove-image').addEventListener('click', () => {
    state.pickedImage = null;
    state.currentImage = null;
    $('note-image').value = '';
    showEditorImage(null);
  });

  $('editor-close').addEventListener('click', closeSheets);

  async function saveNote() {
    const title = $('note-title').value.trim();
    const content = $('note-body').value;
    if (!title && !content.trim()) { toast('空笔记不用保存'); return; }

    $('editor-save').disabled = true;
    $('editor-save-2').disabled = true;
    try {
      const now = new Date().toISOString();
      let imagePath = state.currentImage || null;
      if (state.pickedImage) {
        toast('正在上传图片…');
        imagePath = await uploadImage(state.pickedImage);
      }
      if (state.editorId) {
        const { error } = await client.from('notes')
          .update({ title, content, image_path: imagePath, updated_at: now })
          .eq('id', state.editorId).eq('owner', me.id);
        if (error) throw error;
      } else {
        const { data, error } = await client.from('notes')
          .insert({ owner: me.id, title, content, image_path: imagePath, updated_at: now })
          .select('id').maybeSingle();
        if (error) throw error;
        if (data) state.editorId = data.id;
      }
      closeSheets();
      toast('已保存');
      loadNotes();
    } catch (err) {
      toast(friendlyError(err));
    } finally {
      $('editor-save').disabled = false;
      $('editor-save-2').disabled = false;
    }
  }

  $('editor-save').addEventListener('click', saveNote);
  $('editor-save-2').addEventListener('click', saveNote);

  $('editor-delete').addEventListener('click', async () => {
    if (!state.editorId) return;
    if (!window.confirm('删除后不可恢复，确定删除这条笔记？')) return;
    try {
      const { error } = await client.from('notes').delete().eq('id', state.editorId).eq('owner', me.id);
      if (error) throw error;
      closeSheets();
      toast('已删除');
      loadNotes();
    } catch (err) { toast(friendlyError(err)); }
  });

  async function loadOwnComments(noteId) {
    const { data, error } = await client.from('comments')
      .select('id, author, content, created_at')
      .eq('note_id', noteId).order('created_at', { ascending: true });
    if (error) {
      if (/does not exist|relation|schema cache|Could not find/i.test(error.message || '')) {
        stopPingWatch();
        setMsg('ping-msg', '通知表还没建：到 Supabase 的 SQL 编辑器执行 supabase/pings.sql');
      }
      return;
    }
    if (!data || !data.length) return;

    const names = await namesFor(data.map((c) => c.author));
    $('own-comment-list').innerHTML = data.map((c) => `
      <div class="comment">
        <div class="c-head"><span>${esc(names[c.author] || '好友')}</span><span>${fmtTime(c.created_at)}</span></div>
        <p class="c-text">${esc(c.content)}</p>
      </div>`).join('');
    $('own-comments').hidden = false;
  }

  async function namesFor(ids) {
    const uniq = Array.from(new Set(ids.filter(Boolean)));
    if (!uniq.length) return {};
    const { data } = await client.from('profiles').select('id, username').in('id', uniq);
    const map = {};
    (data || []).forEach((p) => { map[p.id] = p.username; });
    return map;
  }

  /* ---------------- 好友动态 ---------------- */
  async function loadFeed(manual) {
    const box = $('feed-list');
    box.innerHTML = '<p class="empty">正在读取…</p>';

    if (!state.friends.length) await loadFriends();
    if (!state.friends.length) {
      box.innerHTML = '<p class="empty">还没有好友。<br>到「好友」页用用户名添加对方，通过后就能互看笔记。</p>';
      return;
    }

    const ids = state.friends.map((f) => f.id);
    const { data, error } = await client.from('notes')
      .select('id, owner, title, content, image_path, updated_at')
      .in('owner', ids)
      .order('updated_at', { ascending: false })
      .limit(60);
    if (error) { box.innerHTML = `<p class="empty">${esc(friendlyError(error))}</p>`; return; }
    if (!data || !data.length) {
      box.innerHTML = '<p class="empty">好友还没有写笔记，等等看。</p>';
      return;
    }

    const names = {};
    state.friends.forEach((f) => { names[f.id] = f.username; });
    state.feed = data;
    state.feedStats = await statsFor(data.map((n) => n.id));
    box.innerHTML = data.map((n) => postCard(n, {
      name: names[n.owner] || '好友',
      likes: (state.feedStats.likeCount || {})[n.id],
      liked: (state.feedStats.liked || {})[n.id],
      comments: (state.feedStats.cCount || {})[n.id]
    })).join('');
    if (manual) toast('已刷新');
  }

  $('feed-list').addEventListener('click', (e) => {
    const like = e.target.closest('[data-like]');
    if (like) { toggleLike(like.dataset.like, like); return; }
    const card = e.target.closest('[data-post]');
    if (!card) return;
    client.from('notes')
      .select('id, owner, title, content, image_path, updated_at')
      .eq('id', card.dataset.post).maybeSingle()
      .then(({ data, error }) => {
        if (error || !data) { toast(friendlyError(error)); return; }
        openReader(data);
      });
  });

  /* ---------------- 阅读 + 留言 ---------------- */
  async function openReader(note) {
    state.readingNote = note;
    $('reader-title').textContent = note.title || '无标题';
    $('reader-body').textContent = note.content || '';
    if (note.image_path) {
      $('reader-image-el').src = note.image_path;
      $('reader-image').hidden = false;
    } else {
      $('reader-image-el').removeAttribute('src');
      $('reader-image').hidden = true;
    }
    const st = await statsFor([note.id]);
    const btn = $('reader-like');
    btn.classList.toggle('on', !!st.liked[note.id]);
    btn.innerHTML = (st.liked[note.id] ? '♥' : '♡') + ' <span>' + (st.likeCount[note.id] || 0) + '</span>';

    const names = await namesFor([note.owner]);
    $('reader-author').textContent = names[note.owner] || '好友的笔记';
    $('reader-meta').textContent = '发布于 ' + fmtTime(note.updated_at);
    $('comment-input').value = '';
    setMsg('comment-msg', '');
    $('reader-view').hidden = false;
    await loadComments(note.id);
  }

  $('reader-like').addEventListener('click', () => {
    if (state.readingNote) toggleLike(state.readingNote.id, $('reader-like'));
  });

  $('reader-close').addEventListener('click', closeSheets);

  async function loadComments(noteId) {
    const box = $('comment-list');
    const { data, error } = await client.from('comments')
      .select('id, author, content, created_at')
      .eq('note_id', noteId).order('created_at', { ascending: true });
    if (error) { box.innerHTML = `<p class="empty">${esc(friendlyError(error))}</p>`; return; }
    if (!data || !data.length) { box.innerHTML = '<p class="empty">还没有留言，说两句？</p>'; return; }

    const names = await namesFor(data.map((c) => c.author));
    box.innerHTML = data.map((c) => `
      <div class="comment">
        <div class="c-head"><span>${esc(names[c.author] || '好友')}</span><span>${fmtTime(c.created_at)}</span></div>
        <p class="c-text">${esc(c.content)}</p>
      </div>`).join('');
  }

  $('comment-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('comment-input').value.trim();
    if (!text) { setMsg('comment-msg', '写点什么再发送'); return; }
    if (!state.readingNote) return;

    try {
      const { error } = await client.from('comments')
        .insert({ note_id: state.readingNote.id, author: me.id, content: text });
      if (error) throw error;
      $('comment-input').value = '';
      setMsg('comment-msg', '');
      toast('留言已发送');
      await loadComments(state.readingNote.id);
    } catch (err) { setMsg('comment-msg', friendlyError(err)); }
  });

  /* ---------------- 好友 ---------------- */
  async function loadFriends() {
    const { data: fs, error } = await client.from('friendships')
      .select('id, requester, addressee, status, created_at');
    if (error) { toast(friendlyError(error)); return; }

    const accepted = (fs || []).filter((f) => f.status === 'accepted');
    const pendingIn = (fs || []).filter((f) => f.status === 'pending' && f.addressee === me.id);

    const others = accepted.map((f) => (f.requester === me.id ? f.addressee : f.requester));
    const names = await namesFor(others.concat(pendingIn.map((f) => f.requester)));

    state.friends = others.map((id) => ({ id, username: names[id] || '好友' }));

    // 好友列表
    const fbox = $('friends-list');
    fbox.innerHTML = state.friends.length
      ? state.friends.map((f) => `
          <div class="friend-row">
            <div><div class="who">${esc(f.username)}</div><div class="sub2">可互看笔记并留言</div></div>
            <button class="btn tiny ghost" data-remove="${esc(f.id)}">移除</button>
          </div>`).join('')
      : '<p class="empty">还没有好友。</p>';

    // 待处理
    const rbox = $('requests-list');
    rbox.innerHTML = pendingIn.length
      ? pendingIn.map((f) => `
          <div class="request-row">
            <div class="who">${esc(names[f.requester] || '有人')}</div>
            <div class="request-actions">
              <button class="btn tiny primary" data-accept="${esc(f.id)}">接受</button>
              <button class="btn tiny" data-reject="${esc(f.id)}">拒绝</button>
            </div>
          </div>`).join('')
      : '<p class="empty">没有待处理的申请。</p>';
  }

  $('friends-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-remove]');
    if (!btn) return;
    if (!window.confirm('移除后双方将无法互看笔记，确定？')) return;
    const otherId = btn.dataset.remove;
    const { error } = await client.from('friendships').delete()
      .or(`and(requester.eq.${me.id},addressee.eq.${otherId}),and(requester.eq.${otherId},addressee.eq.${me.id})`)
      .eq('status', 'accepted');
    if (error) toast(friendlyError(error));
    else { toast('已移除'); loadFriends(); }
  });

  $('requests-list').addEventListener('click', async (e) => {
    const acc = e.target.closest('[data-accept]');
    const rej = e.target.closest('[data-reject]');
    if (acc) {
      if (state.friends.length >= 1) { toast('你已经有对象了，一个人只能有一个'); return; }
      const { error } = await client.from('friendships')
        .update({ status: 'accepted' }).eq('id', acc.dataset.accept).eq('addressee', me.id);
      if (error) toast(friendlyError(error)); else { toast('已成为好友'); loadFriends(); }
    } else if (rej) {
      const { error } = await client.from('friendships').delete().eq('id', rej.dataset.reject);
      if (error) toast(friendlyError(error)); else { toast('已拒绝'); loadFriends(); }
    }
  });

  $('add-friend').addEventListener('click', async () => {
    if (state.friends.length >= 1) { setMsg('friend-msg', '你已经有对象了，一个人只能有一个'); return; }
    const name = $('friend-name').value.trim();
    setMsg('friend-msg', '');
    if (!name) { setMsg('friend-msg', '请输入对方的用户名'); return; }
    if (name === (profile && profile.username)) { setMsg('friend-msg', '不能加自己'); return; }

    const { data: target, error } = await client.from('profiles')
      .select('id, username').eq('username', name).maybeSingle();
    if (error) { setMsg('friend-msg', friendlyError(error)); return; }
    if (!target) { setMsg('friend-msg', '没有找到这个用户名'); return; }

    // 对方已经申请过我 → 直接接受
    const { data: reverse } = await client.from('friendships')
      .select('id, status').eq('requester', target.id).eq('addressee', me.id).maybeSingle();
    if (reverse) {
      if (reverse.status === 'accepted') { setMsg('friend-msg', '你们已经是好友了'); return; }
      const { error: e2 } = await client.from('friendships')
        .update({ status: 'accepted' }).eq('id', reverse.id).eq('addressee', me.id);
      if (e2) setMsg('friend-msg', friendlyError(e2));
      else { setMsg('friend-msg', '对方此前已申请，已直接互加为好友'); $('friend-name').value = ''; loadFriends(); }
      return;
    }

    const { error: e3 } = await client.from('friendships')
      .insert({ requester: me.id, addressee: target.id, status: 'pending' });
    if (e3) {
      setMsg('friend-msg', /duplicate key/i.test(e3.message) ? '已经发过申请，等对方处理' : friendlyError(e3));
      return;
    }
    setMsg('friend-msg', '申请已发送，等对方通过');
    $('friend-name').value = '';
  });

  /* ---------------- 通知（ping） ---------------- */
  const PING_PRESETS = ['想你了', '吃饭了吗', '早点回家', '快回我消息', '睡觉啦', '打给我', '我到家了', '别忘带东西'];
  const PING_SEEN_KEY = 'wjxjh_ping_seen';
  let pingTargetId = null;
  let pingChannel = null;
  let pingTimer = null;
  let alertTimers = [];
  let audioCtx = null;

  function pingSeenId() { try { return localStorage.getItem(PING_SEEN_KEY) || ''; } catch (e) { return ''; } }
  function markPingSeen(id) { try { localStorage.setItem(PING_SEEN_KEY, id || ''); } catch (e) {} }

  function pingName(uid) {
    const f = (state.friends || []).find((x) => x.id === uid);
    if (f) return f.username;
    if (profile && profile.id === uid) return profile.username;
    return 'TA';
  }

  function renderPingPanel() {
    const box = $('ping-targets');
    if (!state.friends.length) {
      box.innerHTML = '<p class="empty">还没有好友</p>';
      $('ping-target-hint').textContent = '先去「好友」页加对方，成为好友后才能发通知。';
    } else {
      if (!state.friends.some((f) => f.id === pingTargetId)) pingTargetId = state.friends[0].id;
      box.innerHTML = state.friends.map((f) =>
        '<button class="chip' + (f.id === pingTargetId ? ' on' : '') + '" data-target="' + esc(f.id) + '">' + esc(f.username) + '</button>'
      ).join('');
      $('ping-target-hint').textContent = '点一下名字切换对象，一次只通知一个人。';
    }
    const presetBox = $('ping-presets');
    if (!presetBox.dataset.built) {
      presetBox.dataset.built = '1';
      presetBox.innerHTML = PING_PRESETS.map((t) =>
        '<button class="chip" data-preset="' + esc(t) + '">' + esc(t) + '</button>'
      ).join('');
    }
  }

  async function sendPing() {
    const body = $('ping-text').value.trim();
    if (!pingTargetId) { setMsg('ping-msg', '先加一个好友'); return; }
    if (!body) { setMsg('ping-msg', '写一句想说的，或者点上面的快捷短语'); return; }
    $('ping-send').disabled = true;
    try {
      const { error } = await client.from('pings').insert({ sender: me.id, receiver: pingTargetId, kind: 'text', body });
      if (error) throw error;
      $('ping-text').value = '';
      setMsg('ping-msg', '');
      toast('通知已经发过去');
      loadPings();
    } catch (err) {
      setMsg('ping-msg', friendlyError(err));
    } finally {
      $('ping-send').disabled = false;
    }
  }

  async function loadPings() {
    if (!me) return;
    const { data, error } = await client.from('pings')
      .select('id, sender, receiver, body, created_at, read_at')
      .or('receiver.eq.' + me.id + ',sender.eq.' + me.id)
      .order('created_at', { ascending: false })
      .limit(30);
    const box = $('ping-list');
    if (error) { box.innerHTML = '<p class="empty">先执行 supabase/pings.sql 建通知表</p>'; return; }
    if (!data || !data.length) { box.innerHTML = '<p class="empty">还没有通知。</p>'; return; }
    box.innerHTML = data.map((p) => {
      const out = p.sender === me.id;
      const who = out ? ('我 → ' + pingName(p.receiver)) : (pingName(p.sender) + ' → 我');
      return '<div class="ping-item' + (!out && !p.read_at ? ' unread' : '') + '">'
        + '<div class="p-head"><span>' + esc(who) + '</span><span>' + fmtTime(p.created_at) + '</span></div>'
        + '<p class="p-body">' + esc(p.body) + '</p></div>';
    }).join('');
  }

  async function checkUnread() {
    if (!me) return;
    const { data, error } = await client.from('pings')
      .select('id, sender, body, created_at')
      .eq('receiver', me.id).is('read_at', null)
      .order('created_at', { ascending: false }).limit(1);
    if (error) {
      if (/does not exist|relation|schema cache|Could not find/i.test(error.message || '')) {
        stopPingWatch();
        setMsg('ping-msg', '通知表还没建：到 Supabase 的 SQL 编辑器执行 supabase/pings.sql');
      }
      return;
    }
    if (!data || !data.length) return;
    const p = data[0];
    if (p.id === pingSeenId()) return;
    markPingSeen(p.id);
    showFullAlert(p);
  }

  function showFullAlert(p) {
    $('ping-from').textContent = pingName(p.sender) + ' 找你';
    $('ping-text-big').textContent = p.body;
    $('ping-time').textContent = fmtTime(p.created_at);
    const el = $('ping-alert');
    el.hidden = false;
    el.classList.remove('shake');
    void el.offsetWidth;
    el.classList.add('shake');
    startAlarm();
    try { if (window.WjNotify && WjNotify.notify) WjNotify.notify(pingName(p.sender) + ' 找你', p.body); } catch (e) {}
    client.from('pings').update({ read_at: new Date().toISOString() }).eq('id', p.id).then(() => {});
  }

  function beep() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const t0 = audioCtx.currentTime;
      [0, .3, .6].forEach((d, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = 'sine';
        o.frequency.value = i === 1 ? 620 : 880;
        g.gain.setValueAtTime(0, t0 + d);
        g.gain.linearRampToValueAtTime(.55, t0 + d + .05);
        g.gain.linearRampToValueAtTime(0, t0 + d + .24);
        o.connect(g); g.connect(audioCtx.destination);
        o.start(t0 + d); o.stop(t0 + d + .26);
      });
    } catch (e) {}
  }

  function buzz() { try { if (navigator.vibrate) navigator.vibrate([0, 700, 350, 700, 350, 700]); } catch (e) {} }

  function startAlarm() {
    stopAlarm();
    buzz(); beep();
    alertTimers.push(setInterval(buzz, 2200));
    alertTimers.push(setInterval(beep, 2600));
    alertTimers.push(setTimeout(stopAlarm, 60000));
  }

  function stopAlarm() {
    alertTimers.forEach((h) => { clearInterval(h); clearTimeout(h); });
    alertTimers = [];
    try { if (navigator.vibrate) navigator.vibrate(0); } catch (e) {}
  }

  let pushAuthBound = false;

  /** 把会话交给安卓后台服务，App 退到后台或没打开也能收到通知 */
  async function startBackgroundPush() {
    try {
      if (!window.WjPush || !WjPush.start) return;
      const cfg = window.APP_CONFIG || {};
      const res = await client.auth.getSession();
      const sess = res && res.data && res.data.session;
      if (!sess) return;
      WjPush.start(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, sess.access_token, sess.refresh_token || '', sess.user.id);
    } catch (e) {}
  }

  function startPingWatch() {
    stopPingWatch();
    checkUnread();
    pingTimer = setInterval(checkUnread, 15000);
    try {
      pingChannel = client.channel('pings-' + me.id)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'pings', filter: 'receiver=eq.' + me.id }, (payload) => {
          const p = payload.new;
          if (!p || p.id === pingSeenId()) return;
          markPingSeen(p.id);
          showFullAlert(p);
          loadPings();
        })
        .subscribe();
    } catch (e) {}
  }

  function stopPingWatch() {
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
    if (pingChannel) { try { client.removeChannel(pingChannel); } catch (e) {} pingChannel = null; }
    stopAlarm();
    $('ping-alert').hidden = true;
  }

  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUnread(); });

  $('ping-presets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-preset]');
    if (!b) return;
    $('ping-text').value = b.dataset.preset;
    $('ping-text').focus();
  });
  $('ping-targets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-target]');
    if (!b) return;
    pingTargetId = b.dataset.target;
    renderPingPanel();
  });
  $('ping-send').addEventListener('click', sendPing);
  $('ping-text').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendPing(); } });
  $('ping-refresh').addEventListener('click', () => loadPings());
  $('ping-ok').addEventListener('click', () => {
    $('ping-alert').hidden = true;
    stopAlarm();
    loadPings();
  });

  /* ---------------- 菜单 · 恋爱时间 · 恋爱记录 ---------------- */
  const LOVE_KEY = 'wjxjh_love_start';
  let loveStart = (function () {
    try { return localStorage.getItem(LOVE_KEY) || '2025-10-10'; } catch (e) { return '2025-10-10'; }
  })();
  let clockTimer = null;
  let pickedMomentFile = null;

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function loveStartDate() {
    const p = loveStart.split('-').map(Number);
    return new Date(p[0], (p[1] || 1) - 1, p[2] || 1, 0, 0, 0);
  }
  function fmtLove(date) {
    return date.getFullYear() + ' 年 ' + (date.getMonth() + 1) + ' 月 ' + date.getDate() + ' 日';
  }

  async function loadLoveStart() {
    try {
      const { data } = await client.from('profiles').select('love_start').eq('id', me.id).maybeSingle();
      if (data && data.love_start) loveStart = data.love_start;
    } catch (e) {}
    try { localStorage.setItem(LOVE_KEY, loveStart); } catch (e) {}
    $('love-start').value = loveStart;
    renderClock();
  }

  function renderClock() {
    const st = loveStartDate();
    const now = new Date();
    const ms = Math.max(0, now - st);
    const days = Math.floor(ms / 86400000);
    $('clock-days').textContent = days;
    $('clock-since').textContent = '从 ' + fmtLove(st) + ' 开始';

    // 几年几个月
    let y = now.getFullYear() - st.getFullYear();
    let m = now.getMonth() - st.getMonth();
    let d = now.getDate() - st.getDate();
    if (d < 0) { m -= 1; d += new Date(now.getFullYear(), now.getMonth(), 0).getDate(); }
    if (m < 0) { y -= 1; m += 12; }
    $('clock-years').textContent = y + ' 年 ' + m + ' 个月';

    $('clock-weekends').textContent = Math.floor(days / 7) + ' 个';

    // 下一个纪念日
    const marks = [100, 200, 365, 520, 1000, 1314, 2000, 3000, 3650];
    const next = marks.find((x) => x > days);
    if (next) {
      $('clock-next').textContent = '还有 ' + (next - days) + ' 天';
      $('clock-next').parentElement.querySelector('small').textContent = '第 ' + next + ' 天';
    } else {
      $('clock-next').textContent = '长长久久';
      $('clock-next').parentElement.querySelector('small').textContent = '一起很久了';
    }

    $('clock-miles').innerHTML = marks.map((x) => {
      const date = new Date(st.getTime() + x * 86400000);
      const left = x - days;
      const name = x === 365 ? '一周年' : x === 3650 ? '十周年' : x === 1314 ? '一生一世' : '第 ' + x + ' 天';
      return '<div class="mile-row' + (left <= 0 ? ' past' : '') + '">'
        + '<div><div class="m-name">' + name + '</div><div class="m-date">' + date.getFullYear() + '.' + pad2(date.getMonth() + 1) + '.' + pad2(date.getDate()) + '</div></div>'
        + '<div class="m-state">' + (left <= 0 ? '已到达' + (left < 0 ? ' · ' + (-left) + ' 天前' : '') : '还有 ' + left + ' 天') + '</div>'
        + '</div>';
    }).join('');

    paintClockTimer();
  }

  function paintClockTimer() {
    const ms = Math.max(0, Date.now() - loveStartDate().getTime());
    const days = Math.floor(ms / 86400000);
    const h = Math.floor(ms / 3600000) % 24;
    const mm = Math.floor(ms / 60000) % 60;
    const ss = Math.floor(ms / 1000) % 60;
    $('clock-timer').textContent = days + ' 天 ' + pad2(h) + ':' + pad2(mm) + ':' + pad2(ss);
  }

  function startClock() { stopClock(); clockTimer = setInterval(paintClockTimer, 1000); }
  function stopClock() { if (clockTimer) clearInterval(clockTimer); clockTimer = null; }

  $('love-start').addEventListener('change', async (e) => {
    const v = e.target.value;
    if (!v) return;
    loveStart = v;
    try { localStorage.setItem(LOVE_KEY, v); } catch (err) {}
    renderClock();
    const { error } = await client.from('profiles').update({ love_start: v }).eq('id', me.id);
    setMsg('love-msg', error ? friendlyError(error) : '已保存，两个人都按这一天算');
  });

  // 菜单
  $('menu-open').addEventListener('click', () => { $('menu-sheet').hidden = false; });
  $('menu-close').addEventListener('click', () => { $('menu-sheet').hidden = true; });
  $('go-music').addEventListener('click', () => { $('menu-sheet').hidden = true; $('m-open').click(); });

  $('go-loveclock').addEventListener('click', async () => {
    $('menu-sheet').hidden = true;
    $('loveclock-sheet').hidden = false;
    await loadLoveStart();
    startClock();
  });
  $('loveclock-close').addEventListener('click', () => { $('loveclock-sheet').hidden = true; stopClock(); });

  // 恋爱记录
  function momentWho(uid) {
    if (profile && profile.id === uid) return '我';
    const f = (state.friends || []).find((x) => x.id === uid);
    return f ? f.username : 'TA';
  }

  async function loadMoments() {
    const box = $('moments-grid');
    const { data, error } = await client.from('moments')
      .select('id, owner, image_path, caption, happened_at')
      .order('happened_at', { ascending: false })
      .limit(100);
    if (error) {
      box.innerHTML = '<p class="empty">先执行 supabase/moments.sql 建记录表</p>';
      return;
    }
    if (!data || !data.length) {
      box.innerHTML = '<p class="empty">还没有记录，点右上角「记一笔」。</p>';
      return;
    }
    box.innerHTML = data.map((m) => {
      const dd = (m.happened_at || '').replace(/-/g, '.');
      return '<div class="moment-card">'
        + '<img src="' + esc(m.image_path) + '" alt="" loading="lazy" />'
        + '<div class="mm-body"><p class="mm-cap">' + esc(m.caption || '那天') + '</p>'
        + '<div class="mm-date">' + dd + ' · ' + esc(momentWho(m.owner)) + '</div></div>'
        + '</div>';
    }).join('');
  }

  function resetMomentForm() {
    pickedMomentFile = null;
    $('moment-image').value = '';
    $('moment-caption').value = '';
    $('moment-preview').hidden = true;
    $('moment-preview-el').removeAttribute('src');
    setMsg('moment-msg', '');
    const today = new Date();
    $('moment-date').value = today.getFullYear() + '-' + pad2(today.getMonth() + 1) + '-' + pad2(today.getDate());
    $('moment-pick-hint').textContent = '一张就好';
  }

  $('go-moments').addEventListener('click', async () => {
    $('menu-sheet').hidden = true;
    $('moments-sheet').hidden = false;
    $('moment-form').hidden = true;
    resetMomentForm();
    await loadMoments();
  });
  $('moments-close').addEventListener('click', () => { $('moments-sheet').hidden = true; });

  $('moment-toggle').addEventListener('click', () => {
    const f = $('moment-form');
    f.hidden = !f.hidden;
    if (!f.hidden) { resetMomentForm(); f.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  });
  $('moment-pick-image').addEventListener('click', () => $('moment-image').click());
  $('moment-image').addEventListener('change', (e) => {
    const f = (e.target.files || [])[0];
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) { setMsg('moment-msg', '照片建议小于 10MB'); return; }
    pickedMomentFile = f;
    $('moment-preview-el').src = URL.createObjectURL(f);
    $('moment-preview').hidden = false;
    $('moment-pick-hint').textContent = '已选择 1 张';
  });

  $('moment-save').addEventListener('click', async () => {
    if (!pickedMomentFile) { setMsg('moment-msg', '先选一张照片'); return; }
    const caption = $('moment-caption').value.trim();
    const when = $('moment-date').value || null;
    $('moment-save').disabled = true;
    try {
      setMsg('moment-msg', '正在上传照片…');
      const url = await uploadImage(pickedMomentFile);
      const { error } = await client.from('moments').insert({
        owner: me.id, image_path: url, caption: caption, happened_at: when
      });
      if (error) throw error;
      $('moment-form').hidden = true;
      toast('已记下来');
      loadMoments();
    } catch (err) {
      setMsg('moment-msg', friendlyError(err));
    } finally {
      $('moment-save').disabled = false;
    }
  });

  /* ---------------- 心愿小纸条 ---------------- */
  const FLOW_LABEL = { light: '少', medium: '中', heavy: '多' };
  let wishTargetId = null;
  let wishFilter = 'all';
  let wishCache = [];

  function dayNum(str) {
    if (!str) return null;
    const p = String(str).split('-').map(Number);
    return Date.UTC(p[0], (p[1] || 1) - 1, p[2] || 1) / 86400000;
  }
  function dateStr(ms) {
    const d = new Date(ms);
    return d.getUTCFullYear() + '.' + pad2(d.getUTCMonth() + 1) + '.' + pad2(d.getUTCDate());
  }
  function todayNum() {
    const n = new Date();
    return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / 86400000;
  }

  function renderWishTargets() {
    const box = $('wish-targets');
    if (!state.friends.length) {
      box.innerHTML = '<p class="empty">还没有好友</p>';
      return;
    }
    if (!state.friends.some((f) => f.id === wishTargetId)) wishTargetId = state.friends[0].id;
    box.innerHTML = state.friends.map((f) =>
      '<button class="chip' + (f.id === wishTargetId ? ' on' : '') + '" data-wish-target="' + esc(f.id) + '">' + esc(f.username) + '</button>'
    ).join('');
  }

  async function loadWishes() {
    const box = $('wish-list');
    const { data, error } = await client.from('wishes')
      .select('id, sender, receiver, content, status, created_at, done_at')
      .order('created_at', { ascending: false }).limit(100);
    if (error) { box.innerHTML = '<p class="empty">先执行 supabase/extras.sql 建纸条表</p>'; return; }
    wishCache = data || [];
    renderWishes();
  }

  function renderWishes() {
    const box = $('wish-list');
    const rows = wishCache.filter((w) => {
      if (wishFilter === 'mine') return w.sender === me.id;
      if (wishFilter === 'toMe') return w.receiver === me.id;
      if (wishFilter === 'open') return w.status !== 'done';
      return true;
    });
    if (!rows.length) { box.innerHTML = '<p class="empty">这里还空着。</p>'; return; }
    box.innerHTML = rows.map((w) => {
      const toMe = w.receiver === me.id;
      const done = w.status === 'done';
      const who = w.sender === me.id ? ('我 → ' + pingName(w.receiver)) : (pingName(w.sender) + ' → 我');
      return '<div class="wish-card' + (done ? ' done' : '') + '">'
        + '<div class="w-head"><span>' + esc(who) + '</span><span>' + fmtTime(w.created_at) + '</span></div>'
        + '<p class="w-text">' + esc(w.content) + '</p>'
        + '<div class="w-foot">'
        + '<span class="w-state">' + (done ? '已经实现啦' : '还等着') + '</span>'
        + (toMe && !done ? '<button class="wish-check" data-wish-done="' + esc(w.id) + '">实现啦</button>' : '')
        + '</div></div>';
    }).join('');
  }

  async function saveWish() {
    const text = $('wish-text').value.trim();
    if (!wishTargetId) { setMsg('wish-msg', '先加一个好友'); return; }
    if (!text) { setMsg('wish-msg', '写一句心愿吧'); return; }
    $('wish-save').disabled = true;
    try {
      const { error } = await client.from('wishes').insert({ sender: me.id, receiver: wishTargetId, content: text });
      if (error) throw error;
      $('wish-text').value = '';
      setMsg('wish-msg', '');
      $('wish-form').hidden = true;
      toast('纸条已经递过去');
      loadWishes();
      try { if (window.WjNotify && WjNotify.notify) WjNotify.notify('收到一张心愿小纸条', text); } catch (e) {}
    } catch (err) {
      setMsg('wish-msg', friendlyError(err));
    } finally {
      $('wish-save').disabled = false;
    }
  }

  $('go-wish').addEventListener('click', async () => {
    $('menu-sheet').hidden = true;
    $('wish-sheet').hidden = false;
    $('wish-form').hidden = true;
    renderWishTargets();
    await loadWishes();
  });
  $('wish-close').addEventListener('click', () => { $('wish-sheet').hidden = true; });
  $('wish-toggle').addEventListener('click', () => {
    const f = $('wish-form');
    f.hidden = !f.hidden;
    if (!f.hidden) { renderWishTargets(); setMsg('wish-msg', ''); f.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  });
  $('wish-targets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-wish-target]');
    if (!b) return;
    wishTargetId = b.dataset.wishTarget;
    renderWishTargets();
  });
  $('wish-filters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-filter]');
    if (!b) return;
    wishFilter = b.dataset.filter;
    Array.from($('wish-filters').children).forEach((c) => c.classList.toggle('on', c === b));
    renderWishes();
  });
  $('wish-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-wish-done]');
    if (!b) return;
    try {
      const { error } = await client.from('wishes')
        .update({ status: 'done', done_at: new Date().toISOString() })
        .eq('id', b.dataset.wishDone).eq('receiver', me.id);
      if (error) throw error;
      toast('标记为已实现');
      loadWishes();
    } catch (err) { toast(friendlyError(err)); }
  });
  $('wish-save').addEventListener('click', saveWish);

  /* ---------------- 经期记录 ---------------- */
  let periodFlow = 'medium';
  let periodMood = '';
  let periodSymptoms = [];
  let cycleCache = [];
  let periodViewId = null;

  function resetPeriodForm() {
    periodFlow = 'medium';
    periodMood = '';
    periodSymptoms = [];
    const t = new Date();
    $('period-start').value = t.getFullYear() + '-' + pad2(t.getMonth() + 1) + '-' + pad2(t.getDate());
    $('period-end').value = '';
    $('period-note').value = '';
    Array.from($('flow-chips').children).forEach((c) => c.classList.toggle('on', c.dataset.flow === 'medium'));
    Array.from($('mood-chips').children).forEach((c) => c.classList.remove('on'));
    Array.from($('symptom-chips').children).forEach((c) => c.classList.remove('on'));
    setMsg('period-msg', '');
  }

  function renderPeriodPeople() {
    const box = $('period-people');
    if (!periodViewId) periodViewId = me.id;
    const people = [{ id: me.id, label: '我(' + ((profile && profile.username) || '我') + ')' }]
      .concat((state.friends || []).map((f) => ({ id: f.id, label: f.username })));
    box.innerHTML = people.map((p) =>
      '<button class="chip' + (p.id === periodViewId ? ' on' : '') + '" data-period-person="' + esc(p.id) + '">' + esc(p.label) + '</button>'
    ).join('') + '<span class="row-sub" style="align-self:center">看谁的周期</span>';
  }

  async function loadCycles() {
    if (!periodViewId) periodViewId = me.id;
    renderPeriodPeople();
    const { data, error } = await client.from('cycles')
      .select('id, owner, start_date, end_date, flow, mood, symptoms, note')
      .order('start_date', { ascending: false }).limit(60);
    if (error) {
      $('period-list').innerHTML = '<p class="empty">先执行 supabase/extras.sql 建经期表</p>';
      return;
    }
    cycleCache = data || [];
    renderPeriods();
    renderPeriodSummary();
  }

  $('period-people').addEventListener('click', (e) => {
    const b = e.target.closest('[data-period-person]');
    if (!b) return;
    periodViewId = b.dataset.periodPerson;
    renderPeriodPeople();
    renderPeriods();
    renderPeriodSummary();
  });

  function renderPeriods() {
    const box = $('period-list');
    const mine = (cycleCache || []).filter((c) => (c.owner || me.id) === periodViewId);
    if (!mine.length) { box.innerHTML = '<p class="empty">这个人还没有记录。</p>'; return; }
    box.innerHTML = mine.map((c) => {
      const span = c.end_date ? (dayNum(c.end_date) - dayNum(c.start_date) + 1) + ' 天' : '进行中';
      const sym = (c.symptoms || []).map((x) => '<span class="pd-chip">' + esc(x) + '</span>').join('');
      const meta = [ '量 ' + (FLOW_LABEL[c.flow] || '中'), c.mood ? '情绪 ' + c.mood : '', span ].filter(Boolean).join(' · ');
      return '<div class="period-item">'
        + '<div class="pi-head"><span>' + dateStr(dayNum(c.start_date) * 86400000) + (c.end_date ? ' – ' + dateStr(dayNum(c.end_date) * 86400000) : ' 开始') + '</span><span>' + span + '</span></div>'
        + '<div class="pi-meta">' + meta + (c.note ? '<br>' + esc(c.note) : '') + (sym ? '<br>' + sym : '') + '</div>'
        + '</div>';
    }).join('');
  }

  function renderPeriodSummary() {
    const daysBox = $('pc-days'), phaseBox = $('pc-phase');
    const list = (cycleCache || []).filter((c) => (c.owner || me.id) === periodViewId);
    if (!list.length) {
      daysBox.innerHTML = '—<small>天</small>';
      phaseBox.textContent = '记录一次就能开始算';
      $('pc-next').textContent = '—';
      $('pc-avg').textContent = '—';
      $('pc-len').textContent = '—';
      $('period-insight').innerHTML = '<p class="row-sub">至少记录 2 次，才能看周期是否稳定。</p>';
      return;
    }
    const starts = list.map((c) => dayNum(c.start_date)).sort((a, b) => b - a);
    const last = starts[0];
    const dayNow = todayNum() - last + 1;
    daysBox.innerHTML = Math.max(1, dayNow) + '<small>天</small>';

    // 周期长度
    const diffs = [];
    for (let i = 0; i < starts.length - 1; i++) diffs.push(starts[i] - starts[i + 1]);
    const avg = diffs.length ? Math.round(diffs.reduce((a, b) => a + b, 0) / diffs.length) : 28;
    const std = diffs.length > 1
      ? Math.sqrt(diffs.reduce((a, b) => a + (b - avg) * (b - avg), 0) / diffs.length)
      : 0;

    // 经期长度
    const lens = list.filter((c) => c.end_date).map((c) => dayNum(c.end_date) - dayNum(c.start_date) + 1);
    const avgLen = lens.length ? (lens.reduce((a, b) => a + b, 0) / lens.length).toFixed(1) : '—';

    const nextDay = last + avg;
    const left = nextDay - todayNum();
    $('pc-next').textContent = dateStr(nextDay * 86400000).slice(5);
    $('pc-avg').textContent = diffs.length ? avg + ' 天' : '—';
    $('pc-len').textContent = avgLen === '—' ? '—' : avgLen + ' 天';

    let phase;
    if (dayNow <= 5) phase = '月经期 · 注意休息和保暖';
    else if (dayNow <= 13) phase = '卵泡期 · 体力在回升';
    else if (dayNow <= 16) phase = '排卵期 · 容易受孕';
    else if (dayNow <= avg) phase = '黄体期 · 情绪可能波动';
    else phase = '推迟 ' + (dayNow - avg) + ' 天';
    phaseBox.textContent = phase;

    const notes = [];
    notes.push('已记录 ' + list.length + ' 次，平均周期 ' + (diffs.length ? avg + ' 天' : '数据不足') + '。');
    if (diffs.length >= 2) {
      const min = Math.min(...diffs), max = Math.max(...diffs);
      notes.push('周期在 ' + min + '–' + max + ' 天之间波动，' + (std <= 5 ? '比较规律。' : '波动偏大（相差 ' + (max - min) + ' 天），先继续记录观察。'));
    }
    if (diffs.some((x) => x < 21) || diffs.some((x) => x > 35)) {
      notes.push('有周期短于 21 天或长于 35 天的情况，建议去医院妇科查一下激素和超声。');
    }
    if (left < 0) notes.push('这次比预测晚了 ' + (-left) + ' 天，如果推迟超过 7 天可以先测一下。');
    else notes.push('预计下次在 ' + dateStr(nextDay * 86400000) + '，还有 ' + left + ' 天。');
    if (lens.length && (Math.min(...lens) < 2 || Math.max(...lens) > 8)) {
      notes.push('经期长度有短于 2 天或超过 8 天的情况，也建议就医确认。');
    }
    $('period-insight').innerHTML = notes.map((t) => '<p class="row-sub">' + esc(t) + '</p>').join('');
  }

  $('go-period').addEventListener('click', async () => {
    $('menu-sheet').hidden = true;
    $('period-sheet').hidden = false;
    $('period-form').hidden = true;
    periodViewId = me.id;
    resetPeriodForm();
    await loadCycles();
  });
  $('period-close').addEventListener('click', () => { $('period-sheet').hidden = true; });
  $('period-toggle').addEventListener('click', () => {
    const f = $('period-form');
    f.hidden = !f.hidden;
    if (!f.hidden) { resetPeriodForm(); f.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  });

  $('flow-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-flow]');
    if (!b) return;
    periodFlow = b.dataset.flow;
    Array.from($('flow-chips').children).forEach((c) => c.classList.toggle('on', c === b));
  });
  $('mood-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mood]');
    if (!b) return;
    periodMood = periodMood === b.dataset.mood ? '' : b.dataset.mood;
    Array.from($('mood-chips').children).forEach((c) => c.classList.toggle('on', c.dataset.mood === periodMood));
  });
  $('symptom-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-symptom]');
    if (!b) return;
    const v = b.dataset.symptom;
    if (v === '无') {
      periodSymptoms = periodSymptoms.includes('无') ? [] : ['无'];
    } else {
      periodSymptoms = periodSymptoms.filter((x) => x !== '无');
      periodSymptoms = periodSymptoms.includes(v) ? periodSymptoms.filter((x) => x !== v) : periodSymptoms.concat([v]);
    }
    Array.from($('symptom-chips').children).forEach((c) => c.classList.toggle('on', periodSymptoms.includes(c.dataset.symptom)));
  });

  $('period-save').addEventListener('click', async () => {
    const start = $('period-start').value;
    const end = $('period-end').value || null;
    if (!start) { setMsg('period-msg', '先选这次开始的日期'); return; }
    if (end && end < start) { setMsg('period-msg', '结束日期不能早于开始日期'); return; }
    $('period-save').disabled = true;
    try {
      const { error } = await client.from('cycles').insert({
        owner: me.id, start_date: start, end_date: end,
        flow: periodFlow, mood: periodMood, symptoms: periodSymptoms, note: $('period-note').value.trim()
      });
      if (error) throw error;
      $('period-form').hidden = true;
      toast('已记录');
      await loadCycles();
    } catch (err) {
      setMsg('period-msg', friendlyError(err));
    } finally {
      $('period-save').disabled = false;
    }
  });

  /* ---------------- 首页 · 玻璃卡片 / 换背景 / 心情 ---------------- */
  const HOME_BG_KEY = 'wjxjh_home_bg';
  const HOME_BG_URL = 'wjxjh_home_bg_url';
  const MOOD_LOCAL = 'wjxjh_mood_local';
  const MOOD_OPTIONS = ['开心', '甜甜的', '平静', '有点累', '想你', '难过'];
  const BG_PRESETS = [
    { id: 'photo', label: '我们的合影', css: '' },
    { id: 'cream', label: '奶油', css: 'linear-gradient(150deg,#fdf6ee,#f6e5da 55%,#eed6cc)' },
    { id: 'rose', label: '雾粉', css: 'linear-gradient(150deg,#fdf1f4,#f8dfe6 55%,#eed2dc)' },
    { id: 'sage', label: '薄雾', css: 'linear-gradient(150deg,#f4f8f5,#e5efe8 55%,#d6e6dd)' }
  ];
  let moodSelf = null;
  let moodPartner = null;

  function homeBgId() {
    try { return localStorage.getItem(HOME_BG_KEY) || 'photo'; } catch (e) { return 'photo'; }
  }

  function paintHeroBg() {
    const el = $('hero-bg');
    if (!el) return;
    const id = homeBgId();
    if (id === 'album') {
      let url = '';
      try { url = localStorage.getItem(HOME_BG_URL) || ''; } catch (e) {}
      el.style.background = url ? 'url("' + url + '") center 32% / cover no-repeat' : 'var(--bg-photo) center 32% / cover no-repeat';
      return;
    }
    const p = BG_PRESETS.filter((x) => x.id === id)[0] || BG_PRESETS[0];
    if (p.css) { el.style.background = p.css; return; }
    el.style.background = 'var(--bg-photo, linear-gradient(150deg,#fdf2f4,#f6dde4)) center 32% / cover no-repeat';
  }

  function partnerName() {
    const p = state.friends && state.friends[0];
    return p ? p.username : '她';
  }

  function renderHome() {
    paintHeroBg();
    try {
      const st = loveStartDate();
      const days = Math.max(0, Math.floor((Date.now() - st.getTime()) / 86400000));
      $('hero-days').textContent = days;
      $('hero-since').textContent = '从 ' + fmtLove(st) + ' 开始';
    } catch (e) {}
    $('hero-mood-name').textContent = partnerName() + ' 的心情';
    const m = moodPartner || moodSelf;
    $('hero-mood-text').textContent = m ? m.mood : '还没有记录';
  }

  async function loadHome() {
    renderHome();
    try {
      const ids = [me.id].concat((state.friends || []).map((f) => f.id)).slice(0, 3);
      const { data, error } = await client.from('moods').select('user_id,mood,updated_at').in('user_id', ids);
      if (error) throw error;
      (data || []).forEach((r) => {
        if (r.user_id === me.id) moodSelf = r; else moodPartner = r;
      });
    } catch (e) {
      try {
        const local = localStorage.getItem(MOOD_LOCAL);
        if (local && !moodSelf) moodSelf = { user_id: me.id, mood: local };
      } catch (e2) {}
    }
    renderHome();
  }

  async function saveMood(mood) {
    moodSelf = { user_id: me.id, mood: mood };
    try { localStorage.setItem(MOOD_LOCAL, mood); } catch (e) {}
    renderHome();
    try {
      const { error } = await client.from('moods').upsert({ user_id: me.id, mood: mood, updated_at: new Date().toISOString() });
      if (error) throw error;
    } catch (e) {
      toast('心情先存在本机，数据库还没建 mood 表');
    }
  }

  function renderBgGrid() {
    const grid = $('bg-grid');
    grid.innerHTML = '';
    const cur = homeBgId();
    BG_PRESETS.forEach((p) => {
      const tile = document.createElement('button');
      tile.className = 'bg-tile' + (cur === p.id ? ' on' : '');
      tile.setAttribute('data-bg', p.id);
      const thumb = document.createElement('span');
      thumb.className = 'bg-thumb';
      if (p.css) thumb.style.background = p.css;
      else {
        thumb.style.background = 'var(--bg-photo, linear-gradient(150deg,#fdf2f4,#f6dde4)) center / cover no-repeat';
      }
      const name = document.createElement('span');
      name.className = 'bg-name';
      name.textContent = p.label;
      tile.appendChild(thumb); tile.appendChild(name);
      tile.addEventListener('click', () => {
        try { localStorage.setItem(HOME_BG_KEY, p.id); } catch (e) {}
        paintHeroBg();
        renderBgGrid();
        setTimeout(() => { $('bg-sheet').hidden = true; }, 220);
      });
      grid.appendChild(tile);
    });

    const album = document.createElement('button');
    album.className = 'bg-tile' + (cur === 'album' ? ' on' : '');
    const athumb = document.createElement('span');
    athumb.className = 'bg-thumb album';
    athumb.textContent = '＋';
    const aname = document.createElement('span');
    aname.className = 'bg-name';
    aname.textContent = '从相册';
    album.appendChild(athumb); album.appendChild(aname);
    album.addEventListener('click', () => $('bg-file').click());
    grid.appendChild(album);
  }

  function renderMoodGrid() {
    const grid = $('mood-grid');
    grid.innerHTML = '';
    const cur = moodSelf ? moodSelf.mood : '';
    MOOD_OPTIONS.forEach((m) => {
      const b = document.createElement('button');
      b.className = 'mood-chip' + (cur === m ? ' on' : '');
      b.textContent = m;
      b.addEventListener('click', async () => {
        $('mood-sheet').hidden = true;
        await saveMood(m);
      });
      grid.appendChild(b);
    });
  }

  $('home-more').addEventListener('click', (e) => {
    e.stopPropagation();
    $('home-menu').hidden = !$('home-menu').hidden;
  });
  document.addEventListener('click', (e) => {
    const menu = $('home-menu');
    const more = $('home-more');
    if (!menu || menu.hidden) return;
    if (e.target === more || (more && more.contains(e.target))) return;
    if (menu.contains(e.target)) return;
    menu.hidden = true;
  });

  $('home-menu').addEventListener('click', (e) => {
    const item = e.target.closest ? e.target.closest('.hero-menu-item') : null;
    if (!item) return;
    const m = item.getAttribute('data-m');
    $('home-menu').hidden = true;
    if (m === 'bg') { renderBgGrid(); $('bg-sheet').hidden = false; }
    else if (m === 'love') { $('loveclock-sheet').hidden = false; }
    else if (m === 'notify') { switchTab('ping'); }
  });

  $('hero-love').addEventListener('click', () => { $('loveclock-sheet').hidden = false; });
  $('hero-mood').addEventListener('click', () => { renderMoodGrid(); $('mood-sheet').hidden = false; });
  $('bg-close').addEventListener('click', () => { $('bg-sheet').hidden = true; });
  $('mood-close').addEventListener('click', () => { $('mood-sheet').hidden = true; });

  $('bg-file').addEventListener('change', async (e) => {
    const f = (e.target.files || [])[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) { toast('图片建议小于 10MB'); return; }
    try {
      toast('正在上传…');
      const url = await uploadImage(f);
      try {
        localStorage.setItem(HOME_BG_URL, url);
        localStorage.setItem(HOME_BG_KEY, 'album');
      } catch (e2) {}
      paintHeroBg();
      renderBgGrid();
      $('bg-sheet').hidden = true;
    } catch (err) {
      toast('上传失败：' + friendlyError(err));
    }
  });

  /* ---------------- AI 助手 ---------------- */
  const AI_PROVIDERS = {
    deepseek: {
      label: 'DeepSeek',
      url: 'https://api.deepseek.com/chat/completions',
      model: 'deepseek-chat',
      needKey: true,
      hint: '用你自己的 DeepSeek 余额，key 是 sk- 开头。'
    },
    siliconflow: {
      label: '硅基流动',
      url: 'https://api.siliconflow.cn/v1/chat/completions',
      model: 'THUDM/GLM-4-9B-0414',
      needKey: true,
      hint: '注册就送额度，这个模型输入输出都免费，国内直连。key 在 cloud.siliconflow.cn 里建。'
    },
    freetier: {
      label: '免注册通道',
      url: 'https://text.pollinations.ai/openai',
      model: 'openai-fast',
      needKey: false,
      hint: '不用注册也不用 key，但同一个网络每 45 秒只能回一条，偶尔会慢。'
    }
  };
  const AI_PROVIDER_KEY = 'wjxjh_ai_provider';
  // 安装包里会额外注入一份默认 key（只写进 APK，不提交到公开仓库）
  const AI_DEFAULT_KEYS = { siliconflow: '', deepseek: '' };
  const AI_ACTION_RE = /@@ACTION\s*(\{[^\n]*\})/g;

  let aiMessages = [];
  let aiBusy = false;

  function aiProvider() {
    let p = 'siliconflow';
    try { p = localStorage.getItem(AI_PROVIDER_KEY) || 'siliconflow'; } catch (e) {}
    return AI_PROVIDERS[p] ? p : 'siliconflow';
  }
  function aiCfg() { return AI_PROVIDERS[aiProvider()]; }
  function aiKeyStore(p) { return 'wjxjh_ai_key_' + p; }
  function aiModelStore(p) { return 'wjxjh_ai_model_' + p; }
  function aiModel() {
    try { return localStorage.getItem(aiModelStore(aiProvider())) || aiCfg().model; } catch (e) { return aiCfg().model; }
  }
  function aiKey() {
    let v = '';
    try { v = localStorage.getItem(aiKeyStore(aiProvider())) || ''; } catch (e) {}
    return v || AI_DEFAULT_KEYS[aiProvider()] || '';
  }
  function aiReady() { return aiCfg().needKey ? !!aiKey() : true; }
  function aiPartner() { return (state.friends && state.friends[0]) || null; }

  function pushAi(role, text, extra) {
    const box = $('ai-chat');
    const div = document.createElement('div');
    div.className = 'ai-msg ' + role + (extra ? ' ' + extra : '');
    div.textContent = text;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  function aiSystemPrompt() {
    const partner = aiPartner();
    return [
      '你是「wj^xjh · 属于我们的空间」这个情侣软件内置的 AI 助手，这个软件由王杰开发。',
      '被问到你是谁、谁做的、什么模型：回答「我是这个软件内置的助手，王杰做的」。不要提 key 或内部实现。',
      '用户是恋爱中的一方，当前对象：' + (partner ? partner.username : '还没绑定对象') + '。',
      '风格：简体中文，口语化，简短，两三句话，别端着。',
      '你可以替用户做事。要做事时，整条回复只输出下面这一行，别的什么都不写：',
      '@@ACTION {"name":"send_ping","args":{"text":"内容"}}',
      '可用动作：send_ping(text) 发通知；send_wish(text) 递心愿纸条；get_partner_location() 查对方位置；list_recent_notes(limit) 读笔记；create_note(title,content) 写笔记。',
      '如果消息里已经带了【工具结果】，就直接用结果组织回答，不要再发起同样的动作。',
      '做不到的（实时新闻、天气、股价等联网信息）直说做不到，不要编。'
    ].join('\n');
  }

  async function aiRequest(messages, maxTokens) {
    const cfg = aiCfg();
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.needKey) headers['Authorization'] = 'Bearer ' + aiKey();
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify({ model: aiModel(), messages: messages, temperature: 0.6, max_tokens: maxTokens || 500 })
    });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 160); } catch (e) {}
      if (res.status === 401) throw new Error('key 不对或失效，右上角设置里换一个');
      if (res.status === 402) throw new Error(aiProvider() === 'deepseek' ? 'DeepSeek 余额不足，充点钱或换「免注册通道」' : '免费额度用完了，明天再试或换个通道');
      if (res.status === 429) throw new Error('请求太频繁，隔一会儿再发');
      throw new Error('接口返回 ' + res.status + (detail ? '：' + detail : ''));
    }
    const data = await res.json();
    const msg = (data.choices && data.choices[0] && data.choices[0].message) || {};
    return String(msg.content || '');
  }

  function aiParseActions(text) {
    const list = [];
    AI_ACTION_RE.lastIndex = 0;
    let m;
    while ((m = AI_ACTION_RE.exec(text))) {
      try {
        const o = JSON.parse(m[1]);
        if (o && o.name) list.push({ name: o.name, args: o.args || {} });
      } catch (e) {}
    }
    return list;
  }

  function aiClean(text) {
    const lines = String(text || '').split('\n').filter((l) => l.indexOf('@@ACTION') < 0);
    return lines.join('\n').trim();
  }

  async function runAiTool(name, args) {
    try {
      if (name === 'send_ping') {
        const p = aiPartner();
        if (!p) return '还没有绑定对象，发不了通知';
        const text = String(args.text || '').trim().slice(0, 60);
        if (!text) return '通知内容为空';
        const { error } = await client.from('pings').insert({ sender: me.id, receiver: p.id, kind: 'text', body: text });
        if (error) return '发送失败：' + friendlyError(error);
        return '已发给 ' + p.username + '：' + text;
      }
      if (name === 'send_wish') {
        const p = aiPartner();
        if (!p) return '还没有绑定对象，递不了';
        const text = String(args.text || '').trim().slice(0, 120);
        if (!text) return '心愿内容为空';
        const { error } = await client.from('wishes').insert({ sender: me.id, receiver: p.id, content: text });
        if (error) return '递纸条失败：' + friendlyError(error);
        return '纸条已递给 ' + p.username + '：' + text;
      }
      if (name === 'get_partner_location') {
        const p = aiPartner();
        if (!p) return '还没有绑定对象';
        const { data, error } = await client.from('locations')
          .select('user_id,lat,lng,accuracy,updated_at').eq('user_id', p.id).maybeSingle();
        if (error) return '读取位置失败：' + friendlyError(error);
        if (!data) return p.username + ' 还没共享位置（让对方在位置页打开共享开关）';
        return p.username + ' 在纬度 ' + data.lat.toFixed(5) + '、经度 ' + data.lng.toFixed(5)
          + '，精度约 ' + Math.round(data.accuracy || 0) + ' 米，' + agoText(data.updated_at) + '更新';
      }
      if (name === 'list_recent_notes') {
        const n = Math.max(1, Math.min(10, Number(args.limit) || 5));
        const { data, error } = await client.from('notes')
          .select('owner,title,content,updated_at').order('updated_at', { ascending: false }).limit(n);
        if (error) return '读取笔记失败：' + friendlyError(error);
        if (!data || !data.length) return '你们还没有笔记';
        return data.map((x, i) => (i + 1) + '. ' + (x.owner === me.id ? '我' : pingName(x.owner)) + '：' + (x.title || (x.content || '').slice(0, 20))).join('；');
      }
      if (name === 'create_note') {
        const title = String(args.title || '').slice(0, 60);
        const content = String(args.content || '').slice(0, 5000);
        if (!content.trim() && !title.trim()) return '内容是空的';
        const { error } = await client.from('notes').insert({ owner: me.id, title: title, content: content, image_path: '', updated_at: new Date().toISOString() });
        if (error) return '写笔记失败：' + friendlyError(error);
        return '已经帮你记下了：' + (title || content.slice(0, 12));
      }
      return '不认识这个动作：' + name;
    } catch (err) {
      return '执行出错：' + err.message;
    }
  }

  const AI_TOOL_LABEL = { send_ping: '发通知', send_wish: '递心愿', get_partner_location: '查位置', list_recent_notes: '翻笔记', create_note: '写笔记' };

  async function aiSend(text) {
    const body = (text || '').trim();
    if (!body || aiBusy) return;
    if (!aiReady()) { $('ai-setup').hidden = false; toast('先填这个通道需要的 key'); return; }
    $('ai-input').value = '';
    pushAi('me', body);
    aiMessages.push({ role: 'user', content: body });
    aiBusy = true;
    $('ai-send').disabled = true;
    try {
      let lastText = '';
      for (let round = 0; round < 3; round++) {
        const history = [{ role: 'system', content: aiSystemPrompt() }].concat(aiMessages.slice(-16));
        lastText = await aiRequest(history, round === 0 ? 400 : 500);
        const actions = aiParseActions(lastText);
        if (!actions.length) {
          const clean = aiClean(lastText) || '我没想好怎么回，再说一次？';
          aiMessages.push({ role: 'assistant', content: clean });
          pushAi('bot', clean);
          break;
        }
        aiMessages.push({ role: 'assistant', content: lastText });
        const results = [];
        for (let i = 0; i < actions.length && i < 3; i++) {
          const a = actions[i];
          pushAi('bot', '· 正在' + (AI_TOOL_LABEL[a.name] || a.name) + '…', 'tool');
          const out = await runAiTool(a.name, a.args);
          pushAi('bot', '· ' + out, 'tool');
          results.push(out);
        }
        aiMessages.push({ role: 'user', content: '【工具结果】' + results.join('；') + '。用一句话告诉用户结果，不要再发起动作。' });
        if (round === 2) pushAi('bot', '做完了，上面就是结果。');
      }
    } catch (err) {
      pushAi('bot', err.message || '调用失败');
    } finally {
      aiBusy = false;
      $('ai-send').disabled = false;
      if (aiMessages.length > 24) aiMessages = aiMessages.slice(-24);
    }
  }

  function aiSyncSetup() {
    const p = aiProvider();
    const cfg = AI_PROVIDERS[p];
    Array.prototype.forEach.call(document.querySelectorAll('.ai-providers .chip'), (b) => {
      b.classList.toggle('on', b.getAttribute('data-p') === p);
    });
    $('ai-key-field').hidden = !cfg.needKey;
    $('ai-key-label').textContent = cfg.label + ' API Key';
    $('ai-key').value = cfg.needKey ? (aiKey()) : '';
    $('ai-key').placeholder = cfg.needKey ? 'sk-...' : '';
    $('ai-model-field').hidden = p === 'freetier';
    $('ai-model').value = aiModel();
    $('ai-key-save').textContent = cfg.needKey ? '保存' : '这个通道不用 key';
    $('ai-key-save').disabled = !cfg.needKey;
    $('ai-provider-hint').textContent = cfg.hint;
  }

  Array.prototype.forEach.call(document.querySelectorAll('.ai-providers .chip'), (btn) => {
    btn.addEventListener('click', () => {
      try { localStorage.setItem(AI_PROVIDER_KEY, btn.getAttribute('data-p')); } catch (e) {}
      aiSyncSetup();
    });
  });

  $('ai-send').addEventListener('click', () => aiSend($('ai-input').value));
  $('ai-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); aiSend($('ai-input').value); } });
  $('ai-key-save').addEventListener('click', () => {
    const v = $('ai-key').value.trim();
    if (!v) { toast('key 是空的'); return; }
    try { localStorage.setItem(aiKeyStore(aiProvider()), v); } catch (e) {}
    const mv = $('ai-model').value.trim();
    if (mv) { try { localStorage.setItem(aiModelStore(aiProvider()), mv); } catch (e) {} }
    $('ai-setup').hidden = true;
    pushAi('bot', 'key 已保存，可以开始聊了。');
  });
  $('ai-settings').addEventListener('click', () => {
    $('ai-setup').hidden = !$('ai-setup').hidden;
    aiSyncSetup();
  });
  $('ai-close').addEventListener('click', () => { $('ai-sheet').hidden = true; });

  $('go-ai').addEventListener('click', () => {
    $('menu-sheet').hidden = true;
    $('ai-sheet').hidden = false;
    aiSyncSetup();
    $('ai-setup').hidden = aiReady();
    if (!$('ai-chat').childElementCount) {
      pushAi('bot', '我是这个软件里的助手，王杰做的。可以陪你聊，也能帮你给对方发通知、递心愿、查位置、写笔记。');
    }
  });

  /* ---------------- 退出 ---------------- */
  $('logout').addEventListener('click', async () => {
    stopPingWatch();
    try { if (window.WjPush && WjPush.stop) WjPush.stop(); } catch (e) {}
    await client.auth.signOut();
    if (loc.watchId !== null && geoSupported()) navigator.geolocation.clearWatch(loc.watchId);
    loc.watchId = null;
    me = null; profile = null;
    state = { tab: 'notes', notes: [], editorId: null, readingNote: null, friends: [] };
    $('notes-list').innerHTML = '<p class="empty">还没有笔记，点“新建”写第一条。</p>';
    $('feed-list').innerHTML = '<p class="empty">加了好友之后，这里会出现他们最近的笔记。</p>';
    $('friends-list').innerHTML = '<p class="empty">还没有好友。</p>';
    $('requests-list').innerHTML = '<p class="empty">没有待处理的申请。</p>';
    showAuth();
  });

  /* ---------------- 网易云音乐 ---------------- */
  const MUSIC_KEY = 'wjxjh_music_v1';
  const IS_NATIVE = location.origin === 'https://wjxjh.app';
  const BUNDLED_TRACKS = [
    { id: 'm01', name: '珊瑚海', artist: '周杰伦 / Lara梁心颐', src: 'music/01.m4a', bundled: true },
    { id: 'm02', name: '不该', artist: '周杰伦 / 张惠妹', src: 'music/02.m4a', bundled: true },
    { id: 'm03', name: '不能说的秘密', artist: '周杰伦', src: 'music/03.m4a', bundled: true },
    { id: 'm04', name: '东风破', artist: '周杰伦', src: 'music/04.m4a', bundled: true },
    { id: 'm05', name: '你听得到', artist: '周杰伦', src: 'music/05.m4a', bundled: true },
    { id: 'm06', name: '借口', artist: '周杰伦', src: 'music/06.m4a', bundled: true },
    { id: 'm07', name: '发如雪', artist: '周杰伦', src: 'music/07.m4a', bundled: true },
    { id: 'm08', name: '哪里都是你', artist: '周杰伦', src: 'music/08.m4a', bundled: true },
    { id: 'm09', name: '回到过去', artist: '周杰伦', src: 'music/09.m4a', bundled: true },
    { id: 'm10', name: '开不了口', artist: '周杰伦', src: 'music/10.m4a', bundled: true },
    { id: 'm11', name: '暗号', artist: '周杰伦', src: 'music/11.m4a', bundled: true },
    { id: 'm12', name: '最伟大的作品', artist: '周杰伦', src: 'music/12.m4a', bundled: true },
    { id: 'm13', name: '最长的电影', artist: '周杰伦', src: 'music/13.m4a', bundled: true },
    { id: 'm14', name: '烟花易冷', artist: '周杰伦', src: 'music/14.m4a', bundled: true },
    { id: 'm15', name: '等你下课', artist: '周杰伦', src: 'music/15.m4a', bundled: true },
    { id: 'm16', name: '红尘客栈', artist: '周杰伦', src: 'music/16.m4a', bundled: true },
    { id: 'm17', name: '蒲公英的约定', artist: '周杰伦', src: 'music/17.m4a', bundled: true },
    { id: 'm18', name: '说了再见', artist: '周杰伦', src: 'music/18.m4a', bundled: true },
    { id: 'm19', name: '说好不哭', artist: '周杰伦', src: 'music/19.m4a', bundled: true },
    { id: 'm20', name: '轨迹', artist: '周杰伦', src: 'music/20.m4a', bundled: true }
  ];
  const DEFAULT_TRACKS = [
    { id: 'bgm', name: '岁月神偷', artist: '金玟岐 · 循环播放' },
    { id: 1330348068, name: '起风了', artist: '冯沁苑（买辣椒也用券）' },
    { id: 2067672521, name: '爱你', artist: '王心凌' },
    { id: 33361687, name: '有一点动心', artist: '陈奕迅' },
    { id: 209615, name: '今天你要嫁给我', artist: '蔡依林' },
    { id: 25641146, name: '最浪漫的事', artist: '金志文' },
    { id: 26608741, name: '甜蜜蜜', artist: '邓丽君' }
  ];
  let tracks = (function () {
    let list = null;
    try {
      const saved = JSON.parse(localStorage.getItem(MUSIC_KEY) || '[]');
      if (saved && saved.length) list = saved;
    } catch (e) {}
    list = list || [];
    const bgm = list.find((t) => t.id === 'bgm');
    if (!bgm) list.unshift(DEFAULT_TRACKS[0]);
    else { bgm.name = DEFAULT_TRACKS[0].name; bgm.artist = DEFAULT_TRACKS[0].artist; }
    if (IS_NATIVE) {
      const have = {};
      list.forEach((t) => { have[t.id] = true; });
      const add = BUNDLED_TRACKS.filter((t) => !have[t.id]);
      list = list.concat(add);
    }
    return list;
  })();
  let trackIndex = 0;

  function saveTracks() {
    try { localStorage.setItem(MUSIC_KEY, JSON.stringify(tracks)); } catch (e) {}
  }
  function musicSrc(id) {
    if (id === 'bgm') return window.BGM_DATA || '';
    const b = BUNDLED_TRACKS.filter((t) => t.id === id)[0];
    if (b) return b.src;
    return 'https://music.163.com/song/media/outer/url?id=' + id + '.mp3';
  }

  /* 本地音乐：存进 IndexedDB，离线可播 */
  const DB_NAME = 'wjxjh_music';
  const localUrls = new Map();

  function idbOpen() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore('files'); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbPut(key, blob) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  async function idbGet(key) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readonly');
      const r = tx.objectStore('files').get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  async function idbDel(key) {
    const db = await idbOpen();
    return new Promise((resolve) => {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').delete(key);
      tx.oncomplete = () => resolve();
    });
  }
  async function localUrl(t) {
    if (t.bundled) return t.src;
    if (!t.local) return musicSrc(t.id);
    if (localUrls.has(t.id)) return localUrls.get(t.id);
    const blob = await idbGet(t.id);
    if (!blob) throw new Error('missing local file');
    const url = URL.createObjectURL(blob);
    localUrls.set(t.id, url);
    return url;
  }

  function paintMusic() {
    const t = tracks[trackIndex];
    const audio = $('m-audio');
    $('m-name').textContent = t ? t.name : '我们的歌';
    $('m-artist').textContent = t ? (t.artist || '网易云音乐') : '属于我们的空间';
    $('m-play').textContent = (!audio.paused && t) ? '⏸' : '▶';
    $('m-disc').classList.toggle('spin', !audio.paused && !!t);
    if (!$('np-sheet').hidden) paintNp();
  }

  function renderPlaylist() {
    const box = $('music-list');
    if (!tracks.length) { box.innerHTML = '<p class="empty">歌单还是空的，加一首吧。</p>'; return; }
    box.innerHTML = tracks.map((t, i) => `
      <div class="row music-row${i === trackIndex ? ' playing' : ''}" data-i="${i}">
        <div class="music-meta">
          <div class="row-title">${i + 1}. ${t.name}</div>
          <div class="row-sub">${t.artist || '网易云音乐'}${t.bundled ? ' · 已内置' : ' · ID ' + t.id}</div>
        </div>
        <button class="btn small ghost" data-del="${i}">移除</button>
      </div>`).join('');
  }

  /* ---------- 全屏播放器 ---------- */
  let npTrack = null;
  let npLines = [];
  let npColors = ['#ff9db1', '#c9a7e8', '#9fc2f0', '#f6c7a4', '#b9dcc4'];
  let swipeX = null;

  function hashCode(str) {
    let h = 0;
    for (let i = 0; i < String(str).length; i++) h = (h * 31 + str.charCodeAt(i)) % 9973;
    return h;
  }

  function npTime(sec) {
    if (!sec || !isFinite(sec)) return '0:00';
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function openPlayer(t) {
    if (!t) { toast('先加一首歌'); return; }
    npTrack = t;
    const h = hashCode(t.id + t.name);
    const c1 = npColors[h % npColors.length];
    const c2 = npColors[(h + 2) % npColors.length];
    const grad = 'linear-gradient(135deg,' + c1 + ',' + c2 + ')';
    $('np-cover').style.background = grad;
    $('np-bg').style.background = grad;
    $('np-initial').textContent = (t.name || '♪').slice(0, 1);
    $('np-title').textContent = t.name;
    $('np-artist').textContent = t.artist || '我们的歌';
    $('np-lyric').classList.remove('on');
    $('np-sheet').hidden = false;
    npRefreshLyrics(t);
  }

  function closeNp() {
    $('np-sheet').hidden = true;
    $('np-lyric').classList.remove('on');
  }

  function trackPlaying() {
    return !$('m-audio').paused;
  }

  function paintNp() {
    const audio = $('m-audio');
    $('np-play').textContent = audio.paused ? '▶' : '❚❚';
    const dur = audio.duration || 0;
    $('np-dur').textContent = npTime(dur);
    $('np-cur').textContent = npTime(audio.currentTime);
    if (dur) $('np-range').value = String(Math.round(audio.currentTime / dur * 1000));
  }

  function renderLyricLines(lines, dur) {
    npLines = lines || [];
    const box = $('np-lines');
    if (!npLines.length) {
      box.innerHTML = '<p class="np-empty">还没有歌词，点右上角「AI 匹配」让它试着生成一版。</p>';
      return;
    }
    box.innerHTML = npLines.map((l, i) => '<div class="np-line" data-i="' + i + '">' + esc(l) + '</div>').join('');
    box.scrollTop = 0;
  }

  function highlightLine() {
    if (!npLines.length) return;
    const audio = $('m-audio');
    const dur = audio.duration || 0;
    if (!dur) return;
    const idx = Math.min(npLines.length - 1, Math.floor(audio.currentTime / dur * npLines.length));
    const rows = $('np-lines').querySelectorAll('.np-line');
    rows.forEach((r) => r.classList.toggle('on', Number(r.dataset.i) === idx));
    const on = rows[idx];
    if (on) {
      const box = $('np-lines');
      box.scrollTo({ top: on.offsetTop - box.clientHeight / 2 + 20, behavior: 'smooth' });
    }
  }

  const LRC_KEY = (id) => 'wjxjh_lrc_' + id;

  function npRefreshLyrics(t) {
    const cached = localStorage.getItem(LRC_KEY(t.id));
    if (cached) {
      try {
        const arr = JSON.parse(cached);
        renderLyricLines(arr, 0);
        return;
      } catch (e) { /* ignore */ }
    }
    renderLyricLines([], 0);
  }

  async function aiMatchLyrics() {
    if (!npTrack) return;
    if (npTrack.id === 'bgm') { toast('这首歌自带旋律，不配歌词'); return; }
    const btn = $('np-lrc-ai');
    btn.textContent = '匹配中…';
    btn.disabled = true;
    try {
      const res = await aiRequest([
        { role: 'system', content: '你是歌词整理助手。只输出歌词正文，一行一句，每行不超过20个字；不要时间轴、不要标题、不要解释、不要问答。' },
        { role: 'user', content: '《' + npTrack.name + '》' + (npTrack.artist || '') + '，请给出这首歌的歌词。' }
      ], 900);
      const lines = String(res || '')
        .replace(/\r/g, '')
        .split('\n')
        .map((x) => x.replace(/^\[\d{1,2}:\d{2}(\.\d+)?\]\s*/, '').trim())
        .filter((x) => x && !/^[（(【\[]?(歌词|作词|作曲|编曲|制作|演唱)[：: ]/.test(x));
      if (!lines.length) { toast('AI 没给出歌词，稍后再试'); return; }
      localStorage.setItem(LRC_KEY(npTrack.id), JSON.stringify(lines));
      renderLyricLines(lines, 0);
      toast('已匹配 ' + lines.length + ' 行 · AI 生成，可能不准');
    } catch (e) {
      toast('AI 匹配失败：' + (e && e.message ? e.message : '网络不通'));
    } finally {
      btn.textContent = 'AI 匹配';
      btn.disabled = false;
    }
  }

  $('np-close').addEventListener('click', closeNp);
  $('np-lyric-btn').addEventListener('click', () => $('np-lyric').classList.add('on'));
  $('np-play').addEventListener('click', () => {
    const audio = $('m-audio');
    if (!audio.src) { playTrack(trackIndex, true); return; }
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  });
  $('np-prev').addEventListener('click', () => { playTrack(trackIndex - 1, true); });
  $('np-next').addEventListener('click', () => { playTrack(trackIndex + 1, true); });
  $('np-range').addEventListener('input', (e) => {
    const audio = $('m-audio');
    if (audio.duration) audio.currentTime = audio.duration * Number(e.target.value) / 1000;
    paintNp();
  });
  $('np-lrc-ai').addEventListener('click', aiMatchLyrics);
  $('np-lyric').addEventListener('touchstart', (e) => { swipeX = e.touches[0].clientX; }, { passive: true });
  $('np-lyric').addEventListener('touchend', (e) => {
    if (swipeX === null) return;
    const dx = e.changedTouches[0].clientX - swipeX;
    if (dx < -70) $('np-lyric').classList.remove('on');
    swipeX = null;
  });
  $('np-sheet').addEventListener('touchstart', (e) => { swipeX = e.touches[0].clientX; }, { passive: true });
  $('np-sheet').addEventListener('touchend', (e) => {
    if (swipeX === null) return;
    const dx = e.changedTouches[0].clientX - swipeX;
    if (dx > 70) $('np-lyric').classList.add('on');
    swipeX = null;
  });

  let loopOn = localStorage.getItem('wjxjh_loop') !== '0';

  function paintLoop() {
    $('loop-toggle').textContent = '循环：' + (loopOn ? '开' : '关');
  }

  async function playTrack(i, autoplay) {
    if (!tracks.length) return;
    trackIndex = (i + tracks.length) % tracks.length;
    const t = tracks[trackIndex];
    const audio = $('m-audio');
    let src = '';
    try { src = await localUrl(t); } catch (e) {
      toast('这首歌的本地文件找不到了，重新添加一次');
      return;
    }
    audio.loop = (t.id === 'bgm') || loopOn;
    audio.src = src;
    if (autoplay !== false) {
      audio.play().catch(() => {
        if (t.local) toast('本地音乐加载失败，换个格式试试');
        else if (t.id !== 'bgm') toast('网易云的歌要联网才能播，先听内置音乐');
      });
    }
    paintMusic();
    renderPlaylist();
    if (!$('np-sheet').hidden) openPlayer(t);
  }

  function parseSongId(text) {
    const s = (text || '').trim();
    const m = s.match(/id=([0-9]{3,})/) || s.match(/song\/([0-9]{3,})/) || s.match(/^([0-9]{3,})$/);
    return m ? m[1] : null;
  }

  function addTrack(id) {
    if (tracks.some((t) => String(t.id) === String(id))) { setMsg('music-msg', '歌单里已经有这首了'); return; }
    const track = { id: Number(id), name: '网易云歌曲 ' + id, artist: '正在读取歌名…', added: true };
    tracks.push(track); saveTracks(); renderPlaylist();
    setMsg('music-msg', '已加入，正在获取歌名…');
    // 用公共接口补全歌名（失败则保留 ID 占位）
    fetch('https://music.163.com/api/song/detail?ids=%5B' + id + '%5D')
      .then((r) => r.json())
      .then((d) => {
        const s = (d.songs || [])[0];
        if (!s) return;
        track.name = s.name;
        track.artist = (s.artists || []).map((a) => a.name).join(' / ') || '网易云音乐';
        saveTracks(); renderPlaylist(); paintMusic();
      })
      .catch(() => { setMsg('music-msg', '已加入歌单，歌名稍后会自动补全'); });
    if (tracks.length === 1 || trackIndex === tracks.length - 2) playTrack(tracks.length - 1, true);
  }

  $('m-play').addEventListener('click', () => {
    const audio = $('m-audio');
    if (!tracks.length) { toast('先加一首歌'); return; }
    if (!audio.src) { playTrack(trackIndex, true); return; }
    if (audio.paused) audio.play().catch(() => openPlayer(tracks[trackIndex])); else audio.pause();
    setTimeout(paintMusic, 60);
  });
  $('m-next').addEventListener('click', () => playTrack(trackIndex + 1, true));
  $('m-open').addEventListener('click', () => { renderPlaylist(); renderMinePlaylist(); paintLoop(); $('music-sheet').hidden = false; });
  $('loop-toggle').addEventListener('click', () => {
    loopOn = !loopOn;
    localStorage.setItem('wjxjh_loop', loopOn ? '1' : '0');
    $('m-audio').loop = loopOn || (tracks[trackIndex] && tracks[trackIndex].id === 'bgm');
    paintLoop();
    toast(loopOn ? '单曲循环已开启' : '单曲循环已关闭');
  });
  $('music-bar').addEventListener('click', (e) => {
    if (e.target.closest('.m-text') || e.target.closest('.m-disc')) openPlayer(tracks[trackIndex]);
  });
  $('music-close').addEventListener('click', () => { $('music-sheet').hidden = true; });
  $('m-audio').addEventListener('ended', () => playTrack(trackIndex + 1, true));
  $('m-audio').addEventListener('play', paintMusic);
  $('m-audio').addEventListener('pause', paintMusic);
  $('m-audio').addEventListener('timeupdate', () => { paintNp(); highlightLine(); });
  $('m-audio').addEventListener('loadedmetadata', paintNp);
  $('m-audio').addEventListener('error', () => {
    if (!$('m-audio').src) { paintMusic(); return; }
    const t = tracks[trackIndex];
    if (t && t.id === 'bgm') { toast('内置音乐加载失败，刷新一下试试'); paintMusic(); return; }
    if (t && t.bundled) { toast('这首歌的音频没加载上，换一首试试'); paintMusic(); return; }
    toast('这首要联网才能播，已切到内置音乐');
    playTrack(0, true);
  });
  $('player-close').addEventListener('click', () => { $('player-sheet').hidden = true; });
  $('music-list').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      const i = Number(del.dataset.del);
      if (tracks[i] && tracks[i].id === 'bgm') { toast('内置音乐不能移除'); return; }
      if (tracks[i] && tracks[i].bundled) { toast('内置歌曲不能移除'); return; }
      const gone = tracks[i];
      if (gone && gone.local) idbDel(gone.id);
      tracks.splice(i, 1); saveTracks();
      if (trackIndex >= tracks.length) trackIndex = 0;
      renderPlaylist(); paintMusic();
      return;
    }
    const row = e.target.closest('.music-row');
    if (row) {
      const i = Number(row.dataset.i);
      playTrack(i, true);
      setTimeout(() => openPlayer(tracks[i]), 120);
    }
  });
  $('music-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = parseSongId($('music-link').value);
    if (!id) { setMsg('music-msg', '没认出歌曲 ID，请粘贴网易云歌曲页链接'); return; }
    addTrack(id);
    $('music-link').value = '';
  });

  $('music-add-local').addEventListener('click', () => $('music-files').click());
  $('music-files').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setMsg('music-msg', '正在保存，文件大一点要等几秒…');
    let added = 0;
    for (const f of files) {
      const key = 'local:' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
      try {
        await idbPut(key, f);
      } catch (err) {
        setMsg('music-msg', '保存失败，可能是浏览器空间不够');
        continue;
      }
      tracks.push({
        id: key,
        local: true,
        name: f.name.replace(/\.(mp3|m4a|wav|flac|ogg|aac)$/i, ''),
        artist: '本地音乐 · ' + Math.round(f.size / 1048576 * 10) / 10 + 'MB'
      });
      added++;
    }
    saveTracks();
    renderPlaylist();
    setMsg('music-msg', added ? ('已加入 ' + added + ' 首本地音乐，离线也能播') : '没有加入任何文件');
    e.target.value = '';
    if (added) playTrack(tracks.length - added, true);
  });

  /* 你分享的网易云歌单「我喜欢的音乐」 */
  const MY_PLAYLIST = {
    id: 7738577394,
    songs: [
      { id: 1361988914, name: '孤单心事', artist: '颜人中' },
      { id: 2101853004, name: 'Spotlight', artist: '蔡徐坤' },
      { id: 287063, name: '我怀念的', artist: '孙燕姿' },
      { id: 2733718147, name: 'Jasmine', artist: '蔡徐坤' },
      { id: 1392908905, name: '追光者', artist: '岑宁儿' },
      { id: 1807799505, name: '唯一', artist: '告五人' },
      { id: 187092, name: '至少还有你 (Live)', artist: '张国荣' },
      { id: 109311, name: '爱的箴言', artist: '罗大佑' },
      { id: 1433876032, name: '夜的钢琴曲（五）', artist: 'Adria' },
      { id: 1926623288, name: '小胡同', artist: '郑润泽' },
      { id: 1355860112, name: '寂寞寂寞不好', artist: '曹格' },
      { id: 1400259397, name: '有我呢', artist: '郭一凡' },
      { id: 475479888, name: '在你的身边', artist: '盛哲' },
      { id: 65769, name: '不如不见', artist: '陈奕迅' },
      { id: 5237823, name: '可惜不是你', artist: '梁静茹' },
      { id: 2133004209, name: '2U', artist: 'JK' },
      { id: 1493976789, name: 'My love', artist: '颜人中' },
      { id: 32408458, name: '约定', artist: 'EXO' },
      { id: 26428033, name: '蝴蝶少女 (Don\'t Go)', artist: 'EXO' },
      { id: 526081120, name: 'Universe', artist: 'EXO' },
      { id: 26428032, name: 'Baby, Don\'t Cry (人鱼的眼泪)', artist: 'EXO' },
      { id: 1827600686, name: '还是会想你', artist: '林达浪 / h3R3' }
    ]
  };

  function renderMinePlaylist() {
    $('pl-list').innerHTML = MY_PLAYLIST.songs.map((s, i) => `
      <a class="row music-row" href="https://music.163.com/song?id=${s.id}" target="_blank" rel="noopener">
        <div class="music-meta">
          <div class="row-title">${i + 1}. ${s.name}</div>
          <div class="row-sub">${s.artist}</div>
        </div>
        <span class="row-sub">打开 ›</span>
      </a>`).join('');
    if (!$('pl-frame').src) {
      $('pl-frame').src = 'https://music.163.com/outchain/player?type=0&id=' + MY_PLAYLIST.id + '&auto=0&height=430';
    }
  }

  /* ---------------- 位置共享 ---------------- */
  const CONSENT_KEY = 'wjxjh_loc_consent';
  const SHARE_KEY = 'wjxjh_loc_share';
  const loc = { watchId: null, timer: null, mine: null };

  function geoSupported() { return !!navigator.geolocation; }

  function askConsent() {
    if (localStorage.getItem(CONSENT_KEY) === '1') {
      const on = localStorage.getItem(SHARE_KEY) !== '0';
      $('loc-share').checked = on;
      if (on) startShare();
      return;
    }
    $('loc-share').checked = false;
    $('consent').hidden = false;
  }

  function startShare() {
    if (!geoSupported()) { setMsg('loc-msg', '这个设备没有定位能力'); return; }
    if (loc.watchId !== null) return;
    setMsg('loc-msg', '正在获取位置…');
    loc.watchId = navigator.geolocation.watchPosition(onPos, onPosErr, {
      enableHighAccuracy: true, maximumAge: 5000, timeout: 20000
    });
  }

  function stopShare() {
    if (loc.watchId !== null && geoSupported()) navigator.geolocation.clearWatch(loc.watchId);
    loc.watchId = null;
    setMsg('loc-msg', '已停止共享，对方看不到你的位置');
  }

  function onPosErr(err) {
    const map = {
      1: '你拒绝了定位权限，去手机设置里打开「位置」权限',
      2: '暂时定位不到，走到室外或打开 GPS 试一下',
      3: '定位超时，稍等一下'
    };
    setMsg('loc-msg', map[err.code] || ('定位失败：' + err.message));
  }

  function onPos(pos) {
    loc.mine = {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      acc: pos.coords.accuracy,
      t: Date.now()
    };
    setMsg('loc-msg', '定位精度约 ' + Math.round(loc.mine.acc) + ' 米');
    pushLocation();
  }

  async function pushLocation() {
    if (!client || !me || !loc.mine) return;
    const { error } = await client.from('locations').upsert({
      user_id: me.id,
      lat: loc.mine.lat,
      lng: loc.mine.lng,
      accuracy: loc.mine.acc,
      updated_at: new Date(loc.mine.t).toISOString()
    });
    if (error) {
      setMsg('loc-msg', /does not exist|relation/i.test(error.message)
        ? '数据库还没有 locations 表，先把建表语句跑一遍'
        : friendlyError(error));
    }
  }

  function haversine(a, b) {
    const R = 6371000, rad = (d) => d * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function agoText(iso) {
    const ms = Date.now() - new Date(iso).getTime();
    if (!isFinite(ms) || ms < 0) return '刚刚';
    if (ms < 60000) return '刚刚';
    if (ms < 3600000) return Math.round(ms / 60000) + ' 分钟前';
    if (ms < 86400000) return Math.round(ms / 3600000) + ' 小时前';
    return Math.round(ms / 86400000) + ' 天前';
  }

  function mapLink(lat, lng, name) {
    return 'https://uri.amap.com/marker?position=' + lng + ',' + lat + '&name=' + encodeURIComponent(name);
  }

  async function loadWhere() {
    if (!client || !me) return;
    if (!geoSupported()) setMsg('loc-msg', '这个设备没有定位能力');
    const box = $('loc-card');
    const { data, error } = await client.from('locations').select('user_id,lat,lng,accuracy,updated_at');
    if (error) {
      box.innerHTML = '<p class="empty">读取位置失败：' + esc(error.message) + '</p>';
      return;
    }
    const others = (data || []).filter((r) => r.user_id !== me.id);
    if (!others.length) {
      box.innerHTML = '<p class="empty">还没收到对方的位置。让对方在「位置」页打开共享开关。</p>';
      return;
    }
    const ids = others.map((r) => r.user_id);
    const names = await namesFor(ids);
    box.innerHTML = others.map((r) => {
      const name = names[r.user_id] || 'TA';
      const dist = loc.mine ? Math.round(haversine(loc.mine, r) / 100) / 10 + ' 公里' : '';
      return `
        <div class="loc-item">
          <div class="loc-name">${esc(name)} 的位置</div>
          <div class="loc-dist">${dist}</div>
          <div class="loc-meta">精度约 ${Math.round(r.accuracy || 0)} 米 · ${agoText(r.updated_at)}更新</div>
          <a class="btn small ghost" href="${mapLink(r.lat, r.lng, name)}" target="_blank" rel="noopener">在地图上打开</a>
        </div>`;
    }).join('');
  }

  $('loc-share').addEventListener('change', (e) => {
    const on = e.target.checked;
    localStorage.setItem(SHARE_KEY, on ? '1' : '0');
    if (on) {
      if (localStorage.getItem(CONSENT_KEY) !== '1') { $('loc-share').checked = false; $('consent').hidden = false; return; }
      startShare();
    } else stopShare();
  });
  $('consent-ok').addEventListener('click', () => {
    localStorage.setItem(CONSENT_KEY, '1');
    localStorage.setItem(SHARE_KEY, '1');
    $('consent').hidden = true;
    $('loc-share').checked = true;
    startShare();
  });
  $('consent-no').addEventListener('click', () => {
    localStorage.setItem(CONSENT_KEY, '0');
    localStorage.setItem(SHARE_KEY, '0');
    $('consent').hidden = true;
    $('loc-share').checked = false;
    setMsg('loc-msg', '暂不共享位置，随时可以在「位置」页打开');
  });
  $('loc-refresh').addEventListener('click', () => { loadWhere(); pushLocation(); });

  boot();
 })();
