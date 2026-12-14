// ============================================================
// admin.js — панель управления из четырёх блоков (OD-2).
// Доступ: роль admin в Supabase (через BentoForum.isAdmin) или
// резервный режим — gh_admin_token в localStorage (без Supabase).
// Без ключей Supabase блоки 3–4 показывают «не підключено».
// ============================================================

'use strict';

(function () {
    let builderDay = null;    // выбранный день (ключ scheduleData)
    let builderMode = null;   // режим выбранного дня
    let builderIndex = null;  // индекс выбранного урока
    let builderDirty = false; // replacement поставлен, но не сохранён

    function esc(v) { return window.escapeHtml(v); }

    function $(id) { return document.getElementById(id); }

    // --- Блок 1 — Швидке керування ---

    function initQuick() {
        document.querySelectorAll('.quick-mode-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const v = btn.dataset.force;
                if (window.BentoApp) window.BentoApp.setForceMode(v);
                syncQuickModes();
            });
        });

        let pickedLevel = 'info';
        const colorsEl = document.querySelector('.ann-colors');
        syncColorPicker(pickedLevel);
        colorsEl.addEventListener('click', (e) => {
            const b = e.target.closest('[data-level]');
            if (!b) return;
            pickedLevel = b.dataset.level;
            syncColorPicker(pickedLevel);
        });

        $('annPublish').addEventListener('click', () => {
            const body = $('annText').value.trim();
            if (!body) return;
            const ann = { body, level: pickedLevel };
            if (window.BentoForum && window.BentoForum.getClient()) {
                publishAnnouncementSupabase(ann);
            } else {
                window.BentoApp.setFallbackAnnouncement(ann);
            }
        });

        $('annClear').addEventListener('click', () => {
            if (window.BentoForum && window.BentoForum.getClient()) {
                deactivateAnnouncementSupabase();
            } else {
                window.BentoApp.setFallbackAnnouncement(null);
            }
            $('annText').value = '';
        });

        syncQuickModes();
    }

    function syncQuickModes() {
        const current = window.BentoApp ? window.BentoApp.getForceMode() : 'auto';
        document.querySelectorAll('.quick-mode-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.force === current);
        });
    }

    function syncColorPicker(level) {
        document.querySelectorAll('.ann-color').forEach(b => {
            b.classList.toggle('selected', b.dataset.level === level);
        });
    }

    async function publishAnnouncementSupabase(ann) {
        const sb = window.BentoForum.getClient();
        try {
            // Активное объявление одно: деактивируем прежние, вставляем новое.
            await sb.from('announcements').update({ active: false }).eq('active', true);
            const session = window.BentoForum.getSession();
            const { error } = await sb.from('announcements').insert({
                body: ann.body, level: ann.level, active: true, author_id: session && session.user.id
            });
            if (error) throw error;
            await refreshAnnouncementFromSupabase();
        } catch (e) {
            alert('Не вдалося опублікувати оголошення: ' + e.message);
        }
    }

    async function deactivateAnnouncementSupabase() {
        const sb = window.BentoForum.getClient();
        const { error } = await sb.from('announcements').update({ active: false }).eq('active', true);
        if (error) { alert('Не вдалося прибрати оголошення: ' + error.message); return; }
        window.BentoApp.renderAnnouncement(null);
    }

    async function refreshAnnouncementFromSupabase() {
        const sb = window.BentoForum.getClient();
        const { data, error } = await sb.from('announcements')
            .select('*').eq('active', true)
            .order('created_at', { ascending: false })
            .limit(1);
        if (error || !data || !data.length) {
            window.BentoApp.renderAnnouncement(null);
            return;
        }
        window.BentoApp.renderAnnouncement({ body: data[0].body, level: data[0].level });
    }

    // --- Блок 2 — Візуальний конструктор ---

    function initBuilder() {
        renderBuilderDays();

        $('bfReplacement').addEventListener('click', () => {
            if (builderDay === null || builderIndex === null) return;
            const schedule = window.BentoApp.getSchedule();
            const bucket = schedule[builderDay];
            const lesson = Array.isArray(bucket)
                ? bucket[builderIndex]
                : (bucket[builderMode] || [])[builderIndex];
            if (!lesson) return;
            lesson.replacement = !lesson.replacement;
            builderDirty = true;
            renderBuilderLessons();
            syncBuilderForm();
        });

        $('builderSave').addEventListener('click', saveFromBuilder);
    }

    function renderBuilderDays() {
        const root = $('builderDays');
        root.innerHTML = '';
        const schedule = window.BentoApp.getSchedule();
        for (const day of Object.keys(schedule)) {
            const btn = document.createElement('button');
            btn.className = 'builder-day-btn';
            btn.textContent = day;
            btn.addEventListener('click', () => {
                builderDay = day;
                builderMode = null;
                builderIndex = null;
                root.querySelectorAll('.builder-day-btn').forEach(b => b.classList.toggle('active', b === btn));
                renderBuilderLessons();
                $('builderForm').hidden = true;
            });
            root.appendChild(btn);
        }
    }

    const MODE_LABELS = { online: 'Онлайн', defense: 'Захист України', offline: 'Очно' };

    function renderBuilderLessons() {
        const root = $('builderLessons');
        root.innerHTML = '';
        if (!builderDay) {
            root.innerHTML = '<p class="admin-muted">Оберіть день.</p>';
            return;
        }
        const schedule = window.BentoApp.getSchedule();
        const bucket = schedule[builderDay];
        if (!bucket) return;

        const entries = Array.isArray(bucket)
            ? [[null, bucket]]
            : ['online', 'defense', 'offline'].map(m => [m, bucket[m] || []]);

        for (const [mode, lessons] of entries) {
            for (let i = 0; i < lessons.length; i++) {
                const lesson = lessons[i];
                if (!lesson) continue;
                const btn = document.createElement('button');
                btn.className = 'builder-lesson-btn';
                btn.innerHTML =
                    `<div>Урок ${i + 1}${mode ? ' · ' + esc(MODE_LABELS[mode] || mode) : ''}${lesson.replacement ? ' <span class="bl-replacement">Заміна</span>' : ''}</div>` +
                    `<div class="bl-meta">${esc(lesson.subject || '')} · ${esc(lesson.time || '')}</div>`;
                btn.addEventListener('click', () => {
                    builderMode = mode;
                    builderIndex = i;
                    builderDirty = false;
                    root.querySelectorAll('.builder-lesson-btn').forEach(b => b.classList.toggle('active', b === btn));
                    $('builderForm').hidden = false;
                    syncBuilderForm();
                });
                root.appendChild(btn);
            }
        }
        if (!root.children.length) root.innerHTML = '<p class="admin-muted">У цьому дні немає уроків.</p>';
    }

    function syncBuilderForm() {
        if (builderDay === null || builderIndex === null) return;
        const schedule = window.BentoApp.getSchedule();
        const bucket = schedule[builderDay];
        const lesson = Array.isArray(bucket)
            ? bucket[builderIndex]
            : (bucket[builderMode] || [])[builderIndex];
        if (!lesson) return;

        $('bfSubject').value = lesson.subject || '';
        $('bfTeacherShort').value = lesson.teacherShort || '';
        $('bfTeacherFull').value = lesson.teacherFull || '';
        $('bfRoom').value = lesson.room || '';
        $('bfTime').value = lesson.time || '';
        $('bfMeet').value = (window.BentoApp.getLinks()[lesson.subject] || '');
        $('bfReplacement').textContent = lesson.replacement ? 'Зняти позначку заміни' : 'Позначити як заміну';
        $('builderStatus').textContent = builderDirty ? 'Є незбережені зміни — натисніть «Зберегти».' : '';
        $('builderStatus').className = 'builder-status';
    }

    async function saveFromBuilder() {
        if (builderDay === null || builderIndex === null) return;
        const status = $('builderStatus');
        const schedule = window.BentoApp.getSchedule();
        const bucket = schedule[builderDay];
        const lesson = Array.isArray(bucket)
            ? bucket[builderIndex]
            : (bucket[builderMode] || [])[builderIndex];
        if (!lesson) return;

        // Поля формы — в объект урока (аддитивно: replacement уже на объекте)
        lesson.subject = $('bfSubject').value.trim();
        lesson.teacherShort = $('bfTeacherShort').value.trim();
        lesson.teacherFull = $('bfTeacherFull').value.trim();
        lesson.room = $('bfRoom').value.trim();
        lesson.time = $('bfTime').value.trim();

        // Ссылка Meet обновляется в subjectLinks
        const links = Object.assign({}, window.BentoApp.getLinks());
        const meet = $('bfMeet').value.trim();
        if (meet) links[lesson.subject] = meet;
        else delete links[lesson.subject];

        const payload = {
            startDate: window.BentoApp.getStartDate ? window.BentoApp.getStartDate() : undefined,
            forceMode: window.BentoApp.getForceMode(),
            subjectLinks: links,
            scheduleData: schedule
        };

        status.textContent = 'Збереження в GitHub…';
        status.className = 'builder-status';
        const ok = await window.BentoApp.saveToGitHub(payload, { btn: $('builderSave'), status });
        if (!ok) return;

        window.BentoApp.applySavedSchedule(schedule, links);
        status.textContent = 'Збережено в GitHub (project3).';
        status.className = 'builder-status ok';
        builderDirty = false;
        renderBuilderLessons();
        syncBuilderForm();
    }

    // --- Блок 3 — Роли ---

    function renderRoles() {
        const root = $('rolesRoot');
        const sb = window.BentoForum ? window.BentoForum.getClient() : null;

        if (!sb) {
            root.innerHTML = '<p class="admin-muted">🔌 Supabase не підключено. ' +
                'Інструкція — на вкладці «Форум класу». Після підключення тут з’явиться ' +
                'керування ролями (Староста/Адмін) та блокуваннями.</p>';
            return;
        }
        if (!window.BentoForum.isAdmin()) {
            root.innerHTML = '<p class="admin-muted">Керування ролями доступне лише адмінам.</p>';
            return;
        }

        sb.from('profiles').select('*').order('created_at', { ascending: false }).limit(100)
            .then(({ data, error }) => {
                if (error) {
                    root.innerHTML = `<p class="admin-muted">Помилка завантаження профілів: ${esc(error.message)}</p>`;
                    return;
                }
                root.innerHTML = '<div class="roles-list"></div>';
                const list = root.querySelector('.roles-list');
                for (const p of data || []) {
                    const row = document.createElement('div');
                    row.className = 'roles-row';
                    row.innerHTML = `
                        <span class="roles-name">${esc(p.nickname || '')}</span>
                        <div class="roles-actions">
                            <button class="chip-btn ${p.role === 'Староста' ? 'on' : ''}" data-role="Староста">Староста</button>
                            <button class="chip-btn ${p.role === 'Адмін' ? 'on' : ''}" data-role="Адмін">Адмін</button>
                            <button class="chip-btn danger ${p.banned ? 'on' : ''}" data-ban>Заблокувати</button>
                        </div>`;

                    row.querySelectorAll('[data-role]').forEach(b => {
                        b.addEventListener('click', () => setRole(p, b.dataset.role));
                    });
                    row.querySelector('[data-ban]').addEventListener('click', () => setBanned(p, !p.banned));
                    list.appendChild(row);
                }
            });
    }

    async function setRole(profile, role) {
        const sb = window.BentoForum.getClient();
        const next = profile.role === role ? 'Учень' : role; // повторный клик снимает
        const { error } = await sb.from('profiles').update({ role: next }).eq('id', profile.id);
        if (error) { alert('Не вдалося змінити роль: ' + error.message); return; }
        renderRoles();
    }

    async function setBanned(profile, banned) {
        const sb = window.BentoForum.getClient();
        const { error } = await sb.from('profiles').update({ banned }).eq('id', profile.id);
        if (error) { alert('Не вдалося змінити блокування: ' + error.message); return; }
        renderRoles();
    }

    // --- Блок 4 — Модерація форуму ---

    function renderModeration() {
        const root = $('modRoot');
        const sb = window.BentoForum ? window.BentoForum.getClient() : null;

        if (!sb) {
            root.innerHTML = '<p class="admin-muted">🔌 Supabase не підключено. ' +
                'Модерація з’явиться після підключення форуму.</p>';
            return;
        }
        if (!window.BentoForum.isAdmin()) {
            root.innerHTML = '<p class="admin-muted">Модерація доступна лише адмінам.</p>';
            return;
        }

        sb.from('posts').select('*, author:profiles(nickname)').order('report_count', { ascending: false })
            .order('created_at', { ascending: false }).limit(20)
            .then(({ data, error }) => {
                if (error) {
                    root.innerHTML = `<p class="admin-muted">Помилка завантаження постів: ${esc(error.message)}</p>`;
                    return;
                }
                root.innerHTML = '<div class="mod-list"></div>';
                const list = root.querySelector('.mod-list');
                for (const post of data || []) {
                    const row = document.createElement('div');
                    row.className = 'mod-row';
                    row.innerHTML = `
                        <span>${post.report_count ? '🚩 ' + post.report_count + ' · ' : ''}${esc(post.title || '')} <span class="post-date">· ${esc(post.author && post.author.nickname ? post.author.nickname : '')}</span></span>
                        <div class="roles-actions">
                            <button class="chip-btn ${post.pinned ? 'on' : ''}" data-pin>📌 Закріпити</button>
                            <button class="chip-btn danger" data-del>Видалити</button>
                        </div>`;
                    row.querySelector('[data-pin]').addEventListener('click', async () => {
                        const { error } = await sb.from('posts').update({ pinned: !post.pinned }).eq('id', post.id);
                        if (error) { alert(error.message); return; }
                        renderModeration();
                    });
                    row.querySelector('[data-del]').addEventListener('click', async () => {
                        const { error } = await sb.from('posts').delete().eq('id', post.id);
                        if (error) { alert(error.message); return; }
                        renderModeration();
                    });
                    list.appendChild(row);
                }
                if (!list.children.length) root.innerHTML = '<p class="admin-muted">Постів ще немає.</p>';
            });
    }

    // --- Видимость и синхронизация ---

    function syncFromApp() {
        syncQuickModes();
        renderBuilderDays();
    }

    window.addEventListener('bento:ready', () => {
        initQuick();
        initBuilder();
        syncFromApp();
        renderRoles();
        renderModeration();
        // Если ключи Supabase заполнены, forum.js подтянет сессию —
        // блоки 3–4 перерисуются по событию bento:auth.
        window.addEventListener('bento:auth', () => {
            renderRoles();
            renderModeration();
            // Активное объявление из Supabase
            if (window.BentoForum.getClient()) refreshAnnouncementFromSupabase();
        });
    });

    window.BentoAdmin = {
        onShow() {
            syncFromApp();
            renderRoles();
            renderModeration();
        }
    };
})();
