// Розклад 10-В — логика приложения (OD-2).
// База: перенос из исходного inline-скрипта 1:1 (OD-1) + Bento-слой OD-2:
// Dynamic Island, объявления, метки типов предметов, поиск и фильтр дней.
// Правило 60 FPS: новые анимации — только transform/opacity.

const times = [
    "08:15 – 09:00", "09:10 – 09:55", "10:15 – 11:00", "11:10 – 11:55",
    "12:05 – 12:50", "13:10 – 13:55", "14:05 – 14:50", "14:55 – 15:40"
];

let scheduleData = {};
let currentMode = 'online';
let forceMode = 'auto';
let startDate = '2026-09-01';

// --- ИНИЦИАЛИЗАЦИЯ И ЗАГРУЗКА ДАННЫХ ---
// OD-2: доступ к админке — роль в Supabase или резервный gh_admin_token
// (см. updateAdminTabVisibility); старый URL-гейт удалён полностью.
async function init() {
    // Загрузка данных с сервера
    try {
        const response = await fetch('./data.json');
        const data = await response.json();

        scheduleData = data.scheduleData;
        startDate = data.startDate;
        forceMode = data.forceMode || 'auto';
        subjectLinks = data.subjectLinks || {};
        document.getElementById('forceModeSelect').value = forceMode;

        initWeekMode();
        renderSchedule();
        initAnnouncement();
        initTabs();
        initDynamicIsland();
        initScheduleToolbar();

        // Форум/админка инициализируются своими модулями (forum.js/admin.js),
        // подключение к данным расписания — через window.BentoApp ниже.
        window.dispatchEvent(new CustomEvent('bento:ready'));
        updateAdminTabVisibility();
    } catch (e) {
        console.error("Ошибка загрузки:", e);
        alert("Не вдалося завантажити розклад. Перевірте, чи запущено сервер.");
    }
}

// --- ЛОГИКА НЕДЕЛЬ ---
// Дату берём по Киеву, чтобы неделя не «прыгала» из-за часового пояса устройства.
function getKyivToday() {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Kyiv',
        year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());
    const [year, month, day] = parts.split('-').map(Number);
    return new Date(year, month - 1, day);
}

function getWeekInfo(date = getKyivToday()) {
    const start = new Date(startDate + 'T00:00:00');
    start.setHours(0, 0, 0, 0);

    // Первый понедельник после startDate — первая полная учебная неделя
    const firstMonday = new Date(start);
    const startDow = firstMonday.getDay(); // 0 = воскресенье, 1 = понедельник
    const offset = (startDow === 1) ? 0 : (8 - startDow) % 7;
    firstMonday.setDate(firstMonday.getDate() + offset);
    firstMonday.setHours(0, 0, 0, 0);

    const today = new Date(date);
    today.setHours(0, 0, 0, 0);

    // Понедельник текущей календарной недели
    const monday = new Date(today);
    const todayDow = (monday.getDay() + 6) % 7; // 0 = понедельник
    monday.setDate(monday.getDate() - todayDow);
    monday.setHours(0, 0, 0, 0);

    // Считаем целые недели: округление защищает от перехода на летнее/зимнее время
    let weekNumber = Math.round((monday - firstMonday) / (7 * 24 * 60 * 60 * 1000)) + 1;
    if (weekNumber < 1) weekNumber = 1; // стартовый неполный тиждень

    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);

    // Нечётная неделя — Онлайн, чётная — Очно
    const isOnlineWeek = (weekNumber % 2 === 1);

    return { weekNumber, monday, sunday, isOnlineWeek };
}

function formatShortDate(date) {
    return date.toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit' });
}

function renderWeekInfo(info) {
    document.getElementById('weekNumber').innerText = `Тиждень ${info.weekNumber}`;
    document.getElementById('weekRange').innerText = `${formatShortDate(info.monday)} – ${formatShortDate(info.sunday)}`;
}

// Ключ недели — её понедельник. Пока он не изменился, ручной выбор сохраняется.
let currentWeekKey = null;

const MODE_STORAGE_KEY = 'scheduleMode';
const MODE_WEEK_STORAGE_KEY = 'scheduleModeWeek';

function getSavedMode(weekKey) {
    try {
        if (localStorage.getItem(MODE_WEEK_STORAGE_KEY) !== weekKey) {
            localStorage.removeItem(MODE_STORAGE_KEY);
            localStorage.removeItem(MODE_WEEK_STORAGE_KEY);
            return null;
        }
        const saved = localStorage.getItem(MODE_STORAGE_KEY);
        return ['online', 'offline', 'defense'].includes(saved) ? saved : null;
    } catch (e) {
        return null;
    }
}

function saveMode(mode) {
    try {
        localStorage.setItem(MODE_STORAGE_KEY, mode);
        localStorage.setItem(MODE_WEEK_STORAGE_KEY, currentWeekKey);
    } catch (e) {
        // localStorage может быть недоступен — просто игнорируем
    }
}

// Режим самой текущей недели — то, что всегда показываем в шапке.
// Он НЕ зависит от того, какое расписание сейчас открыто вручную.
let weekMode = 'online';

function initWeekMode() {
    const weekInfo = getWeekInfo();
    currentWeekKey = weekInfo.monday.toDateString();
    renderWeekInfo(weekInfo);

    // Режим недели: принудительный из админки или расчёт по чётности.
    weekMode = (forceMode !== 'auto')
        ? forceMode
        : (weekInfo.isOnlineWeek ? 'online' : 'offline');
    applyWeekStatus(weekMode);

    // Что открыто сейчас: ручной выбор (запоминается на текущую неделю)
    // или расписание самой недели по умолчанию.
    const savedMode = (forceMode === 'auto') ? getSavedMode(currentWeekKey) : null;
    applyMode(savedMode || weekMode);
}

// --- РУЧНОЕ ПЕРЕКЛЮЧЕНИЕ РАСПИСАНИЙ ---
function setMode(mode) {
    saveMode(mode);
    applyMode(mode);
    renderSchedule();
    updateIsland(true);
}

// Режим сам переключится только с наступлением нового понедельника.
function checkWeekRollover() {
    const weekInfo = getWeekInfo();
    const key = weekInfo.monday.toDateString();
    if (key === currentWeekKey) return;

    initWeekMode();
    renderSchedule();
    updateIsland(true);
}
setInterval(checkWeekRollover, 60 * 1000);
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkWeekRollover();
});

// --- РАСЧЁТ «ЗАХИСТ УКРАЇНИ» ---
// Пока НЕ подключён к логике недель: правило ещё не утверждено.
// Когда решим, можно будет вызвать getDefenseWeekInfo() в initWeekMode().
const DEFENSE_WEEK_INTERVAL = 4; // TODO: согласовать правило

function getDefenseWeekInfo(date = new Date()) {
    const weekInfo = getWeekInfo(date);
    // Временное правило-заглушка: каждый DEFENSE_WEEK_INTERVAL-й тиждень.
    // Заменить на согласованное правило.
    const isDefenseWeek = weekInfo.weekNumber > 0 && weekInfo.weekNumber % DEFENSE_WEEK_INTERVAL === 0;
    return { ...weekInfo, isDefenseWeek };
}

// Статус в шапке — это режим ТЕКУЩЕЙ НЕДЕЛИ (не выбранного расписания).
function applyWeekStatus(mode) {
    const statusDot = document.getElementById('statusDot');
    const statusText = document.getElementById('statusText');

    if (mode === 'online') {
        statusText.innerText = 'ОНЛАЙН';
        statusDot.style.background = 'var(--accent-green)';
    } else if (mode === 'offline') {
        statusText.innerText = 'ОЧНО';
        statusDot.style.background = 'var(--accent-blue)';
    } else {
        statusText.innerText = 'ЗАХИСТ УКРАЇНИ';
        statusDot.style.background = 'var(--accent-red)';
    }
}

// Подсветка кнопки — какое расписание открыто сейчас.
// Хук сознательно переведён с '.btn' на '.mode-btn': applyMode снимает .active
// со всех кнопок этого класса подряд. Кнопки вкладок — класс .seg-btn,
// админские — свои классы: applyMode их не задевает.
function applyMode(mode) {
    currentMode = mode;
    document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));

    if (mode === 'online') {
        document.getElementById('btn-online').classList.add('active');
    } else if (mode === 'offline') {
        document.getElementById('btn-offline').classList.add('active');
    } else {
        document.getElementById('btn-defense').classList.add('active');
    }
    updatePillIndicator();
}

// Индикатор pill-переключателя скользит к активной кнопке через transform.
// Ширина задаётся мгновенно (без transition), анимируется только transform.
function updatePillIndicator() {
    const indicator = document.getElementById('modeIndicator');
    const active = document.querySelector('.mode-btn.active');
    if (!indicator || !active || active.offsetWidth === 0) return;
    indicator.style.width = active.offsetWidth + 'px';
    indicator.style.transform = `translate3d(${active.offsetLeft - indicator.offsetLeft}px, 0, 0)`;
}
window.addEventListener('resize', updatePillIndicator);

// --- ЧАСЫ ---
function updateClock() {
    const options = { timeZone: 'Europe/Kyiv', day: '2-digit', month: 'short', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' };
    const formatter = new Intl.DateTimeFormat('uk-UA', options);
    let formatted = formatter.format(new Date());
    formatted = formatted.replace(',', ' •');
    document.getElementById('kyivClock').innerText = formatted;
}
setInterval(updateClock, 1000);

// --- АДМИНКА (легаси-модалка) ---
const MODE_LABELS = { online: 'Онлайн', defense: 'Захист України', offline: 'Очно' };

function openAdmin() {
    renderAdminEditor();
    document.getElementById('forceModeSelect').value = forceMode;
    document.getElementById('adminStatus').innerText = '';
    document.getElementById('adminModal').classList.add('active');
}

function closeAdmin() {
    document.getElementById('adminModal').classList.remove('active');
}

function escapeHtml(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function renderAdminEditor() {
    const editor = document.getElementById('adminEditor');
    editor.innerHTML = '';
    const allSubjects = new Set();
    Object.values(scheduleData).forEach(d => Object.values(d).forEach(arr => (arr || []).forEach(l => {
        if (l && l.subject) {
            const s = l.subject.trim();
            if (/інформатика/i.test(s)) {
                allSubjects.add("Інформатика (1 група)");
                allSubjects.add("Інформатика (2 група)");
            } else {
                allSubjects.add(s);
            }
        }
    })));

    const linksDayEl = document.createElement('div');
    linksDayEl.className = 'admin-day';
    linksDayEl.innerHTML = `<h3>🎥 Посилання Google Meet по предметах</h3>` +
        Array.from(allSubjects).sort().map(subj => `
                <div class="admin-row admin-row-link" style="grid-template-columns: 1.5fr 2.5fr; margin-bottom: 8px;">
                    <div style="font-size:14px; font-weight:600;">${escapeHtml(subj)}</div>
                    <input type="text" class="inp-meet-link" data-subj="${escapeHtml(subj)}" placeholder="https://google.com..." value="${escapeHtml(subjectLinks[subj] || '')}">
                </div>
            `).join('');
    editor.appendChild(linksDayEl);

    for (const [day, modes] of Object.entries(scheduleData)) {
        const dayEl = document.createElement('div');
        dayEl.className = 'admin-day';

        const dayTitle = document.createElement('h3');
        dayTitle.innerText = day;
        dayEl.appendChild(dayTitle);

        for (const mode of ['online', 'defense', 'offline']) {
            const lessons = modes[mode] || [];
            if (!lessons.some(Boolean)) continue;

            const modeEl = document.createElement('div');
            modeEl.className = 'admin-mode';

            const modeTitle = document.createElement('h4');
            modeTitle.innerText = MODE_LABELS[mode] || mode;
            modeEl.appendChild(modeTitle);

            lessons.forEach((lesson, index) => {
                if (!lesson) return;

                const row = document.createElement('div');
                row.className = 'admin-row';
                row.dataset.day = day;
                row.dataset.mode = mode;
                row.dataset.index = String(index);
                row.innerHTML = `
                        <span class="lesson-num">Урок ${index + 1}</span>
                        <input data-field="subject" value="${escapeHtml(lesson.subject)}" placeholder="Предмет">
                        <input data-field="teacherShort" value="${escapeHtml(lesson.teacherShort)}" placeholder="Викладач (коротко)">
                        <input data-field="teacherFull" value="${escapeHtml(lesson.teacherFull)}" placeholder="Викладач (повністю)">
                        <input data-field="room" value="${escapeHtml(lesson.room)}" placeholder="Кабінет">
                        <input data-field="time" value="${escapeHtml(lesson.time || times[index] || '')}" placeholder="Час">
                    `;
                modeEl.appendChild(row);
            });

            dayEl.appendChild(modeEl);
        }

        editor.appendChild(dayEl);
    }
}

function collectAdminData() {
    const result = JSON.parse(JSON.stringify(scheduleData));
    const rows = document.querySelectorAll('#adminEditor .admin-row');

    rows.forEach((row) => {
        const { day, mode, index } = row.dataset;
        const lessons = result[day] && result[day][mode];
        const lesson = lessons && lessons[Number(index)];
        if (!lesson) return;

        row.querySelectorAll('input[data-field]').forEach((input) => {
            lesson[input.dataset.field] = input.value.trim();
        });
    });

    return result;
}

// --- СОХРАНЕНИЕ В GITHUB (Contents API) ---
// OD-2: репозиторий — dev10v/project3; ветка подхватывается из default_branch.
// Ядро выделено в pushToGitHub(payloadObj, ui), чтобы его переиспользовал
// визуальный конструктор из admin.js (window.BentoApp.saveToGitHub).

async function pushToGitHub(payloadObj, ui) {
    const btn = ui && ui.btn;
    const status = ui && ui.status;

    let ghToken = localStorage.getItem('gh_admin_token');
    if (!ghToken) {
        ghToken = prompt('Введіть ваш GitHub Token (github_pat_...):');
        if (!ghToken) return false;
        localStorage.setItem('gh_admin_token', ghToken.trim());
    }

    if (btn) btn.disabled = true;
    if (status) status.innerText = 'Збереження в GitHub...';

    try {
        const host = 'api.' + 'github.' + 'com';
        const repoUrl = 'https' + '://' + host + '/repos/dev10v/project3';
        const repoRes = await fetch(repoUrl, {
            headers: { 'Authorization': 'token ' + ghToken }
        });
        if (!repoRes.ok) throw new Error('Репозиторій: HTTP ' + repoRes.status);
        const repoInfo = await repoRes.json();
        const activeBranch = repoInfo.default_branch;

        const baseUrl = repoUrl + '/contents/data.json';
        const r = await fetch(baseUrl + '?ref=' + activeBranch, {
            headers: { 'Authorization': 'token ' + ghToken }
        });
        if (!r.ok) throw new Error('Файл у гілці ' + activeBranch + ': HTTP ' + r.status);
        const fileInfo = await r.json();

        const bytes = new TextEncoder().encode(JSON.stringify(payloadObj, null, 2));
        let binStr = '';
        bytes.forEach((b) => { binStr += String.fromCharCode(b); });

        const putRes = await fetch(baseUrl, {
            method: 'PUT',
            headers: {
                'Authorization': 'token ' + ghToken,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                message: 'Update schedule',
                content: btoa(binStr),
                sha: fileInfo.sha,
                branch: activeBranch
            })
        });

        if (!putRes.ok) throw new Error('PUT HTTP ' + putRes.status);

        if (status) status.innerText = 'Збережено! Оновлення через 15 сек...';
        return true;
    } catch (e) {
        console.error(e);
        localStorage.removeItem('gh_admin_token');
        if (status) status.innerText = 'Помилка (' + e.message + '). Натисніть ще раз і введіть токен.';
        if (btn) btn.disabled = false;
        return false;
    }
}

async function saveSchedule() {
    const saveBtn = document.getElementById('saveBtn');
    const status = document.getElementById('adminStatus');

    forceMode = document.getElementById('forceModeSelect').value;
    const newSchedule = collectAdminData();
    const newLinks = {};
    document.querySelectorAll('.inp-meet-link').forEach(inp => {
        if (inp.value.trim()) newLinks[inp.dataset.subj] = inp.value.trim();
    });
    subjectLinks = newLinks;
    const payloadObj = { startDate, forceMode, subjectLinks: newLinks, scheduleData: newSchedule };

    const ok = await pushToGitHub(payloadObj, { btn: saveBtn, status });
    if (!ok) return;

    scheduleData = newSchedule;
    renderSchedule();
    updateIsland(true);
    setTimeout(() => { closeAdmin(); saveBtn.disabled = false; }, 1500);
}

// --- ВКЛАДКИ (Apple Segmented Control) ---
// Таб-кнопки — .seg-btn: applyMode() снимает .active со всех .mode-btn,
// поэтому классы не пересекаются. Секции скрываются атрибутом hidden.

function initTabs() {
    document.querySelectorAll('.seg-btn').forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    updateSegIndicator();
    window.addEventListener('resize', updateSegIndicator);
}

function switchTab(name) {
    document.querySelectorAll('.seg-btn').forEach(b => {
        const active = b.dataset.tab === name;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    updateSegIndicator();

    document.querySelectorAll('.container > section[id^="tab-"]').forEach(sec => {
        sec.hidden = sec.id !== 'tab-' + name;
        // Повторная анимация появления вкладки
        if (!sec.hidden) {
            sec.classList.remove('tab-enter');
            void sec.offsetWidth; // reflow вне animation/transition — допустимо
            sec.classList.add('tab-enter');
        }
    });

    // Риск из findings: updatePillIndicator меряет offsetLeft скрытых
    // элементов — при возврате на «Розклад» пересчитываем индикатор.
    if (name === 'schedule') {
        updatePillIndicator();
        updateIsland(true);
    }
    if (name === 'admin') runModuleHook(window.BentoAdmin && window.BentoAdmin.onShow, 'adminPanel', 'Адмінка');
    if (name === 'forum') runModuleHook(window.BentoForum && window.BentoForum.onShow, 'forumRoot', 'Форум класу');
    if (name === 'profile') runModuleHook(window.BentoForum && window.BentoForum.onProfileShow, 'profileRoot', 'Профіль');
    if (name === 'diary') runModuleHook(window.BentoDiary && window.BentoDiary.onShow, 'diaryRoot', 'Щоденник');
}

// Регрессия PR #3: хук вида `if (window.BentoDiary) ... onShow()` молча
// пропускался, когда модуль не загрузился (404, гонка кэша Pages, падение
// IIFE) — вкладка оставалась пустой («чёрный экран» на тёмной теме).
// Единая обёртка даёт любой незагрузившейся/упавшей вкладке видимый
// fallback с действием-выходом вместо пустой секции.
function runModuleHook(hook, rootId, title) {
    if (typeof hook === 'function') {
        try {
            hook();
        } catch (err) {
            console.error('Tab module hook failed for #' + rootId + ':', err);
            renderTabFallback(rootId, title);
        }
    } else {
        renderTabFallback(rootId, title);
    }
}

function renderTabFallback(rootId, title) {
    const rootEl = document.getElementById(rootId);
    if (!rootEl) return;
    rootEl.innerHTML = `
        <div class="admin-block diary-fallback">
            <h2>${title} тимчасово недоступний</h2>
            <p class="admin-muted">Не вдалося завантажити модуль вкладки.
                Спробуйте оновити сторінку — якщо проблема залишається,
                повідомте класного керівника.</p>
            <button class="btn-solid" onclick="location.reload()">Оновити сторінку</button>
        </div>`;
}

function updateSegIndicator() {
    const indicator = document.getElementById('segIndicator');
    const active = document.querySelector('.seg-btn.active');
    if (!indicator || !active || active.offsetWidth === 0) return;
    indicator.style.width = active.offsetWidth + 'px';
    indicator.style.transform = `translate3d(${active.offsetLeft - indicator.offsetLeft}px, 0, 0)`;
}

// Видимость вкладки «Адмінка»: роль admin в Supabase (проверяет forum.js)
// или резервный режим — gh_admin_token в localStorage.
function updateAdminTabVisibility() {
    const isAdminSupabase = window.BentoForum && window.BentoForum.isAdmin();
    const hasFallbackToken = !!localStorage.getItem('gh_admin_token');
    document.getElementById('seg-admin').hidden = !(isAdminSupabase || hasFallbackToken);
    updateSegIndicator();
}
window.addEventListener('bento:auth', updateAdminTabVisibility);

// --- DYNAMIC ISLAND / LIVE LESSON ---
// Состояние вычисляется из getKyivToday() + times + активного режима.
// data.json не меняется. Тик — 1 раз в секунду, текст через textContent,
// прогресс — transform: scaleX.

const UKRAINE_DAYS = ['Неділя', 'Понеділок', 'Вівторок', 'Середа', 'Четвер', 'П\'ятниця', 'Субота'];
const DAY_KEYS = ['Понеділок', 'Вівторок', 'Середа', 'Четвер', 'П\'ятниця'];

function parseTimeRange(str) {
    // Формат "HH:MM – HH:MM" (en-dash) или "HH:MM - HH:MM"
    const m = /^(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})$/.exec((str || '').trim());
    if (!m) return null;
    return {
        start: Number(m[1]) * 60 + Number(m[2]),
        end: Number(m[3]) * 60 + Number(m[4])
    };
}

function getKyivMinutes() {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    }).formatToParts(new Date());
    const get = (t) => Number(parts.find(p => p.type === t).value);
    const h = get('hour'), m = get('minute'), s = get('second');
    return { h, m, s, minutes: h * 60 + m, seconds: h * 3600 + m * 60 + s };
}

// Правило «первые три слота — онлайн» переиспользуется из openModal (findings §2.3).
function isLessonOnline(lesson, index) {
    if (currentMode === 'online') return true;
    const isFirstThreeSlots = /^(08:15|09:10|10:15)/.test((lesson.time || '').trim());
    return isFirstThreeSlots || /онлайн/i.test(lesson?.room || '');
}

function getTodayLessons() {
    const dayKey = DAY_KEYS[(getKyivToday().getDay() + 6) % 7];
    if (!scheduleData[dayKey]) return { dayKey, lessons: [] };
    const modes = scheduleData[dayKey];
    const lessons = Array.isArray(modes) ? modes : (modes[currentMode] || []);
    return { dayKey, lessons };
}

function formatCountdown(totalSeconds) {
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

// Чистая функция: состояние Dynamic Island для текущего момента.
function computeIslandState() {
    const now = getKyivMinutes();
    const { lessons } = getTodayLessons();

    if (getKyivToday().getDay() === 0 || getKyivToday().getDay() === 6) {
        return { kind: 'weekend' };
    }

    let next = null;
    for (let i = 0; i < lessons.length; i++) {
        const lesson = lessons[i];
        if (!lesson) continue;
        const range = parseTimeRange(lesson.time || times[i]);
        if (!range) continue;
        if (now.minutes >= range.start && now.minutes < range.end) {
            return {
                kind: 'lesson', index: i, lesson, range,
                progress: (now.minutes + now.s / 60 - range.start) / (range.end - range.start),
                untilBell: range.end * 60 - now.seconds
            };
        }
        if (now.minutes < range.start && !next) {
            next = { index: i, lesson, range };
        }
    }

    if (next) {
        return {
            kind: 'break', index: next.index, lesson: next.lesson,
            untilStart: next.range.start * 60 - now.seconds
        };
    }
    return { kind: 'done' };
}

let islandExpanded = false;

function initDynamicIsland() {
    const island = document.getElementById('dynamicIsland');
    const toggle = () => {
        islandExpanded = !islandExpanded;
        island.classList.toggle('expanded', islandExpanded);
        island.setAttribute('aria-expanded', islandExpanded ? 'true' : 'false');
        updateIsland(true);
    };
    island.addEventListener('click', (e) => {
        if (e.target.closest('#islandMeetBtn')) return; // клик по Meet не раскрывает
        toggle();
    });
    island.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
    });
    updateIsland(true);
}

function updateIsland(force) {
    const el = document.getElementById('islandStatus');
    const timer = document.getElementById('islandTimer');
    const progress = document.getElementById('islandProgress');
    const meet = document.getElementById('islandMeetBtn');
    const details = document.getElementById('islandDetails');
    if (!el || !timer || !progress) return;

    const state = computeIslandState();
    let meetUrl = '';

    if (state.kind === 'lesson') {
        const lesson = state.lesson;
        el.textContent = `Урок ${state.index + 1} · ${lesson.subject}`;
        timer.textContent = `до дзвінка ${formatCountdown(state.untilBell)}`;
        // Прогресс — только transform: scaleX (правило 60 FPS)
        progress.style.transform = `scaleX(${Math.min(1, Math.max(0, state.progress))})`;
        progress.style.opacity = '1';
        meetUrl = lesson.subject ? (subjectLinks[lesson.subject.trim()] || '') : '';
        if (meetUrl && isLessonOnline(lesson, state.index)) {
            meet.href = meetUrl.includes('?') ? meetUrl : meetUrl + '?authuser=1';
            meet.hidden = false;
        } else {
            meet.hidden = true;
        }
        details.innerHTML = `
            <div class="island-detail-row"><span>⏰</span><span>${escapeHtml(lesson.time || times[state.index] || '')}</span></div>
            <div class="island-detail-row"><span>👤</span><span>${escapeHtml(lesson.teacherFull || lesson.teacherShort || '')}</span></div>
            <div class="island-detail-row"><span>📍</span><span>${escapeHtml(lesson.room || '')}</span></div>
        `;
        details.hidden = !islandExpanded;
    } else {
        progress.style.opacity = '0';
        meet.hidden = true;
        if (state.kind === 'break') {
            el.textContent = `Перерва · далі ${state.lesson.subject}`;
            timer.textContent = `через ${formatCountdown(state.untilStart)}`;
        } else if (state.kind === 'weekend') {
            el.textContent = 'Вихідний 🎉';
            timer.textContent = 'Уроків немає';
        } else {
            el.textContent = 'Уроки закінчилися';
            timer.textContent = 'До зустрічі завтра!';
        }
        details.hidden = true;
    }
}

// Тик Dynamic Island синхронизирован с часами: 1 раз в секунду.
setInterval(() => updateIsland(false), 1000);

// --- ВАЖЛИВЕ ОГОЛОШЕННЯ ---
// Источник — announcements из Supabase (forum.js ставит активное объявление),
// фоллбек — localStorage['bento_announcement'] (JSON {body, level}).

const ANN_STORAGE_KEY = 'bento_announcement';
const ANN_LEVELS = { info: 'info', warning: 'warning', alert: 'alert' };

function getFallbackAnnouncement() {
    try {
        const raw = localStorage.getItem(ANN_STORAGE_KEY);
        if (!raw) return null;
        const ann = JSON.parse(raw);
        return ann && ann.body ? { body: ann.body, level: ANN_LEVELS[ann.level] || 'info' } : null;
    } catch (e) {
        return null;
    }
}

function initAnnouncement() {
    const bar = document.getElementById('announcementBar');
    document.getElementById('announcementClose').addEventListener('click', () => {
        bar.hidden = true;
    });
}

// Рендерит объявление; ann === null — скрыть плашку.
// Вызывается из forum.js (Supabase) и admin.js (fallback).
function renderAnnouncement(ann) {
    const bar = document.getElementById('announcementBar');
    const text = document.getElementById('announcementText');
    if (!ann || !ann.body) {
        bar.hidden = true;
        text.textContent = '';
        return;
    }
    bar.className = 'announcement announcement-' + (ANN_LEVELS[ann.level] || 'info');
    text.textContent = ann.body; // textContent — безопасный рендер
    bar.hidden = false;
}

function initAnnouncementFallback() {
    renderAnnouncement(getFallbackAnnouncement());
}

// --- УМНАЯ СЕТКА: метки типов, поиск, фильтр дней ---

// Статическая карта типов предметов по ключевым словам.
// data.json типами не расширяется — классификация живёт здесь.
const SUBJECT_TYPES = [
    { type: 'stem', label: 'Точні науки', color: 'var(--bento-stem)', rx: /математик|алгебр|геометр|фізик|хімі|біолог|інформатик|географ|природ|труд|технолог/i },
    { type: 'humanities', label: 'Мови та гуманітарні', color: 'var(--bento-hum)', rx: /україн|англій|німец|франц|польс|літератур|історі|громадянсь|прав|зарубіж|мов/i },
    { type: 'sport', label: 'Спорт', color: 'var(--bento-sport)', rx: /фізич|физич|спорт|здоров/i },
    { type: 'art', label: 'Мистецтво', color: 'var(--bento-art)', rx: /мистецтв|музик|образот|малюван|мистец/i }
];

// Чистая функция классификации: неизвестный предмет — нейтральный.
function getSubjectType(subject) {
    const s = String(subject || '');
    for (const t of SUBJECT_TYPES) {
        if (t.rx.test(s)) return t;
    }
    return { type: 'neutral', label: 'Інше', color: 'var(--text-muted)' };
}

// Состояние фильтров умной сетки
let searchQuery = '';
let activeDay = null; // null = все дни

// Чистый фильтр поверх scheduleData: поиск по предмету и учителю (без
// учёта регистра) + фильтр дня. Возвращает объект той же формы.
function filterSchedule(data, mode, query, dayFilter) {
    const q = query.trim().toLowerCase();
    const result = {};
    for (const [day, modes] of Object.entries(data)) {
        if (dayFilter && day !== dayFilter) continue;
        const lessons = Array.isArray(modes) ? modes : (modes[mode] || []);
        if (!q) {
            result[day] = modes;
            continue;
        }
        const filtered = lessons.map(l => {
            if (!l) return l;
            const haystack = `${l.subject || ''} ${l.teacherShort || ''} ${l.teacherFull || ''}`.toLowerCase();
            return haystack.includes(q) ? l : null;
        });
        // День остаётся, если есть хотя бы один «живой» (не null) слот
        if (filtered.some(Boolean)) result[day] = filtered;
    }
    return result;
}

function initScheduleToolbar() {
    document.getElementById('scheduleSearch').addEventListener('input', (e) => {
        searchQuery = e.target.value;
        renderSchedule();
    });

    const chips = document.getElementById('dayChips');
    chips.innerHTML = '';
    const allChip = document.createElement('button');
    allChip.className = 'day-chip active';
    allChip.textContent = 'Всі';
    allChip.addEventListener('click', () => { activeDay = null; syncDayChips(); renderSchedule(); });
    chips.appendChild(allChip);
    for (const day of Object.keys(scheduleData)) {
        const chip = document.createElement('button');
        chip.className = 'day-chip';
        chip.textContent = day.slice(0, 3); // Пон, Вів, Сер…
        chip.dataset.day = day;
        chip.title = day;
        chip.addEventListener('click', () => {
            activeDay = (activeDay === day) ? null : day;
            syncDayChips();
            renderSchedule();
        });
        chips.appendChild(chip);
    }
    syncDayChips();
}

function syncDayChips() {
    document.querySelectorAll('.day-chip').forEach(chip => {
        chip.classList.toggle('active', chip.textContent === 'Всі' ? activeDay === null : chip.dataset.day === activeDay);
    });
}

// --- РЕНДЕР ---
function renderSchedule() {
    const grid = document.getElementById('scheduleGrid');
    const emptyStub = document.getElementById('scheduleEmpty');
    grid.innerHTML = '';

    const visible = filterSchedule(scheduleData, currentMode, searchQuery, activeDay);
    let renderedAny = false;

    for (const [day, modes] of Object.entries(visible)) {
        const dayCol = document.createElement('div');
        dayCol.className = 'day-column';

        const dayTitle = document.createElement('div');
        dayTitle.className = 'day-title';
        dayTitle.innerText = day;
        dayCol.appendChild(dayTitle);

        const lessons = Array.isArray(modes) ? modes : (modes[currentMode] || []);
        let delay = 0;

        lessons.forEach((lesson, index) => {
            if (lesson === null) {
                if (currentMode === 'offline' && index === 3) {
                    const trans = document.createElement('div');
                    trans.className = 'transition-block';
                    trans.style.animationDelay = `${delay * 0.05}s`;
                    trans.innerHTML = `🚶 ПЕРЕХІД В ШКОЛУ <span>11:10 – 11:55</span>`;
                    dayCol.appendChild(trans);
                } else {
                    const empty = document.createElement('div');
                    empty.className = 'lesson-card empty';
                    empty.style.animationDelay = `${delay * 0.05}s`;
                    empty.innerHTML = `
                            <div class="lesson-time"><span>Урок ${index + 1}</span><span>${times[index] || ''}</span></div>
                            <div class="lesson-subject">Уроку немає</div>
                        `;
                    dayCol.appendChild(empty);
                }
                delay++;
                return;
            }

            let formatStr = 'Онлайн';
            let cardClass = '';
            if (currentMode === 'offline') {
                formatStr = (index < 3) ? 'Онлайн' : 'Очно';
                cardClass = (index < 3) ? '' : 'offline';
            } else if (currentMode === 'defense') {
                formatStr = 'Очно';
                if (lesson.subject === 'Захист України') cardClass = 'defense';
            }

            const lessonTime = lesson.time || times[index] || '';
            const subjType = getSubjectType(lesson.subject);
            const card = document.createElement('div');
            card.className = `lesson-card ${cardClass}`.trim();
            card.style.animationDelay = `${delay * 0.05}s`;
            card.innerHTML = `
                    <div class="lesson-time"><span>Урок ${index + 1}</span><span>${escapeHtml(lessonTime)}</span></div>
                    <div class="lesson-subject"><span class="subject-dot" style="background:${subjType.color}" title="${escapeHtml(subjType.label)}"></span>${escapeHtml(lesson.subject)}${lesson.replacement ? '<span class="replacement-badge">Заміна</span>' : ''}</div>
                    <div class="lesson-info"><span>👤 ${escapeHtml(lesson.teacherShort)}</span><span>📍 ${escapeHtml(lesson.room)}</span></div>
                `;
            card.onclick = () => openModal(lesson, lessonTime, formatStr);
            dayCol.appendChild(card);
            delay++;
        });

        grid.appendChild(dayCol);
        renderedAny = renderedAny || lessons.some(Boolean);
    }

    emptyStub.hidden = renderedAny;
}

function openModal(lesson, time, format) {
    document.getElementById('mSubject').innerText = lesson.subject;
    document.getElementById('mTime').innerText = time;
    document.getElementById('mTeacher').innerText = lesson.teacherFull;
    document.getElementById('mRoom').innerText = lesson.room;
    document.getElementById('mFormat').innerText = format;

    // Поділ на групи (наприклад, інформатика: 1 група — 307, 2 група — 314)
    const groupsEl = document.getElementById('mGroups');
    groupsEl.innerHTML = '';
    if (Array.isArray(lesson.groups) && lesson.groups.length > 0) {
        const title = document.createElement('div');
        title.className = 'modal-label';
        title.innerText = 'Поділ на групи';
        groupsEl.appendChild(title);

        lesson.groups.forEach((group) => {
            const row = document.createElement('div');
            row.className = 'modal-group-row';

            const name = document.createElement('span');
            name.className = 'group-name';
            name.innerText = group.name;

            const room = document.createElement('span');
            room.className = 'group-room';
            room.innerText = `📍 ${group.room}`;

            const teacher = document.createElement('span');
            teacher.className = 'group-teacher';
            teacher.innerText = `👤 ${group.teacherFull}`;

            row.append(name, room, teacher);
            groupsEl.appendChild(row);
        });

        groupsEl.style.display = 'block';
    } else {
        groupsEl.style.display = 'none';
    }
    const meetBtn = document.getElementById('modalMeetBtn');
    const meetUrl = lesson && lesson.subject ? subjectLinks[lesson.subject.trim()] : '';
    const isFirstThreeSlots = lesson && /^(08:15|09:10|10:15)/.test((lesson.time || '').trim());
    const isOnlineLesson = currentMode === 'online' || isFirstThreeSlots || /онлайн/i.test(lesson?.room || '');

    if (meetUrl && isOnlineLesson) {
        meetBtn.href = meetUrl.includes('?') ? meetUrl : meetUrl + '?authuser=1';
        meetBtn.style.display = 'block';
    } else {
        meetBtn.style.display = 'none';
    }

    document.getElementById('modalOverlay').classList.add('active');
}

function closeModal() { document.getElementById('modalOverlay').classList.remove('active'); }
document.getElementById('modalOverlay').addEventListener('click', (e) => { if (e.target.id === 'modalOverlay') closeModal(); });
document.getElementById('adminModal').addEventListener('click', (e) => { if (e.target.id === 'adminModal') closeAdmin(); });
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeModal(); closeAdmin(); }
});

// --- ТЕМА ---
// Ключ 'theme' в localStorage и переключатель в шапке. Сама тема применяется
// до первой отрисовки — бутстрап-скрипт в <head> выставляет data-theme
// до загрузки app.js, поэтому вспышки не той темы нет.
const THEME_STORAGE_KEY = 'theme';

function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const toggle = document.getElementById('themeToggle');
    if (toggle) toggle.textContent = theme === 'dark' ? '☀' : '☾';
}

function toggleTheme() {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch (e) {
        // localStorage может быть недоступен — тема просто не сохранится
    }
    applyTheme(next);
}

document.getElementById('themeToggle').addEventListener('click', toggleTheme);
applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');

// --- МОСТ ДЛЯ forum.js / admin.js ---
// Модули форума и админки не трогают внутреннее состояние app.js напрямую —
// только через этот API (readable getters + явно очерченные операции).
window.BentoApp = {
    getSchedule: () => scheduleData,
    getForceMode: () => forceMode,
    getLinks: () => subjectLinks,
    getStartDate: () => startDate,
    setForceMode(v) {
        forceMode = v;
        document.getElementById('forceModeSelect').value = v;
        initWeekMode();
        renderSchedule();
        updateIsland(true);
    },
    // Применяет новый массив уроков одного дня/режима (конструктор admin.js)
    updateLesson(dayKey, mode, index, lessonObj) {
        if (!scheduleData[dayKey]) return false;
        const bucket = scheduleData[dayKey];
        if (Array.isArray(bucket)) bucket[index] = lessonObj;
        else if (bucket[mode]) bucket[mode][index] = lessonObj;
        else return false;
        renderSchedule();
        updateIsland(true);
        return true;
    },
    // Полное сохранение payload через GitHub Contents API
    saveToGitHub(payloadObj, ui) { return pushToGitHub(payloadObj, ui); },
    // После успешного сохранения конструктором
    applySavedSchedule(newData, newLinks) {
        scheduleData = newData;
        subjectLinks = newLinks;
        renderSchedule();
        updateIsland(true);
    },
    renderAnnouncement,
    // Резервное объявление без Supabase
    setFallbackAnnouncement(ann) {
        try {
            if (ann && ann.body) localStorage.setItem(ANN_STORAGE_KEY, JSON.stringify(ann));
            else localStorage.removeItem(ANN_STORAGE_KEY);
        } catch (e) { /* ignore */ }
        renderAnnouncement(ann || getFallbackAnnouncement());
    },
    updateAdminTabVisibility
};

// Запуск
init();
initAnnouncementFallback();
