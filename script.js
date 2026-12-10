import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.50.0/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase-config.js';

/* =========================================================
   設定（ここを編集して自分好みにできます）
   ========================================================= */
// NGワード：メッセージ内にあると *** に置き換えます（※ブラウザ側の簡易フィルターです）
const NG_WORDS = ['死ね', 'しね', '殺す', '消えろ', 'きもい', 'キモい', 'うざい', 'ウザい', 'クズ'];

// リアクション
const REACTIONS = ['👍', '❤️', '😂', '😮', '😢'];

// スタンプ。自分のイラストを使う場合は img に画像パスを書く（例：img: 'stamps/neko.png'）
const STAMPS = [
  { id: 'ok',     emoji: '👍', text: 'OK!',         bg: '#ffe08a' },
  { id: 'thanks', emoji: '🙏', text: 'ありがとう',   bg: '#c8f0d4' },
  { id: 'lol',    emoji: '😂', text: '笑',           bg: '#ffd9b3' },
  { id: 'love',   emoji: '😍', text: '好き！',       bg: '#ffc8dd' },
  { id: 'sorry',  emoji: '🙇', text: 'ごめん',       bg: '#d6e4ff' },
  { id: 'cheer',  emoji: '💪', text: 'がんばれ',     bg: '#ffe0e0' },
  { id: 'party',  emoji: '🎉', text: 'おめでとう',   bg: '#f3d9ff' },
  { id: 'sleep',  emoji: '😴', text: 'ねむい',       bg: '#dde3ee' },
  { id: 'hungry', emoji: '🍙', text: 'おなかすいた', bg: '#fff3b0' },
  { id: 'cry',    emoji: '😭', text: 'つらい',       bg: '#cfeaff' },
  { id: 'think',  emoji: '🤔', text: 'うーん',       bg: '#e5e5e5' },
  { id: 'bye',    emoji: '👋', text: 'またね！',     bg: '#d9f7be' }
];

const MAX_REC_SEC = 60;   // 音声メッセージの最大秒数

/* =========================================================
   初期化
   ========================================================= */
const configured = !SUPABASE_URL.includes('YOUR') && !SUPABASE_ANON_KEY.includes('YOUR');
const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
const MEDIA_BASE = `${SUPABASE_URL}/storage/v1/object/public/media/`;

const KEY = { last: 'chat_last_account' };
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initial = name => esc([...String(name).trim()][0] || '?');
const idToEmail = id => `chatly-${id.toLowerCase()}@gmail.com`; // 実際にはメールは送られません（ID+パスワード認証のための内部用）
const isMediaUrl = u => typeof u === 'string' && u.startsWith(MEDIA_BASE);
const loadLast = () => { try { return JSON.parse(localStorage.getItem(KEY.last)); } catch { return null; } };

const fmtTime = iso => new Date(iso).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
function fmtListTime(iso) {
  const d = new Date(iso), now = new Date();
  return d.toDateString() === now.toDateString()
    ? fmtTime(iso)
    : d.toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' });
}

function filterNg(text) {
  return NG_WORDS.reduce((t, w) => t.split(w).join('*'.repeat([...w].length)), text);
}

function genId() {
  const L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', D = '0123456789', ALL = L + D;
  const r = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
  const pick = s => s[r(s.length)];
  const c = [pick(L), pick(D)];
  while (c.length < 6) c.push(pick(ALL));
  for (let i = c.length - 1; i > 0; i--) { const j = r(i + 1); [c[i], c[j]] = [c[j], c[i]]; }
  return c.join('');
}

function authMsg(ex) {
  const m = String(ex?.message || ex);
  if (/Invalid login credentials/i.test(m)) return 'IDまたはパスワードが正しくありません。';
  if (/Email not confirmed/i.test(m)) return 'Supabaseで「Confirm email」をオフにしてください。';
  if (/at least 6/i.test(m)) return 'パスワードは6文字以上にしてください。';
  if (/rate limit|too many/i.test(m)) return '試行回数が多すぎます。しばらく待ってからお試しください。';
  if (/Failed to fetch|network/i.test(m)) return 'ネットワークに接続できません。';
  return m;
}

/* =========================================================
   状態
   ========================================================= */
let me = null;           // { id, code, name, admin }
let friends = [];        // [{ id, code, name }]
let chats = [];          // dm / group
let rooms = [];          // 公開ルーム
let cur = null;          // 開いているチャット { id, type, title }
let replyTo = null;      // 返信先 { id, name, preview }
let holdAuth = false;    // 新規登録中は自動ログイン処理を止める
let listChannel = null;  // 一覧のリアルタイム購読
let msgChannel = null;   // メッセージのリアルタイム購読
const msgCache = new Map();
let autoStick = true;
let blocks = [];            // ブロック中のユーザー [{ id, code, name }]
let blockedIds = new Set();
let searchQuery = '';       // トーク検索の入力
let members = [];           // 開いているチャットのメンバー一覧

/* =========================================================
   画面切り替え
   ========================================================= */
function showAuth() {
  $('app-view').classList.add('hidden');
  $('auth-view').classList.remove('hidden');
  $('setup-warn').classList.toggle('hidden', configured);
  renderLastAccount();
}

function showApp() {
  $('auth-view').classList.add('hidden');
  $('app-view').classList.remove('hidden');
  $('top-username').textContent = me.name;
  $('top-avatar').textContent = [...me.name][0];
  $('my-id-note').textContent = `あなたのID：${me.code}`;
  setSide('chats');
}

function setSide(side) {
  $('side-chats').classList.toggle('hidden', side !== 'chats');
  $('side-friends').classList.toggle('hidden', side !== 'friends');
  document.querySelectorAll('.side-tabs .nav-btn').forEach(b => b.classList.toggle('active', b.dataset.side === side));
}
document.querySelectorAll('.side-tabs .nav-btn').forEach(b => b.addEventListener('click', () => setSide(b.dataset.side)));

/* =========================================================
   認証
   ========================================================= */
document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b === btn));
    $('register-form').classList.toggle('hidden', btn.dataset.tab !== 'register');
    $('login-form').classList.toggle('hidden', btn.dataset.tab !== 'login');
  });
});

$('register-form').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('reg-error');
  err.textContent = '';
  if (!configured) { err.textContent = 'supabase-config.js を設定してください。'; return; }
  const name = $('reg-name').value.trim();
  const pass = $('reg-pass').value;
  if (!name) { err.textContent = 'ニックネームを入力してください。'; return; }

  holdAuth = true;
  try {
    let done = null, code = '', lastErr = null;
    for (let i = 0; i < 8 && !done; i++) {
      code = genId();
      const { data, error } = await sb.auth.signUp({
        email: idToEmail(code), password: pass, options: { data: { name, code } }
      });
      if (!error) { done = data; break; }
      lastErr = error;
      // IDが重複した場合だけ作り直す
      if (!/already|Database error/i.test(error.message)) throw error;
    }
    if (!done) throw lastErr || new Error('IDの発行に失敗しました。もう一度お試しください。');
    if (!done.session) throw new Error('Supabaseで「Confirm email」をオフにしてください。（READMEの手順2）');

    e.target.reset();
    $('new-id').textContent = code;
    $('id-modal').classList.remove('hidden');
  } catch (ex) {
    holdAuth = false;
    err.textContent = authMsg(ex);
  }
});

$('modal-ok').addEventListener('click', async () => {
  $('id-modal').classList.add('hidden');
  holdAuth = false;
  try {
    const { data } = await sb.auth.getSession();
    await enterApp(data.session.user);
  } catch (ex) { console.error(ex); showAuth(); }
});

$('login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('login-error');
  err.textContent = '';
  if (!configured) { err.textContent = 'supabase-config.js を設定してください。'; return; }
  const id = $('login-id').value.trim().toUpperCase();
  const { error } = await sb.auth.signInWithPassword({ email: idToEmail(id), password: $('login-pass').value });
  if (error) { err.textContent = authMsg(error); return; }
  e.target.reset(); // 画面遷移は onAuthStateChange が行う
});

function renderLastAccount() {
  const user = loadLast();
  $('last-account').classList.toggle('hidden', !user);
  if (!user) return;
  $('last-avatar').textContent = [...user.name][0];
  $('last-name').textContent = user.name;
  $('last-id').textContent = `ID：${user.code}`;
  document.querySelector('.tab[data-tab="login"]').click();
}

$('last-account-btn').addEventListener('click', () => {
  const user = loadLast();
  if (!user) return;
  $('login-id').value = user.code;
  $('login-pass').focus();
});

$('logout-btn').addEventListener('click', () => sb.auth.signOut());

/* ログイン状態の監視（ページを開き直しても自動ログイン） */
if (configured) {
  sb.auth.onAuthStateChange((event, session) => {
    // コールバック内で直接Supabaseを呼ぶと固まることがあるため setTimeout で逃がす
    setTimeout(async () => {
      if (holdAuth) return;
      if (!session) { teardown(); showAuth(); return; }
      if (me && me.id === session.user.id) return;
      try { await enterApp(session.user); } catch (ex) { console.error(ex); showAuth(); }
    }, 0);
  });
} else {
  showAuth();
}

async function enterApp(user) {
  const { data: p, error } = await sb.from('profiles').select('id, code, name, admin').eq('id', user.id).single();
  if (error || !p) { await sb.auth.signOut(); throw new Error('プロフィールが見つかりません。'); }
  me = { id: p.id, code: p.code, name: p.name, admin: p.admin === true };
  localStorage.setItem(KEY.last, JSON.stringify({ code: me.code, name: me.name }));
  showApp();
  subscribeLists();
  await Promise.all([loadFriends(), loadBlocks(), loadChats()]);
}

function teardown() {
  if (listChannel) { sb.removeChannel(listChannel); listChannel = null; }
  stopMessages();
  cancelRecording();
  closeDrawer();
  me = null; friends = []; chats = []; rooms = []; cur = null; members = [];
  blocks = []; blockedIds = new Set();
  $('chat-view').classList.add('hidden');
  $('chat-placeholder').classList.remove('hidden');
  $('layout').classList.remove('chat-open');
}

/* =========================================================
   データ読み込み・リアルタイム購読（一覧）
   ========================================================= */
async function loadFriends() {
  const { data, error } = await sb.from('friends')
    .select('profiles!friend_id(id, code, name)').eq('user_id', me.id);
  if (error) { console.error(error); return; }
  friends = data.map(r => r.profiles).filter(Boolean);
  renderGroupMembers();
}

async function loadBlocks() {
  const { data, error } = await sb.from('blocks')
    .select('profiles!blocked_id(id, code, name)').eq('blocker_id', me.id);
  if (error) { console.error(error); return; }
  blocks = data.map(r => r.profiles).filter(Boolean);
  blockedIds = new Set(blocks.map(b => b.id));
  renderBlockList();
}

async function loadChats() {
  const cols = 'id, type, name, created_by, last_message, updated_at, created_at';
  const [roomRes, talkRes] = await Promise.all([
    sb.from('chats').select(cols).eq('type', 'room'),
    sb.from('chats').select(cols + ', chat_members(user_id, profiles(name))').in('type', ['dm', 'group'])
  ]);
  if (roomRes.error || talkRes.error) { console.error(roomRes.error || talkRes.error); return; }
  rooms = roomRes.data.map(c => ({ ...c, members: [] }));
  chats = talkRes.data.map(c => ({
    ...c,
    members: (c.chat_members || []).map(m => ({ user_id: m.user_id, name: m.profiles?.name || '' }))
  }));
  renderChatLists();

  // 開いていたチャットが削除された／入れなくなった場合は閉じる
  if (cur && ![...rooms, ...chats].some(c => c.id === cur.id)) {
    closeChat();
    alert('このチャットは利用できなくなりました（削除された、または退出させられました）。');
  }
}

let reloadTimer = null;
const reloadChatsSoon = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(loadChats, 250); };

function subscribeLists() {
  if (listChannel) sb.removeChannel(listChannel);
  listChannel = sb.channel('lists')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'chats' }, reloadChatsSoon)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_members', filter: `user_id=eq.${me.id}` }, reloadChatsSoon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'friends', filter: `user_id=eq.${me.id}` }, loadFriends)
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'chat_members' }, p => {
      if (cur && p.old?.chat_id === cur.id) refreshMembers();
      reloadChatsSoon();
    })
    .subscribe();
}

/* =========================================================
   チャット一覧
   ========================================================= */
function chatTitle(c) {
  if (c.type === 'dm') return c.members.find(m => m.user_id !== me.id)?.name || '不明なユーザー';
  return c.name;
}

const norm = t => String(t || '').normalize('NFKC').toLowerCase();

function isBlockedDm(c) {
  if (c.type !== 'dm') return false;
  const other = c.members.find(m => m.user_id !== me.id);
  return !!other && blockedIds.has(other.user_id);
}

/* 検索：ルーム名・相手/グループ名・最後のメッセージが対象 */
function matchesSearch(c) {
  const q = norm(searchQuery.trim());
  if (!q) return true;
  return norm(chatTitle(c)).includes(q) || norm(c.last_message).includes(q);
}

function chatItemHtml(c) {
  const title = chatTitle(c);
  const badge = c.type === 'group' ? `<span class="badge">グループ・${c.members.length}人</span>` : '';
  const last = c.last_message || (c.type === 'room' ? 'ルームに参加しよう' : c.type === 'group' ? 'グループが作成されました' : 'チャットを始めましょう');
  return `
    <li class="chat-item ${cur?.id === c.id ? 'active' : ''}" data-id="${esc(c.id)}" title="${esc(title)}">
      <span class="avatar ${c.type === 'dm' ? '' : c.type}">${c.type === 'room' ? '#' : initial(title)}</span>
      <div class="chat-body">
        <div class="chat-name"><span>${esc(title)}</span>${badge}</div>
        <div class="chat-last">${esc(last)}</div>
      </div>
      <span class="chat-time">${c.last_message ? fmtListTime(c.updated_at) : ''}</span>
    </li>`;
}

function renderChatLists() {
  if (!me) return;
  const searching = norm(searchQuery.trim()) !== '';
  const sortedRooms = [...rooms].sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).filter(matchesSearch);
  const visibleChats = chats.filter(c => !isBlockedDm(c)); // ブロック中の相手とのDMは一覧に出さない
  const sortedChats = [...visibleChats].sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)).filter(matchesSearch);

  $('room-list').innerHTML = sortedRooms.map(chatItemHtml).join('');
  $('chat-list').innerHTML = sortedChats.map(chatItemHtml).join('');
  $('room-title').classList.toggle('hidden', searching && !sortedRooms.length);
  $('talk-title').classList.toggle('hidden', searching && !sortedChats.length);
  $('chat-empty').classList.toggle('hidden', searching || visibleChats.length > 0);
  $('search-empty').classList.toggle('hidden', !(searching && !sortedRooms.length && !sortedChats.length));

  document.querySelectorAll('#room-list .chat-item, #chat-list .chat-item').forEach(li =>
    li.addEventListener('click', () => {
      const c = [...rooms, ...chats].find(x => x.id === li.dataset.id);
      if (c) openChat(c);
    }));

  if (cur) {
    const c = [...rooms, ...chats].find(x => x.id === cur.id);
    if (c) {
      cur.title = chatTitle(c);
      cur.ownerId = c.created_by || null;
      $('chat-title').textContent = cur.title;
      if (!$('member-drawer').classList.contains('hidden')) renderMemberDrawer();
    }
  }
}

$('chat-search').addEventListener('input', e => { searchQuery = e.target.value; renderChatLists(); });

$('add-room').addEventListener('click', async () => {
  const name = prompt('新しいルームの名前（20文字まで）');
  if (!name || !name.trim()) return;
  const { error } = await sb.rpc('create_room', { room_name: name.trim().slice(0, 20) });
  if (error) { console.error(error); alert('ルームを作成できませんでした。'); return; }
  loadChats();
});

/* =========================================================
   チャットを開く・メッセージ表示
   ========================================================= */
function stopMessages() {
  if (msgChannel) { sb.removeChannel(msgChannel); msgChannel = null; }
  msgCache.clear();
}

async function openChat(c) {
  if (cur?.id === c.id) { $('layout').classList.add('chat-open'); return; }

  // ルームは開いたときに自動でメンバーになる（キックされていると入れない）
  if (c.type === 'room') {
    const { error } = await sb.rpc('join_room', { cid: c.id });
    if (error) { console.error(error); alert('このルームには入れません。'); reloadChatsSoon(); return; }
  }
  $('layout').classList.add('chat-open');

  stopMessages();
  members = [];
  closeDrawer();
  cur = {
    id: c.id, type: c.type, title: chatTitle(c), ownerId: c.created_by || null,
    otherId: c.type === 'dm' ? (c.members.find(m => m.user_id !== me.id)?.user_id || null) : null
  };
  clearReply();
  $('stamp-panel').classList.add('hidden');
  cancelRecording();

  const box = $('messages');
  box.innerHTML = '';
  $('chat-title').textContent = cur.title;
  $('chat-sub').textContent = 'メンバーを見る ›';
  updateDmBlockBtn();
  $('chat-placeholder').classList.add('hidden');
  $('chat-view').classList.remove('hidden');
  renderChatLists();
  autoStick = true;

  const chatId = c.id;
  // 先に購読してから過去ログを読む（取りこぼし防止。重複はIDで排除）
  msgChannel = sb.channel('msgs-' + chatId)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `chat_id=eq.${chatId}` }, p => upsertMessage(p.new))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: `chat_id=eq.${chatId}` }, p => upsertMessage(p.new))
    .subscribe();
  refreshMembers();

  const { data, error } = await sb.from('messages').select('*')
    .eq('chat_id', chatId).order('created_at', { ascending: false }).limit(200);
  if (cur?.id !== chatId) return;
  if (error) { console.error(error); alert('メッセージを読み込めませんでした。'); return; }
  data.reverse().forEach(m => upsertMessage(m, true));
  box.scrollTop = box.scrollHeight;
}

$('back-btn').addEventListener('click', () => $('layout').classList.remove('chat-open'));

/* 自動スクロール：画像の読み込み後も最下部に追従 */
$('messages').addEventListener('scroll', e => {
  const b = e.target;
  autoStick = b.scrollHeight - b.scrollTop - b.clientHeight < 120;
});
$('messages').addEventListener('load', e => {
  if (autoStick && e.target.tagName === 'IMG') $('messages').scrollTop = $('messages').scrollHeight;
}, true);

/* メッセージを追加（または更新）。時刻順の位置に差し込む */
function upsertMessage(m, silent = false) {
  if (!cur || m.chat_id !== cur.id) return;
  const box = $('messages');
  const stick = autoStick;
  msgCache.set(m.id, m);
  const old = box.querySelector(`[data-id="${CSS.escape(m.id)}"]`);
  if (m.sender_id !== me.id && blockedIds.has(m.sender_id)) { old?.remove(); return; } // ブロック中のユーザーの発言は表示しない
  const el = renderMessage(m);
  if (old) {
    old.replaceWith(el);
  } else {
    const t = Number(el.dataset.ts);
    let ref = null;
    for (let i = box.children.length - 1; i >= 0; i--) {
      if (Number(box.children[i].dataset.ts) <= t) { ref = box.children[i].nextSibling; break; }
      ref = box.children[i];
    }
    box.insertBefore(el, ref);
  }
  if (!silent && stick) { box.scrollTop = box.scrollHeight; }
}

function stampHtml(id) {
  const s = STAMPS.find(x => x.id === id);
  if (!s) return '';
  return s.img
    ? `<div class="stamp"><img src="${esc(s.img)}" alt="${esc(s.text || 'スタンプ')}"></div>`
    : `<div class="stamp" style="background:${s.bg}"><span class="stamp-emoji">${s.emoji}</span><span class="stamp-text">${esc(s.text)}</span></div>`;
}

function previewOf(m) {
  if (m.type === 'image') return '📷 画像';
  if (m.type === 'audio') return '🎤 音声メッセージ';
  if (m.type === 'stamp') return 'スタンプ';
  return String(m.body || '').slice(0, 40);
}

function renderMessage(m) {
  const mine = m.sender_id === me.id;
  const el = document.createElement('div');
  el.className = 'msg ' + (mine ? 'mine' : 'theirs');
  el.dataset.id = m.id;
  el.dataset.ts = new Date(m.created_at).getTime();

  const rt = m.reply_to;
  const quote = rt && rt.id
    ? `<div class="quote" data-goto="${esc(rt.id)}"><b>${esc(rt.name)}</b>${esc(rt.preview)}</div>` : '';

  let content;
  if (m.deleted) {
    content = `<div class="bubble deleted">このメッセージは削除されました</div>`;
  } else if (m.type === 'image' && isMediaUrl(m.data)) {
    content = `<div class="bubble media">${quote}<img class="msg-img" src="${esc(m.data)}" alt="画像"></div>`;
  } else if (m.type === 'audio' && isMediaUrl(m.data)) {
    content = `<div class="bubble media">${quote}<audio controls preload="none" src="${esc(m.data)}"></audio></div>`;
  } else if (m.type === 'stamp') {
    content = `<div class="stamp-msg">${stampHtml(m.stamp)}</div>`;
  } else {
    content = `<div class="bubble">${quote}${esc(m.body)}</div>`;
  }

  const reactions = !m.deleted ? Object.entries(m.reactions || {})
    .filter(([, uids]) => uids.length)
    .map(([emoji, uids]) =>
      `<button class="react ${uids.includes(me.id) ? 'on' : ''}" data-emoji="${esc(emoji)}">${esc(emoji)} ${uids.length}</button>`).join('') : '';

  const canDelete = mine || canDeleteOthers();
  const actions = m.deleted ? '' : `
    <div class="actions">
      ${REACTIONS.map(e => `<button data-act="react" data-emoji="${e}">${e}</button>`).join('')}
      <button data-act="reply" title="返信">↩️</button>
      ${canDelete ? '<button data-act="delete" title="削除">🗑️</button>' : ''}
    </div>`;

  el.innerHTML = `
    ${mine ? '' : `<span class="avatar small">${initial(m.sender_name)}</span>`}
    <div class="msg-main">
      ${mine ? '' : `<span class="msg-name">${esc(m.sender_name)}</span>`}
      <div class="bubble-row">${content}<span class="time">${fmtTime(m.created_at)}</span></div>
      ${reactions ? `<div class="reactions">${reactions}</div>` : ''}
    </div>
    ${actions}`;
  return el;
}

/* メッセージ操作（リアクション・返信・削除・拡大） */
$('messages').addEventListener('click', e => {
  const msgEl = e.target.closest('.msg');
  if (!msgEl) return;
  const id = msgEl.dataset.id;

  const act = e.target.closest('[data-act]');
  if (act) {
    if (act.dataset.act === 'react') toggleReaction(id, act.dataset.emoji);
    if (act.dataset.act === 'reply') startReply(id);
    if (act.dataset.act === 'delete') deleteMessage(id);
    msgEl.classList.remove('show');
    return;
  }
  const r = e.target.closest('.react');
  if (r) { toggleReaction(id, r.dataset.emoji); return; }

  const q = e.target.closest('.quote');
  if (q) {
    const target = $('messages').querySelector(`[data-id="${CSS.escape(q.dataset.goto)}"]`);
    if (target) {
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      target.classList.add('flash');
      setTimeout(() => target.classList.remove('flash'), 1300);
    }
    return;
  }
  const img = e.target.closest('.msg-img');
  if (img) { $('lightbox-img').src = img.src; $('lightbox').classList.remove('hidden'); return; }
  if (e.target.closest('audio')) return;

  document.querySelectorAll('.msg.show').forEach(x => x !== msgEl && x.classList.remove('show'));
  msgEl.classList.toggle('show');
});
$('lightbox').addEventListener('click', () => $('lightbox').classList.add('hidden'));

async function toggleReaction(mid, emoji) {
  const { error } = await sb.rpc('toggle_reaction', { mid, emoji });
  if (error) { console.error(error); alert('リアクションできませんでした。'); }
}

async function deleteMessage(mid) {
  if (!confirm('このメッセージを削除しますか？')) return;
  const { error } = await sb.rpc('delete_message', { mid });
  if (error) {
    console.error(error);
    alert(/permission denied/i.test(error.message)
      ? '他人のメッセージは削除できません。（削除できるのは本人とルーム管理者だけです）'
      : '削除できませんでした。');
  }
}

/* 返信 */
function startReply(mid) {
  const m = msgCache.get(mid);
  if (!m) return;
  replyTo = { id: mid, name: m.sender_name, preview: previewOf(m) };
  $('reply-name').textContent = m.sender_name;
  $('reply-preview').textContent = replyTo.preview;
  $('reply-bar').classList.remove('hidden');
  $('msg-input').focus();
}
function clearReply() { replyTo = null; $('reply-bar').classList.add('hidden'); }
$('reply-cancel').addEventListener('click', clearReply);

/* =========================================================
   送信
   ========================================================= */
async function sendMessage(payload) {
  if (!cur) return;
  const row = { chat_id: cur.id, sender_id: me.id, ...payload };
  if (replyTo) row.reply_to = replyTo;
  clearReply();
  autoStick = true;
  const { data, error } = await sb.from('messages').insert(row).select().single();
  if (error) { console.error(error); alert('送信に失敗しました。'); return; }
  upsertMessage(data); // 自分の画面にはすぐ表示（重複はIDで排除）
  $('messages').scrollTop = $('messages').scrollHeight;
}

$('composer').addEventListener('submit', e => {
  e.preventDefault();
  const input = $('msg-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  sendMessage({ type: 'text', body: filterNg(text) });
});

/* 画像・音声をストレージへアップロードして公開URLを返す */
async function uploadMedia(blob, ext, contentType) {
  const rand = crypto.getRandomValues(new Uint32Array(2)).join('');
  const path = `${me.id}/${Date.now()}_${rand}.${ext}`;
  const { error } = await sb.storage.from('media').upload(path, blob, { contentType, cacheControl: '31536000' });
  if (error) throw new Error('アップロードに失敗しました。');
  return sb.storage.from('media').getPublicUrl(path).data.publicUrl;
}

/* ---------- 画像 ---------- */
$('img-btn').addEventListener('click', () => $('img-input').click());
$('img-input').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (!file.type.startsWith('image/')) { alert('画像ファイルを選んでください。'); return; }
  try {
    const blob = await compressImage(file);
    const url = await uploadMedia(blob, 'jpg', 'image/jpeg');
    await sendMessage({ type: 'image', data: url });
  } catch (ex) { alert(ex.message); }
});

function compressImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const s = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * s));
      c.height = Math.max(1, Math.round(img.height * s));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => b ? resolve(b) : reject(new Error('画像を変換できませんでした。')), 'image/jpeg', 0.8);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('画像を読み込めませんでした。')); };
    img.src = url;
  });
}

/* ---------- スタンプ ---------- */
$('stamp-panel').innerHTML = STAMPS.map(s =>
  `<button type="button" class="stamp-pick" data-stamp="${s.id}" title="${esc(s.text)}">${stampHtml(s.id)}</button>`).join('');
$('stamp-btn').addEventListener('click', () => $('stamp-panel').classList.toggle('hidden'));
$('stamp-panel').addEventListener('click', e => {
  const b = e.target.closest('[data-stamp]');
  if (!b) return;
  $('stamp-panel').classList.add('hidden');
  sendMessage({ type: 'stamp', stamp: b.dataset.stamp });
});

/* ---------- 音声メッセージ ---------- */
let rec = null;

$('mic-btn').addEventListener('click', async () => {
  if (rec) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    alert('このブラウザは音声録音に対応していません。');
    return;
  }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { alert('マイクの使用が許可されていません。ブラウザの設定を確認してください。'); return; }

  const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t));
  const mr = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 });
  const r = { mr, stream, chunks: [], send: false, start: Date.now(), timer: null };
  rec = r;

  mr.ondataavailable = ev => { if (ev.data.size) r.chunks.push(ev.data); };
  mr.onstop = async () => {
    clearInterval(r.timer);
    stream.getTracks().forEach(t => t.stop());
    $('rec-bar').classList.add('hidden');
    $('mic-btn').classList.remove('rec-on');
    if (rec === r) rec = null;
    if (!r.send || !r.chunks.length) return;
    try {
      const type = (mr.mimeType || 'audio/webm').split(';')[0];
      const blob = new Blob(r.chunks, { type });
      const url = await uploadMedia(blob, type.includes('mp4') ? 'm4a' : 'webm', type);
      await sendMessage({ type: 'audio', data: url });
    } catch (ex) { alert(ex.message); }
  };

  r.timer = setInterval(() => {
    const sec = Math.floor((Date.now() - r.start) / 1000);
    $('rec-time').textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    if (sec >= MAX_REC_SEC) { r.send = true; mr.stop(); } // 最大秒数で自動送信
  }, 250);

  $('rec-time').textContent = '0:00';
  $('rec-bar').classList.remove('hidden');
  $('mic-btn').classList.add('rec-on');
  mr.start();
});

$('rec-send').addEventListener('click', () => { if (rec) { rec.send = true; rec.mr.stop(); } });
$('rec-cancel').addEventListener('click', cancelRecording);

function cancelRecording() {
  if (rec && rec.mr.state !== 'inactive') { rec.send = false; rec.mr.stop(); }
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { $('lightbox').classList.add('hidden'); $('stamp-panel').classList.add('hidden'); closeDrawer(); }
});

/* =========================================================
   友達追加
   ========================================================= */
$('search-form').addEventListener('submit', async e => {
  e.preventDefault();
  const q = $('search-input').value.trim();
  const box = $('search-results');
  if (!q) return;
  box.innerHTML = '<li class="note">検索中…</li>';

  try {
    const found = new Map();
    if (/^[A-Za-z0-9]{6}$/.test(q)) {
      const { data } = await sb.from('profiles').select('id, code, name').eq('code', q.toUpperCase());
      (data || []).forEach(u => found.set(u.id, u));
    }
    const like = q.toLowerCase().replace(/[\\%_]/g, '\\$&') + '%';
    const { data: byName, error } = await sb.from('profiles').select('id, code, name')
      .like('name_lower', like).limit(20);
    if (error) throw error;
    (byName || []).forEach(u => found.set(u.id, u));
    found.delete(me.id);

    const users = [...found.values()];
    if (!users.length) { box.innerHTML = '<li class="note">該当するユーザーが見つかりませんでした。</li>'; return; }

    box.innerHTML = users.map(u => {
      const isFriend = friends.some(f => f.id === u.id);
      const isBlocked = blockedIds.has(u.id);
      return `
        <li class="result-item">
          <span class="avatar small">${initial(u.name)}</span>
          <span class="result-info"><strong>${esc(u.name)}</strong><small>ID：${esc(u.code)}</small></span>
          <button class="btn ${isFriend || isBlocked ? 'ghost' : 'primary'}" data-uid="${esc(u.id)}" ${isFriend || isBlocked ? 'disabled' : ''}>
            ${isBlocked ? 'ブロック中' : isFriend ? '追加済み' : '追加'}
          </button>
        </li>`;
    }).join('');

    box.querySelectorAll('button[data-uid]:not([disabled])').forEach(btn =>
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const { error } = await sb.rpc('add_friend', { target: btn.dataset.uid });
        if (error) {
          console.error(error);
          btn.disabled = false;
          alert('友達を追加できませんでした。');
          return;
        }
        btn.textContent = '追加済み';
        btn.className = 'btn ghost';
        await Promise.all([loadFriends(), loadChats()]);
      }));
  } catch (ex) {
    console.error(ex);
    box.innerHTML = '<li class="note">検索に失敗しました。</li>';
  }
});

/* ---------- グループ作成 ---------- */
function renderGroupMembers() {
  const checked = new Set([...document.querySelectorAll('#group-members input:checked')].map(i => i.value));
  $('group-members').innerHTML = friends.length
    ? friends.map(f => `
        <li><label class="member-item">
          <input type="checkbox" value="${esc(f.id)}" ${checked.has(f.id) ? 'checked' : ''}>
          <span class="avatar small">${initial(f.name)}</span>
          <span class="result-info"><strong>${esc(f.name)}</strong><small>ID：${esc(f.code)}</small></span>
        </label></li>`).join('')
    : '<li class="note">友達を追加するとここに表示されます。</li>';
}

$('group-form').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('group-error');
  const name = $('group-name').value.trim();
  const selected = [...document.querySelectorAll('#group-members input:checked')].map(i => i.value);
  if (!selected.length) { err.textContent = 'メンバーを1人以上選択してください。'; return; }
  err.textContent = '';

  const { data: chatId, error } = await sb.rpc('create_group', { group_name: name, member_ids: selected });
  if (error) { console.error(error); err.textContent = 'グループを作成できませんでした。'; return; }

  e.target.reset();
  renderGroupMembers();
  setSide('chats');
  await loadChats();
  const c = chats.find(x => x.id === chatId);
  if (c) openChat(c);
});

/* =========================================================
   メンバー一覧・管理者の操作
   ========================================================= */
// 管理者：全体管理者（profiles.admin）、またはルーム/グループの作成者（created_by）
// ※ created_by が NULL のルームは、全体管理者だけが管理者になる
const isChatAdmin = () => !!cur && !!me && cur.type !== 'dm' && (me.admin || (!!cur.ownerId && cur.ownerId === me.id));
const canDeleteOthers = () => !!me && (me.admin || (!!cur && cur.type !== 'dm' && !!cur.ownerId && cur.ownerId === me.id));
const canManageRoom = () => isChatAdmin() && cur.type === 'room'; // ルーム名の変更・ルームの削除
const canKick = () => isChatAdmin() && cur.type === 'group';      // キックはグループのみ
const isAdminUser = u => u.admin === true || (!!cur && cur.type !== 'dm' && !!cur.ownerId && u.id === cur.ownerId);

function closeChat() {
  stopMessages();
  closeDrawer();
  cancelRecording();
  clearReply();
  cur = null; members = [];
  $('messages').innerHTML = '';
  $('chat-view').classList.add('hidden');
  $('chat-placeholder').classList.remove('hidden');
  $('layout').classList.remove('chat-open');
  renderChatLists();
}

async function refreshMembers() {
  if (!cur) return;
  const chatId = cur.id;
  const { data, error } = await sb.from('chat_members')
    .select('user_id, profiles(id, code, name, admin)').eq('chat_id', chatId);
  if (error || cur?.id !== chatId) return;
  const list = data.map(r => r.profiles).filter(Boolean);
  list.sort((a, b) => (isAdminUser(b) - isAdminUser(a)) || a.name.localeCompare(b.name, 'ja'));
  members = list;
  $('chat-sub').textContent = `メンバー ${list.length}人 ›`;
  if (!$('member-drawer').classList.contains('hidden')) renderMemberDrawer();
}

function openDrawer() {
  if (!cur) return;
  $('member-drawer').classList.remove('hidden');
  renderMemberDrawer();
  refreshMembers();
}
function closeDrawer() { $('member-drawer').classList.add('hidden'); }

function renderMemberDrawer() {
  if (!cur) return;
  const kickable = canKick();
  $('drawer-title').textContent = cur.title;
  $('drawer-count').textContent = `メンバー ${members.length}人`;
  $('member-list').innerHTML = members.length
    ? members.map(u => {
        const isMe = u.id === me.id;
        const blocked = blockedIds.has(u.id);
        const actions = [];
        if (!isMe) actions.push(`<button type="button" class="btn ghost" data-act="${blocked ? 'unblock' : 'block'}" data-uid="${esc(u.id)}">${blocked ? 'ブロック解除' : 'ブロック'}</button>`);
        if (kickable && !isMe && u.id !== cur.ownerId) actions.push(`<button type="button" class="btn ghost danger-text" data-act="kick" data-uid="${esc(u.id)}">キック</button>`);
        return `
          <li class="member-row">
            <span class="avatar small">${initial(u.name)}</span>
            <span class="result-info">
              <strong>${esc(u.name)}${isAdminUser(u) ? '<span class="badge admin">管理者</span>' : ''}${isMe ? '<span class="badge">自分</span>' : ''}</strong>
              <small>ID：${esc(u.code)}</small>
            </span>
            <span class="member-actions">${actions.join('')}</span>
          </li>`;
      }).join('')
    : '<li class="note pad">メンバーはまだいません。</li>';
  $('drawer-admin').classList.toggle('hidden', !canManageRoom());
}

$('chat-head-text').addEventListener('click', openDrawer);
$('drawer-close').addEventListener('click', closeDrawer);
$('drawer-backdrop').addEventListener('click', closeDrawer);

$('member-list').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const u = members.find(x => x.id === b.dataset.uid);
  if (!u) return;
  if (b.dataset.act === 'block') await blockUser(u);
  if (b.dataset.act === 'unblock') await unblockUser(u);
  if (b.dataset.act === 'kick') await kickMember(u);
});

/* グループのキック：chat_members から外す（DBのポリシーで、作成者と全体管理者だけに制限） */
async function kickMember(u) {
  if (!canKick()) return;
  if (!confirm(`${u.name} さんをこのグループから外しますか？`)) return;
  const { data, error } = await sb.from('chat_members').delete()
    .eq('chat_id', cur.id).eq('user_id', u.id).select();
  if (error || !data?.length) { console.error(error); alert('メンバーを外せませんでした。'); return; }
  refreshMembers();
  reloadChatsSoon();
}

$('rename-room').addEventListener('click', async () => {
  if (!canManageRoom()) return;
  const name = prompt('新しいルーム名（20文字まで）', cur.title);
  if (!name || !name.trim() || name.trim() === cur.title) return;
  const { error } = await sb.rpc('rename_room', { cid: cur.id, room_name: name.trim().slice(0, 20) });
  if (error) { console.error(error); alert('ルーム名を変更できませんでした。'); return; }
  await loadChats();
});

$('delete-room').addEventListener('click', async () => {
  if (!canManageRoom()) return;
  if (!confirm(`ルーム「${cur.title}」を削除しますか？\nメッセージもすべて消え、元に戻せません。`)) return;
  const { error } = await sb.rpc('delete_room', { cid: cur.id });
  if (error) { console.error(error); alert('ルームを削除できませんでした。'); return; }
  closeChat();
  await loadChats();
});

/* =========================================================
   ブロック（自分側の表示制御のみ）
   ========================================================= */
async function blockUser(u) {
  if (!u || u.id === me.id) return;
  if (!confirm(`${u.name} さんをブロックしますか？\n・この人の発言が、あなたの画面に表示されなくなります\n・この人とのDMは一覧に表示されなくなります\n（相手には通知されません。解除は「友達追加」タブの「ブロック中のユーザー」から）`)) return;
  const { error } = await sb.from('blocks').insert({ blocker_id: me.id, blocked_id: u.id });
  if (error) { console.error(error); alert('ブロックできませんでした。'); return; }
  await afterBlockChange();
}

async function unblockUser(u) {
  if (!u) return;
  const { error } = await sb.from('blocks').delete().eq('blocker_id', me.id).eq('blocked_id', u.id);
  if (error) { console.error(error); alert('ブロックを解除できませんでした。'); return; }
  await afterBlockChange();
}

async function afterBlockChange() {
  await loadBlocks();
  if (cur?.type === 'dm' && blockedIds.has(cur.otherId)) {
    closeChat(); // ブロックしたDMは一覧から消えるので、開いていたら閉じる
  } else {
    renderChatLists();
    if (cur) rerenderMessages();
    updateDmBlockBtn();
    if (!$('member-drawer').classList.contains('hidden')) renderMemberDrawer();
  }
}

/* DM画面のヘッダーのブロックボタン */
function updateDmBlockBtn() {
  const show = !!cur && cur.type === 'dm' && !!cur.otherId;
  $('dm-block-btn').classList.toggle('hidden', !show);
  if (show) $('dm-block-btn').textContent = blockedIds.has(cur.otherId) ? 'ブロック解除' : 'ブロック';
}
$('dm-block-btn').addEventListener('click', () => {
  if (!cur?.otherId) return;
  const u = { id: cur.otherId, name: cur.title };
  if (blockedIds.has(u.id)) unblockUser(u); else blockUser(u);
});

/* 表示中のメッセージを、ブロック状態に合わせて描き直す */
function rerenderMessages() {
  const box = $('messages');
  box.innerHTML = '';
  [...msgCache.values()]
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    .forEach(m => upsertMessage(m, true));
  box.scrollTop = box.scrollHeight;
}

/* ブロック中のユーザー一覧（解除はここから） */
function renderBlockList() {
  $('block-list').innerHTML = blocks.length
    ? blocks.map(u => `
        <li class="result-item">
          <span class="avatar small">${initial(u.name)}</span>
          <span class="result-info"><strong>${esc(u.name)}</strong><small>ID：${esc(u.code)}</small></span>
          <button type="button" class="btn ghost" data-uid="${esc(u.id)}">解除</button>
        </li>`).join('')
    : '<li class="note">ブロック中のユーザーはいません。</li>';
}

$('block-list').addEventListener('click', e => {
  const b = e.target.closest('button[data-uid]');
  if (b) unblockUser(blocks.find(x => x.id === b.dataset.uid));
});
