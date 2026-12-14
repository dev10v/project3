// Вкладка «Щоденник» (NZ.UA) — OD-3.
// Браузер ніколи не звертається до nz.ua напряму: тільки POST на воркер
// (NZ_WORKER_URL з nz-config.js). Креди живуть у localStorage і стираються
// при виході. Порожній URL = демо-режим із бейджем «Демо».
// Патерн модуля — IIFE + window.BentoDiary.onShow(), як BentoForum/BentoAdmin.
(() => {
    'use strict';

    const CREDENTIALS_KEY = 'bento_nz_credentials';
    const CACHE_KEY = 'bento_nz_cache_v1';
    const CACHE_TTL = 10 * 60 * 1000; // 10 хв: refresh-on-show, R4

    // --- Демо-дані (D1). Рендеряться тим самим кодом, що й живі дані. ---
    function demoData() {
        const day = (offset) => {
            const d = new Date();
            d.setDate(d.getDate() + offset);
            return d.toISOString().slice(0, 10);
        };
        return {
            student: { name: 'Демо-учень 10-В' },
            subjects: [
                { name: 'Алгебра', average: 10.4, grades: [
                    { date: day(-12), value: 11, topic: 'Квадратні рівняння' },
                    { date: day(-8), value: 10, topic: 'Системи рівнянь' },
                    { date: day(-3), value: 10, topic: 'Самостійна робота' }
                ] },
                { name: 'Українська мова', average: 9.2, grades: [
                    { date: day(-11), value: 9, topic: 'Складнопідрядне речення' },
                    { date: day(-5), value: 10, topic: 'Диктант' },
                    { date: day(-1), value: 9, topic: 'Комплексний аналіз тексту' }
                ] },
                { name: 'Історія України', average: 8.0, grades: [
                    { date: day(-9), value: 8, topic: 'Українська революція' },
                    { date: day(-2), value: 8, topic: 'Тематична оцінка' }
                ] },
                { name: 'Фізика', average: 6.5, grades: [
                    { date: day(-10), value: 6, topic: 'Електричний струм' },
                    { date: day(-4), value: 7, topic: 'Лабораторна робота №4' }
                ] },
                { name: 'Захист України', average: 5.0, grades: [
                    { date: day(-7), value: 5, topic: 'Тактика руху відділень' },
                    { date: day(-1), value: 5, topic: 'Практичне заняття' }
                ] }
            ],
            homework: [
                { date: day(0), subject: 'Алгебра', task: '§ 14, вправи 412–415 (п. 3)' },
                { date: day(0), subject: 'Українська мова', task: 'Вправа 188 — подвоїти Голосні в словах' },
                { date: day(1), subject: 'Фізика', task: 'Розв’язати задачі 5.12, 5.14' },
                { date: day(1), subject: 'Історія України', task: 'Підготувати повідомлення про УНР' },
                { date: day(3), subject: 'Фізика', task: 'Повторити формули до теми «Струм»' }
            ]
        };
    }

    // --- Утиліти ---
    function esc(text) {
        return String(text == null ? '' : text)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function nzReady() {
        const cfg = window.NZ_CONFIG || {};
        return !!cfg.NZ_WORKER_URL;
    }

    function workerUrl() {
        return (window.NZ_CONFIG || {}).NZ_WORKER_URL || '';
    }

    function readJson(key) {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : null;
        } catch (e) {
            return null;
        }
    }

    function writeJson(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        } catch (e) {
            // Приватний режим — некритично, дані просто не запам'ятаються
        }
    }

    function removeKey(key) {
        try {
            localStorage.removeItem(key);
        } catch (e) { /* нічого чистити */ }
    }

    function todayStr(offsetDays) {
        const d = new Date();
        d.setDate(d.getDate() + (offsetDays || 0));
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${d.getFullYear()}-${m}-${day}`;
    }

    // Колірна шкала оцінок — статусні токени обох тем (styles.css:19–22/74–77)
    function gradeColor(value) {
        const v = Number(value);
        if (v >= 10) return 'var(--accent-green)';
        if (v >= 7) return 'var(--accent-blue)';
        if (v >= 4) return 'var(--accent-orange)';
        return 'var(--accent-red)';
    }

    function root() {
        return document.getElementById('diaryRoot');
    }

    // --- Стан фільтрів ДЗ ---
    let hwSubject = 'all';
    let hwDay = 'all';

    // --- Демо-режим ---
    function renderDemo() {
        const el = root();
        el.innerHTML = `
            <div class="diary-header">
                <h1 class="diary-title">Щоденник <span class="diary-badge">Демо</span></h1>
                <p class="admin-muted">Показано приклад даних. Реальні оцінки з’являться після підключення воркера.</p>
            </div>
            <details class="forum-setup diary-setup">
                <summary>Як підключити справжній щоденник</summary>
                <ol>
                    <li>Деплой <code>nz-worker.js</code> у Cloudflare Workers (секрети — через <code>wrangler secret</code>).</li>
                    <li>Вписати URL воркера в <code>nz-config.js</code> → <code>NZ_WORKER_URL</code>.</li>
                    <li>Оновити сторінку і увійти своїми даними nz.ua.</li>
                </ol>
            </details>
            <div id="diaryContent"></div>`;
        renderDashboard(demoData(), { demo: true });
    }

    // --- Вхід (живий режим) ---
    function storedCredentials() {
        return readJson(CREDENTIALS_KEY);
    }

    function renderLogin(fill) {
        const f = fill || storedCredentials() || { login: '', password: '', remember: true };
        const el = root();
        el.innerHTML = `
            <div class="diary-header">
                <h1 class="diary-title">Щоденник NZ.UA</h1>
                <p class="admin-muted">Логін і пароль від nz.ua. Вони залишаються у вашому браузері
                    і надсилаються лише на сервер-парсер.</p>
            </div>
            <form class="admin-block diary-login" id="diaryLoginForm" autocomplete="off">
                <label class="admin-label">Логін
                    <input class="admin-input" id="diaryLogin" type="text" autocomplete="username"
                        value="${esc(f.login)}" required>
                </label>
                <label class="admin-label">Пароль
                    <input class="admin-input" id="diaryPassword" type="password" autocomplete="current-password"
                        value="${esc(f.password)}" required>
                </label>
                <label class="diary-remember">
                    <input type="checkbox" id="diaryRemember" ${f.remember !== false ? 'checked' : ''}>
                    Запам'ятати на цьому пристрої
                </label>
                <div class="diary-status" id="diaryStatus" hidden></div>
                <button type="submit" class="btn-solid" id="diarySubmit">Увійти</button>
            </form>`;
        el.querySelector('#diaryLoginForm').addEventListener('submit', onLoginSubmit);
    }

    function showDiaryError(message) {
        // Помилка при заповненій формі — саме ця гілка D3-spec «форма залишається заповненою»
        const status = root().querySelector('#diaryStatus');
        const fill = {
            login: (root().querySelector('#diaryLogin') || {}).value || '',
            password: (root().querySelector('#diaryPassword') || {}).value || '',
            remember: root().querySelector('#diaryRemember') ? root().querySelector('#diaryRemember').checked : true
        };
        if (!status) { renderLogin(fill); }
        const st = root().querySelector('#diaryStatus');
        st.hidden = false;
        st.textContent = message; // textContent — екранування не потрібне, повідомлення вже з воркера
        st.className = 'diary-status err';
    }

    async function onLoginSubmit(e) {
        e.preventDefault();
        const el = root();
        const login = el.querySelector('#diaryLogin').value.trim();
        const password = el.querySelector('#diaryPassword').value;
        const remember = el.querySelector('#diaryRemember').checked;
        if (!login || !password) {
            showDiaryError('Вкажіть логін і пароль.');
            return;
        }
        if (remember) writeJson(CREDENTIALS_KEY, { login, password, remember: true });
        else removeKey(CREDENTIALS_KEY);

        const btn = el.querySelector('#diarySubmit');
        btn.disabled = true;
        btn.textContent = 'Вхід...';
        try {
            const data = await fetchFromWorker({ login, password });
            renderDashboard(data, {});
        } catch (err) {
            btn.disabled = false;
            btn.textContent = 'Увійти';
            showDiaryError(err && err.message ? err.message : 'Сервіс nz.ua недоступний. Спробуйте пізніше.');
        }
    }

    async function fetchFromWorker(creds) {
        let resp;
        try {
            resp = await fetch(workerUrl(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ login: creds.login, password: creds.password })
            });
        } catch (e) {
            throw new Error('Сервіс-парсер недоступний. Перевірте NZ_WORKER_URL та спробуйте пізніше.');
        }
        let body = null;
        try { body = await resp.json(); } catch (e) { body = null; }
        if (!resp.ok || !body || body.ok !== true) {
            const msg = body && body.message ? body.message : 'Сервіс nz.ua відповів неочікуваним чином.';
            throw new Error(msg);
        }
        return body;
    }

    // --- Кеш (R4): версіонований ключ, timestamp, refresh-on-show ---
    function cachedData() {
        const c = readJson(CACHE_KEY);
        return c && c.data ? c : null;
    }

    function cacheFresh(c) {
        return !!c && (Date.now() - c.ts) < CACHE_TTL;
    }

    // --- Дашборд: середній бал, предмети, ДЗ ---
    function renderDashboard(data, opts) {
        hwSubject = 'all';
        hwDay = 'all';
        const el = root();
        const allGrades = data.subjects.reduce((acc, s) => acc.concat(s.grades || []), []);
        const avg = allGrades.length
            ? allGrades.reduce((a, g) => a + Number(g.value || 0), 0) / allGrades.length
            : 0;

        const demoBadge = opts.demo ? '<span class="diary-badge">Демо</span>' : '';
        const cards = data.subjects.map((s, i) => subjectCardHtml(s, i)).join('');
        el.innerHTML = `
            <div class="diary-header">
                <h1 class="diary-title">Щоденник ${demoBadge}</h1>
                <p class="admin-muted">${esc(data.student && data.student.name ? data.student.name : '')}</p>
                <div class="diary-toolbar">
                    <button class="btn-ghost" id="diaryRefresh"><span class="diary-refresh-icon">⟳</span> Оновити</button>
                    <button class="btn-ghost" id="diaryLogout">Вийти з щоденника</button>
                </div>
            </div>
            <div class="diary-stats">
                <div class="stat-box diary-fade">
                    <div class="stat-value">${avg ? avg.toFixed(1) : '—'}</div>
                    <div class="stat-label">Середній бал</div>
                </div>
                <div class="stat-box diary-fade" style="animation-delay: 40ms">
                    <div class="stat-value">${allGrades.length}</div>
                    <div class="stat-label">Оцінок у періоді</div>
                </div>
            </div>
            <div class="diary-subjects" id="diarySubjects">${cards}</div>
            <div class="admin-block diary-hw" id="diaryHw">
                <h2>📚 Актуальне домашнє завдання</h2>
                <div class="diary-filters">
                    <div class="diary-filter-row" id="diarySubjectChips"></div>
                    <div class="diary-filter-row" id="diaryDayChips"></div>
                </div>
                <div id="diaryHwList"></div>
            </div>`;

        el.querySelector('#diaryRefresh').addEventListener('click', onRefresh);
        el.querySelector('#diaryLogout').addEventListener('click', logout);
        renderSubjectChips(data);
        renderDayChips();
        renderHwList(data);
        el.dataset.hwData = ''; // маркер, що дашборд відрендерений
        currentData = data;
    }

    let currentData = null;

    function subjectCardHtml(s, i) {
        const grades = (s.grades || []).slice(-5);
        const badges = grades.map(g => `
            <span class="diary-grade-badge" title="${esc(g.date)}${g.topic ? ' · ' + esc(g.topic) : ''}"
                style="background:${gradeColor(g.value)}">${esc(g.value)}</span>`).join('');
        const avg = s.average != null ? Number(s.average) : (grades.length
            ? grades.reduce((a, g) => a + Number(g.value || 0), 0) / grades.length : 0);
        return `
            <div class="admin-block diary-subject-card" style="border-left: 3px solid ${gradeColor(avg)}; animation-delay: ${i * 60}ms">
                <div class="diary-subject-head">
                    <h3>${esc(s.name)}</h3>
                    <span class="diary-subject-avg">${avg ? avg.toFixed(1) : '—'}</span>
                </div>
                <div class="diary-grades">${badges || '<span class="admin-muted">Оцінок ще немає</span>'}</div>
            </div>`;
    }

    function renderSubjectChips(data) {
        const wrap = root().querySelector('#diarySubjectChips');
        const subjects = Array.from(new Set((data.homework || []).map(h => h.subject)));
        const chips = ['<button class="chip-btn on" data-subject="all">Усі предмети</button>']
            .concat(subjects.map(s => `<button class="chip-btn" data-subject="${esc(s)}">${esc(s)}</button>`));
        wrap.innerHTML = chips.join('');
        wrap.querySelectorAll('.chip-btn').forEach(b => b.addEventListener('click', () => {
            hwSubject = b.dataset.subject;
            wrap.querySelectorAll('.chip-btn').forEach(x => x.classList.toggle('on', x === b));
            renderHwList(currentData);
        }));
    }

    function renderDayChips() {
        const wrap = root().querySelector('#diaryDayChips');
        wrap.innerHTML = `
            <button class="chip-btn" data-day="today">Сьогодні</button>
            <button class="chip-btn" data-day="tomorrow">Завтра</button>
            <button class="chip-btn on" data-day="all">Усі</button>`;
        wrap.querySelectorAll('.chip-btn').forEach(b => b.addEventListener('click', () => {
            hwDay = b.dataset.day;
            wrap.querySelectorAll('.chip-btn').forEach(x => x.classList.toggle('on', x === b));
            renderHwList(currentData);
        }));
    }

    function renderHwList(data) {
        const list = root().querySelector('#diaryHwList');
        if (!list || !data) return;
        const today = todayStr(0);
        const tomorrow = todayStr(1);
        let items = (data.homework || []).filter(h => {
            if (hwSubject !== 'all' && h.subject !== hwSubject) return false;
            if (hwDay === 'today' && h.date !== today) return false;
            if (hwDay === 'tomorrow' && h.date !== tomorrow) return false;
            return true;
        });
        if (!items.length) {
            list.innerHTML = '<p class="admin-muted">Нічого не знайдено за цим фільтром.</p>';
            return;
        }
        list.innerHTML = items.map((h, i) => `
            <div class="diary-hw-item diary-fade" style="animation-delay: ${i * 40}ms">
                <div class="diary-hw-meta"><strong>${esc(h.subject)}</strong> · ${esc(h.date)}</div>
                <div class="diary-hw-task">${esc(h.task)}</div>
            </div>`).join('');
    }

    async function onRefresh() {
        const el = root();
        const icon = el.querySelector('.diary-refresh-icon');
        if (icon) icon.classList.add('diary-spin');
        if (!nzReady()) {
            // Демо: просто перерендер демо-даних
            setTimeout(() => { renderDemo(); }, 300);
            return;
        }
        const creds = storedCredentials();
        if (!creds) { renderLogin(); return; }
        try {
            const data = await fetchFromWorker(creds);
            writeJson(CACHE_KEY, { ts: Date.now(), data });
            renderDashboard(data, {});
        } catch (err) {
            showDiaryError(err && err.message ? err.message : 'Сервіс nz.ua недоступний. Спробуйте пізніше.');
        }
    }

    function logout() {
        removeKey(CREDENTIALS_KEY);
        removeKey(CACHE_KEY);
        currentData = null;
        renderLogin();
    }

    // --- onShow(): єдиний хук, який викликає switchTab (app.js) ---
    function onShow() {
        if (!nzReady()) { renderDemo(); return; }
        const creds = storedCredentials();
        if (!creds) { renderLogin(); return; }
        const c = cachedData();
        if (c && cacheFresh(c)) {
            renderDashboard(c.data, {});
            return;
        }
        if (c) renderDashboard(c.data, { demo: false }); // застарілі дані — одразу видно
        else renderSkeleton();
        // Оновлюємо у фоні (не блокуючи вкладку)
        fetchFromWorker(creds).then(data => {
            writeJson(CACHE_KEY, { ts: Date.now(), data });
            renderDashboard(data, {});
        }).catch(err => {
            if (!c) renderLogin();
            showDiaryError(err && err.message ? err.message : 'Сервіс nz.ua недоступний. Спробуйте пізніше.');
        });
    }

    function renderSkeleton() {
        root().innerHTML = `
            <div class="diary-stats">
                <div class="stat-box diary-skeleton"><div class="stat-value">&nbsp;</div><div class="stat-label">&nbsp;</div></div>
                <div class="stat-box diary-skeleton"><div class="stat-value">&nbsp;</div><div class="stat-label">&nbsp;</div></div>
            </div>
            <div class="diary-subjects">
                <div class="admin-block diary-skeleton" style="min-height: 96px"></div>
                <div class="admin-block diary-skeleton" style="min-height: 96px"></div>
            </div>`;
    }

    window.BentoDiary = { onShow };
})();
