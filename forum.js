// ============================================================
// forum.js — форум класса и профили на Supabase (OD-2).
// Без заполненных ключей (supabase-config.js) весь модуль работает
// в деградированном режиме: вкладка «Форум» показывает инструкцию
// по подключению, «Профіль» — предложение войти после подключения.
// Безопасность:
//  - SDK подгружается динамическим import() только при заполненных ключах;
//  - ВЕСЬ пользовательский контент рендерится через escapeHtml (app.js);
//  - граница доступа — RLS-политики schema.sql, клиентская проверка роли
//    нужна только для видимости UI.
// ============================================================

'use strict';

(function () {
    // --- Состояние модуля ---
    let sb = null;               // SupabaseClient | null
    let session = null;          // текущая сессия
    let myProfile = null;        // profiles строка текущего пользователя
    let postsCache = [];
    let sortMode = 'new';        // new | popular | pinned

    const TAGS = ['ДЗ', 'Контрольна', 'Меми', 'Загальне', 'Офтоп'];

    // Градиенты аватаров (индекс хранится в profiles.avatar_gradient)
    const AVATAR_GRADIENTS = [
        'linear-gradient(135deg, #0A84FF, #5E5CE6)',
        'linear-gradient(135deg, #FF3B30, #FF9500)',
        'linear-gradient(135deg, #30D158, #00C7BE)',
        'linear-gradient(135deg, #BF5AF2, #FF2D55)',
        'linear-gradient(135deg, #FF9500, #FFCC00)',
        'linear-gradient(135deg, #5E5CE6, #64D2FF)'
    ];

    const ROLE_BADGE = { 'Адмін': 'admin', 'Староста': 'starosta' };

    function esc(v) { return window.escapeHtml(v); }

    function configReady() {
        const cfg = window.SUPABASE_CONFIG || {};
        return !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY);
    }

    // Динамический import() пинованной ESM-версии SDK — только при ключах.
    async function initClient() {
        if (!configReady()) return;
        try {
            const mod = await import('https://esm.run/@supabase/supabase-js@2.119.0/+esm');
            sb = mod.createClient(window.SUPABASE_CONFIG.SUPABASE_URL, window.SUPABASE_CONFIG.SUPABASE_ANON_KEY);
            const { data } = await sb.auth.getSession();
            session = data.session || null;
            if (session) await loadMyProfile();
            sb.auth.onAuthStateChange((_evt, s) => {
                session = s;
                myProfile = null;
                if (s) loadMyProfile().then(() => rerender());
                else rerender();
            });
        } catch (e) {
            console.error('Supabase init failed:', e);
            sb = null;
        }
    }

    async function loadMyProfile() {
        if (!sb || !session) return;
        const { data, error } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
        if (error) { console.error(error); return; }
        myProfile = data;
        window.dispatchEvent(new CustomEvent('bento:auth'));
    }

    function isAdmin() {
        return !!(myProfile && myProfile.role === 'Адмін' && !myProfile.banned);
    }

    // --- Хелперы рендера ---

    function avatarHtml(profile) {
        const initials = esc((profile && profile.nickname ? profile.nickname : '?').trim().charAt(0).toUpperCase());
        if (profile && profile.avatar_url) {
            return `<span class="avatar" style="background-image:url('${esc(profile.avatar_url)}')" role="img" aria-label="${esc(profile.nickname)}"></span>`;
        }
        const gi = profile && Number.isInteger(profile.avatar_gradient)
            ? Math.abs(profile.avatar_gradient) % AVATAR_GRADIENTS.length : 0;
        const g = AVATAR_GRADIENTS[gi];
        return `<span class="avatar" style="background:${g}" aria-hidden="true">${initials}</span>`;
    }

    function roleBadgeHtml(role) {
        if (!role || role === 'Учень') return '';
        return `<span class="role-badge ${ROLE_BADGE[role] || ''}">${esc(role)}</span>`;
    }

    function formatDateTime(iso) {
        try {
            return new Date(iso).toLocaleString('uk-UA', {
                day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
            });
        } catch (e) { return ''; }
    }

    // --- Вкладка «Форум» ---

    function renderForum() {
        const root = document.getElementById('forumRoot');
        if (!root) return;

        if (!configReady()) {
            root.innerHTML = `
                <div class="forum-setup">
                    <h2>Форум класу ще не підключено</h2>
                    <p class="admin-muted">Щоб увімкнути форум із профілями, постами та опитуваннями:</p>
                    <ol>
                        <li>Створіть безкоштовний проєкт на <strong>supabase.com</strong>.</li>
                        <li>Відкрийте <strong>SQL Editor</strong> у дашборді проєкту та виконайте файл
                            <code>schema.sql</code> з кореня репозиторію — він створить таблиці,
                            профілі та правила доступу.</li>
                        <li>Скопіюйте <strong>Project URL</strong> і <strong>anon (publishable) key</strong>
                            з налаштувань проєкту (Settings → API).</li>
                        <li>Вставте їх у файл <code>supabase-config.js</code> у корені сайту:</li>
                    </ol>
                    <pre style="margin-top:12px"><code>window.SUPABASE_CONFIG = {
    SUPABASE_URL: 'https://ВАШ-ПРОЄКТ.supabase.co',
    SUPABASE_ANON_KEY: 'ВАШ-ANON-КЛЮЧ'
};</code></pre>
                    <p class="admin-muted" style="margin-top:12px">Після цього оновіть сторінку — форум і профілі запрацюють.
                    Розклад працює незалежно від форуму.</p>
                </div>`;
            return;
        }

        if (!session) {
            root.innerHTML = `
                <div class="forum-setup">
                    <h2>Увійдіть, щоб користуватись форумом</h2>
                    <p class="admin-muted">Вхід і реєстрація — на вкладці «Профіль».</p>
                    <button class="btn-solid" id="goProfile">Перейти до профілю</button>
                </div>`;
            document.getElementById('goProfile').addEventListener('click', () => window.switchTab('profile'));
            return;
        }

        root.innerHTML = `
            <div class="forum-toolbar">
                <div class="forum-sort" role="group" aria-label="Сортування">
                    <button class="chip-btn ${sortMode === 'new' ? 'on' : ''}" data-sort="new">Нові</button>
                    <button class="chip-btn ${sortMode === 'popular' ? 'on' : ''}" data-sort="popular">Популярні</button>
                    <button class="chip-btn ${sortMode === 'pinned' ? 'on' : ''}" data-sort="pinned">Закріплені</button>
                </div>
                <button class="btn-solid forum-new-btn" id="newPostBtn">Новий пост</button>
            </div>
            <div class="post-form" id="postForm" hidden>
                <label class="admin-label">Заголовок<input type="text" class="admin-input" id="pfTitle" maxlength="120"></label>
                <label class="admin-label">Текст<textarea class="admin-input" id="pfBody" rows="4"></textarea></label>
                <div class="tag-select" id="pfTags" role="group" aria-label="Тег"></div>
                <label class="admin-label">Картинка (посилання)<input type="text" class="admin-input" id="pfImage" placeholder="https://…"></label>
                <label class="admin-label" style="flex-direction:row;align-items:center;gap:8px;">
                    <input type="checkbox" id="pfPollToggle"> Додати опитування
                </label>
                <div class="poll-fields" id="pfPollFields" hidden>
                    <label class="admin-label">Питання<input type="text" class="admin-input" id="pfPollQ"></label>
                    <div id="pfOptions"></div>
                    <button class="btn-ghost" id="pfAddOption">+ варіант</button>
                </div>
                <div class="builder-form-actions">
                    <button class="btn-solid" id="pfSubmit">Опублікувати</button>
                    <button class="btn-ghost" id="pfCancel">Скасувати</button>
                </div>
                <div class="builder-status" id="pfStatus" role="status"></div>
            </div>
            <div id="postsList"></div>`;

        const tagsEl = document.getElementById('pfTags');
        tagsEl.innerHTML = TAGS.map(t => `<button class="chip-btn" data-tag="${esc(t)}">#${esc(t)}</button>`).join('');
        let pickedTag = 'Загальне';
        tagsEl.addEventListener('click', (e) => {
            const b = e.target.closest('[data-tag]');
            if (!b) return;
            pickedTag = b.dataset.tag;
            tagsEl.querySelectorAll('.chip-btn').forEach(x => x.classList.toggle('on', x === b));
        });
        tagsEl.querySelector('[data-tag="Загальне"]').classList.add('on');

        const pollToggle = document.getElementById('pfPollToggle');
        pollToggle.addEventListener('change', () => {
            document.getElementById('pfPollFields').hidden = !pollToggle.checked;
            const opts = document.getElementById('pfOptions');
            if (!opts.children.length) addOptionInput();
        });
        document.getElementById('pfAddOption').addEventListener('click', () => addOptionInput());

        function addOptionInput() {
            const opts = document.getElementById('pfOptions');
            if (opts.children.length >= 5) return;
            const row = document.createElement('div');
            row.className = 'poll-option-input';
            row.innerHTML = `<input type="text" class="admin-input" placeholder="Варіант ${opts.children.length + 1}">` +
                (opts.children.length >= 2 ? '<button class="chip-btn" title="Прибрати">−</button>' : '');
            row.querySelector('button').addEventListener('click', () => row.remove());
            opts.appendChild(row);
        }

        document.getElementById('newPostBtn').addEventListener('click', () => {
            const form = document.getElementById('postForm');
            form.hidden = !form.hidden;
        });
        document.getElementById('pfCancel').addEventListener('click', () => {
            document.getElementById('postForm').hidden = true;
        });
        document.getElementById('pfSubmit').addEventListener('click', submitPost);

        document.querySelectorAll('.forum-sort .chip-btn').forEach(b => {
            b.addEventListener('click', () => {
                sortMode = b.dataset.sort;
                renderForum();
            });
        });

        loadPosts();
    }

    async function submitPost() {
        const status = document.getElementById('pfStatus');
        const title = document.getElementById('pfTitle').value.trim();
        const body = document.getElementById('pfBody').value.trim();
        const image = document.getElementById('pfImage').value.trim();
        const usePoll = document.getElementById('pfPollToggle').checked;
        const pollQ = document.getElementById('pfPollQ').value.trim();
        const options = Array.from(document.querySelectorAll('#pfOptions input'))
            .map(i => i.value.trim()).filter(Boolean);

        if (!title || !body) { status.textContent = 'Заголовок і текст обов’язкові.'; status.className = 'builder-status err'; return; }
        if (usePoll && (!pollQ || options.length < 2)) {
            status.textContent = 'Для опитування потрібні питання і щонайменше 2 варіанти.';
            status.className = 'builder-status err';
            return;
        }
        status.textContent = 'Публікація…'; status.className = 'builder-status';

        try {
            const { data: post, error } = await sb.from('posts').insert({
                author_id: session.user.id, title, body, tag: pickedTag, image_url: image || null
            }).select().single();
            if (error) throw error;

            if (usePoll) {
                const { data: poll, error: pe } = await sb.from('polls').insert({
                    post_id: post.id, question: pollQ
                }).select().single();
                if (pe) throw pe;
                const { error: oe } = await sb.from('poll_options').insert(
                    options.map((label, i) => ({ poll_id: poll.id, label, position: i }))
                );
                if (oe) throw oe;
            }

            renderForum();
        } catch (e) {
            status.textContent = 'Помилка: ' + e.message;
            status.className = 'builder-status err';
        }
    }

    async function loadPosts() {
        const list = document.getElementById('postsList');
        if (!sb) return;
        const { data, error } = await sb.from('posts')
            .select('*, author:profiles(*), comments(*, author:profiles(*)), likes(user_id), polls(*, poll_options(*), poll_votes(user_id))')
            .order('created_at', { ascending: false })
            .limit(50);
        if (error) {
            list.innerHTML = `<p class="admin-muted">Не вдалося завантажити стрічку: ${esc(e_message(error))}</p>`;
            return;
        }
        postsCache = data || [];
        renderPosts();
    }

    function e_message(error) { return error && error.message ? error.message : 'невідома помилка'; }

    function sortPosts(posts) {
        const copy = posts.slice();
        if (sortMode === 'popular') {
            copy.sort((a, b) => (b.likes || []).length - (a.likes || []).length);
        } else if (sortMode === 'pinned') {
            copy.sort((a, b) => (b.pinned === true) - (a.pinned === true));
        } else {
            copy.sort((a, b) => (b.pinned === true) - (a.pinned === true)); // закреплённые сверху всегда
        }
        return copy;
    }

    function renderPosts() {
        const list = document.getElementById('postsList');
        if (!list) return;
        const sorted = sortPosts(postsCache);
        if (!sorted.length) {
            list.innerHTML = '<p class="admin-muted">Постів ще немає. Створіть перший!</p>';
            return;
        }
        list.innerHTML = '';
        for (const post of sorted) renderPostCard(list, post);
    }

    function renderPostCard(list, post) {
        const card = document.createElement('div');
        card.className = 'post-card' + (post.pinned ? ' pinned' : '');
        const author = post.author || {};
        const liked = session && (post.likes || []).some(l => l.user_id === session.user.id);
        const isOwner = session && post.author_id === session.user.id;
        const poll = post.polls && post.polls[0];

        card.innerHTML = `
            ${post.pinned ? '<div class="post-pin-note">📌 Закріплено</div>' : ''}
            <div class="post-head">
                ${avatarHtml(author)}
                <div class="post-author">
                    <div class="post-author-name">${esc(author.nickname || 'Невідомий')} ${roleBadgeHtml(author.role)}</div>
                    <div class="post-date">${esc(formatDateTime(post.created_at))}</div>
                </div>
                <span class="post-tag">#${esc(post.tag)}</span>
            </div>
            <div class="post-title">${esc(post.title)}</div>
            <div class="post-body">${esc(post.body)}</div>
            ${post.image_url ? `<img class="post-image" src="${esc(post.image_url)}" alt="Зображення поста" loading="lazy">` : ''}
            ${poll ? renderPollHtml(post, poll) : ''}
            <div class="post-actions">
                <button class="like-btn ${liked ? 'liked' : ''}" data-act="like">❤ ${(post.likes || []).length}</button>
                <button class="comment-toggle" data-act="comments">💬 ${(post.comments || []).length}</button>
                <button class="report-btn" data-act="report">🚩 Скарга${post.report_count ? ' · ' + post.report_count : ''}</button>
                ${isAdmin() ? `<button class="pin-btn ${post.pinned ? 'on' : ''}" data-act="pin">📌</button>` : ''}
                ${isOwner || isAdmin() ? `<button class="report-btn" data-act="delete">Видалити</button>` : ''}
            </div>
            <div class="comments" data-comments hidden>
                ${(post.comments || []).map(c => `
                    <div class="comment-row">
                        <span class="comment-author">${esc(c.author && c.author.nickname ? c.author.nickname : '?')}:</span>
                        <span>${esc(c.body)}</span>
                    </div>`).join('')}
                <form class="comment-form">
                    <input type="text" class="admin-input" placeholder="Коментар…" maxlength="500">
                    <button class="btn-solid" type="submit">Надіслати</button>
                </form>
            </div>`;

        // Лайк: spring-анимация на transform (класс .like-btn:active)
        card.querySelector('[data-act="like"]').addEventListener('click', () => toggleLike(post));
        card.querySelector('[data-act="comments"]').addEventListener('click', () => {
            const box = card.querySelector('[data-comments]');
            box.hidden = !box.hidden;
        });
        card.querySelector('[data-act="report"]').addEventListener('click', () => reportPost(post));
        const pinBtn = card.querySelector('[data-act="pin"]');
        if (pinBtn) pinBtn.addEventListener('click', () => togglePin(post));
        const delBtn = card.querySelector('[data-act="delete"]');
        if (delBtn) delBtn.addEventListener('click', () => deletePost(post));

        const cform = card.querySelector('.comment-form');
        cform.addEventListener('submit', async (e) => {
            e.preventDefault();
            const input = cform.querySelector('input');
            const body = input.value.trim();
            if (!body) return;
            const { error } = await sb.from('comments').insert({
                post_id: post.id, author_id: session.user.id, body
            });
            if (error) { alert('Не вдалося надіслати коментар: ' + error.message); return; }
            loadPosts();
        });

        if (poll) bindPollActions(card, post, poll);
        list.appendChild(card);
    }

    // --- Опросы ---

    function renderPollHtml(post, poll) {
        const total = (poll.poll_votes || []).length;
        const myVote = session && (poll.poll_votes || []).find(v => v.user_id === session.user.id);
        return `
            <div class="poll" data-poll="${esc(poll.id)}">
                <div class="poll-question">${esc(poll.question)}</div>
                ${poll.poll_options.map(opt => {
                    const votes = (poll.poll_votes || []).filter(v => v.option_id === opt.id).length;
                    const pct = total ? Math.round(votes / total * 100) : 0;
                    return `
                        <button class="poll-option ${myVote && myVote.option_id === opt.id ? 'voted' : ''}"
                                data-option="${esc(opt.id)}">
                            <span class="poll-fill" style="transform:scaleX(${total ? pct / 100 : 0})"></span>
                            <span class="poll-label">${esc(opt.label)}</span>
                            <span class="poll-pct">${total ? pct + '%' : ''}</span>
                        </button>`;
                }).join('')}
                <div class="post-date">${total ? `Голосів: ${total}` : 'Ще немає голосів'}</div>
            </div>`;
    }

    function bindPollActions(card, post, poll) {
        card.querySelectorAll('.poll-option').forEach(btn => {
            btn.addEventListener('click', async () => {
                if (!session) { alert('Увійдіть, щоб голосувати.'); return; }
                const optionId = btn.dataset.option;
                // Один голос на пользователя: перезапись через upsert по PK (poll_id, user_id)
                const { error } = await sb.from('poll_votes').upsert({
                    poll_id: poll.id, user_id: session.user.id, option_id: optionId
                });
                if (error) { alert('Не вдалося проголосувати: ' + error.message); return; }
                // Проценты обновляются перезапросом (realtime отложен)
                loadPosts();
            });
        });
    }

    // --- Лайки / жалобы / закрепление / удаление ---

    async function toggleLike(post) {
        if (!session) { alert('Увійдіть, щоб ставити лайки.'); return; }
        const liked = (post.likes || []).some(l => l.user_id === session.user.id);
        if (liked) {
            const { error } = await sb.from('likes')
                .delete()
                .eq('post_id', post.id).eq('user_id', session.user.id);
            if (error) { alert(error.message); return; }
            // Карма автора уменьшается на 1
            if (post.author_id) await sb.rpc('adjust_karma', { author: post.author_id, delta: -1 });
        } else {
            const { error } = await sb.from('likes').insert({ post_id: post.id, user_id: session.user.id });
            if (error) { alert(error.message); return; }
            if (post.author_id) await sb.rpc('adjust_karma', { author: post.author_id, delta: 1 });
        }
        loadPosts();
    }

    async function reportPost(post) {
        const { error } = await sb.rpc('report_post', { post: post.id });
        if (error) { alert('Не вдалося надіслати скаргу: ' + error.message); return; }
        loadPosts();
    }

    async function togglePin(post) {
        const { error } = await sb.from('posts').update({ pinned: !post.pinned }).eq('id', post.id);
        if (error) { alert('Не вдалося закріпити: ' + error.message); return; }
        loadPosts();
    }

    async function deletePost(post) {
        if (!confirm('Видалити цей пост?')) return;
        const { error } = await sb.from('posts').delete().eq('id', post.id);
        if (error) { alert('Не вдалося видалити: ' + error.message); return; }
        loadPosts();
    }

    // --- Вкладка «Профіль» ---

    function renderProfile() {
        const root = document.getElementById('profileRoot');
        if (!root) return;

        if (!configReady()) {
            root.innerHTML = `
                <div class="forum-setup">
                    <h2>Профілі з’являться після підключення Supabase</h2>
                    <p class="admin-muted">Інструкція з підключення — на вкладці «Форум класу».</p>
                </div>`;
            return;
        }

        if (!session) {
            root.innerHTML = `
                <div class="profile-card">
                    <div class="auth-tabs">
                        <button class="chip-btn on" id="authTabIn">Вхід</button>
                        <button class="chip-btn" id="authTabUp">Реєстрація</button>
                    </div>
                    <div class="auth-card">
                        <label class="admin-label">Email<input type="email" class="admin-input" id="authEmail" autocomplete="email"></label>
                        <label class="admin-label">Пароль<input type="password" class="admin-input" id="authPass" autocomplete="current-password" minlength="6"></label>
                        <label class="admin-label" id="nickWrap" hidden>Нікнейм<input type="text" class="admin-input" id="authNick" maxlength="30"></label>
                        <button class="btn-solid" id="authSubmit">Увійти</button>
                        <div class="builder-status" id="authStatus" role="status"></div>
                    </div>
                </div>`;

            let mode = 'in';
            const tabIn = document.getElementById('authTabIn');
            const tabUp = document.getElementById('authTabUp');
            const submit = document.getElementById('authSubmit');
            const nickWrap = document.getElementById('nickWrap');
            tabIn.addEventListener('click', () => { mode = 'in'; tabIn.classList.add('on'); tabUp.classList.remove('on'); nickWrap.hidden = true; submit.textContent = 'Увійти'; });
            tabUp.addEventListener('click', () => { mode = 'up'; tabUp.classList.add('on'); tabIn.classList.remove('on'); nickWrap.hidden = false; submit.textContent = 'Створити акаунт'; });

            submit.addEventListener('click', async () => {
                const status = document.getElementById('authStatus');
                const email = document.getElementById('authEmail').value.trim();
                const pass = document.getElementById('authPass').value;
                const nick = document.getElementById('authNick') ? document.getElementById('authNick').value.trim() : '';
                if (!email || !pass) { status.textContent = 'Введіть email і пароль.'; status.className = 'builder-status err'; return; }
                status.textContent = 'Зачекайте…'; status.className = 'builder-status';
                try {
                    if (mode === 'up') {
                        const { error } = await sb.auth.signUp({
                            email, password: pass,
                            options: { data: { nickname: nick || email.split('@')[0] } }
                        });
                        if (error) throw error;
                        status.textContent = 'Акаунт створено! Перевірте пошту (якщо підтвердження увімкнено).';
                        status.className = 'builder-status ok';
                    } else {
                        const { error } = await sb.auth.signInWithPassword({ email, password: pass });
                        if (error) throw error;
                    }
                } catch (e) {
                    status.textContent = 'Помилка: ' + e.message;
                    status.className = 'builder-status err';
                }
            });
            return;
        }

        // Авторизованный пользователь — карточка профиля
        const p = myProfile || { nickname: session.user.email, role: 'Учень' };
        const postsCount = postsCache.filter(x => x.author_id === session.user.id).length || undefined;
        root.innerHTML = `
            <div class="profile-card">
                <div class="profile-head">
                    ${avatarHtml(p)}
                    <div>
                        <div class="profile-name">${esc(p.nickname || '')} ${roleBadgeHtml(p.role)}</div>
                        <div class="profile-status">${esc(session.user.email || '')}</div>
                    </div>
                </div>
                <div class="profile-stats">
                    <div class="stat-box"><div class="stat-value">${p.karma || 0}</div><div class="stat-label">Карма</div></div>
                    <div class="stat-box"><div class="stat-value">${postsCount || 0}</div><div class="stat-label">Пости</div></div>
                </div>
                <label class="admin-label">Нікнейм<input type="text" class="admin-input" id="profNick" maxlength="30" value="${esc(p.nickname || '')}"></label>
                <label class="admin-label">Focus-статус (до 40 символів)<input type="text" class="admin-input" id="profStatus" maxlength="40" value="${esc(p.focus_status || '')}"></label>
                <label class="admin-label">Фото аватара (посилання)<input type="text" class="admin-input" id="profAvatar" value="${esc(p.avatar_url || '')}" placeholder="https://…"></label>
                <div class="admin-label">Або оберіть градієнт</div>
                <div class="gradient-picker" id="gradPicker">
                    ${AVATAR_GRADIENTS.map((g, i) => `<button class="gradient-swatch ${p.avatar_gradient === i ? 'selected' : ''}" data-g="${i}" style="background:${g}" aria-label="Градієнт ${i + 1}"></button>`).join('')}
                </div>
                <div class="builder-form-actions">
                    <button class="btn-solid" id="profSave">Зберегти профіль</button>
                    <button class="btn-ghost" id="profLogout">Вийти</button>
                </div>
                <div class="builder-status" id="profSaveStatus" role="status"></div>
            </div>`;

        let pickedGradient = p.avatar_gradient || 0;
        document.getElementById('gradPicker').addEventListener('click', (e) => {
            const b = e.target.closest('[data-g]');
            if (!b) return;
            pickedGradient = Number(b.dataset.g);
            document.querySelectorAll('.gradient-swatch').forEach(x => x.classList.toggle('selected', x === b));
        });

        document.getElementById('profSave').addEventListener('click', async () => {
            const status = document.getElementById('profSaveStatus');
            try {
                const { error } = await sb.from('profiles').update({
                    nickname: document.getElementById('profNick').value.trim(),
                    focus_status: document.getElementById('profStatus').value.trim(),
                    avatar_url: document.getElementById('profAvatar').value.trim() || null,
                    avatar_gradient: pickedGradient
                }).eq('id', session.user.id);
                if (error) throw error;
                await loadMyProfile();
                status.textContent = 'Профіль збережено.';
                status.className = 'builder-status ok';
                renderProfile();
            } catch (e) {
                status.textContent = 'Помилка: ' + e.message;
                status.className = 'builder-status err';
            }
        });

        document.getElementById('profLogout').addEventListener('click', async () => {
            await sb.auth.signOut();
            session = null; myProfile = null;
            renderProfile();
        });
    }

    function rerender() {
        if (!document.getElementById('tab-forum').hidden) renderForum();
        if (!document.getElementById('tab-profile').hidden) renderProfile();
        if (window.BentoApp) window.BentoApp.updateAdminTabVisibility();
    }

    // --- Публичный API модуля ---
    window.BentoForum = {
        isAdmin,
        getProfile: () => myProfile,
        // Провайдер ролей для админки (admin.js читает список профилей)
        getClient: () => sb,
        getSession: () => session,
        onShow: () => renderForum(),
        onProfileShow: () => renderProfile(),
        // После появления ключей/сессии админка перечитывает блоки 3–4
        reloadAdminBlocks: () => { if (window.BentoAdmin) window.BentoAdmin.onShow(); }
    };

    // Инициализация: config уже загружен (defer до forum.js).
    initClient();
})();
