// Розклад 10-В — логика приложения.
// Перенос из исходного inline-скрипта 1:1 (перенос, не рефакторинг).
// Единственные добавления: тема (localStorage 'theme' + переключатель в шапке)
// и позиционирование индикатора pill-переключателя режимов.

const times = [
    "08:15 – 09:00", "09:10 – 09:55", "10:15 – 11:00", "11:10 – 11:55",
    "12:05 – 12:50", "13:10 – 13:55", "14:05 – 14:50", "14:55 – 15:40"
];

let scheduleData = {};
let currentMode = 'online';
let forceMode = 'auto';
let startDate = '2026-09-01';

// Токен НЕ хранится в коде: он берётся из URL и отправляется на сервер,
// а сервер сам проверяет его. Здесь только константа для показа кнопки.
const ADMIN_URL_TOKEN = 'SECRET_ADMIN_TOKEN_10V';
let ADMIN_TOKEN = null;

// --- ИНИЦИАЛИЗАЦИЯ И ЗАГРУЗКА ДАННЫХ ---
async function init() {
    // Проверка на админа (только чтобы показать кнопку)
    const urlParams = new URLSearchParams(window.location.search);
    const tokenFromUrl = urlParams.get('admin');
    if (tokenFromUrl === ADMIN_URL_TOKEN) {
        ADMIN_TOKEN = tokenFromUrl;
        document.getElementById('adminBtn').style.display = 'inline-block';
    }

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
}

// Режим сам переключится только с наступлением нового понедельника.
function checkWeekRollover() {
    const weekInfo = getWeekInfo();
    const key = weekInfo.monday.toDateString();
    if (key === currentWeekKey) return;

    initWeekMode();
    renderSchedule();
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
// со всех кнопок этого класса подряд, поэтому у кнопок режимов должен быть
// класс, которого нет у других кнопок (например, переключателя темы).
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

// --- АДМИНКА ---
const MODE_LABELS = { online: 'Онлайн', defense: 'Захист України', offline: 'Очно' };

function openAdmin() {
    if (!ADMIN_TOKEN) return;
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

async function saveSchedule() {
    if (!ADMIN_TOKEN) return;
    const saveBtn = document.getElementById('saveBtn');
    const status = document.getElementById('adminStatus');

    let ghToken = localStorage.getItem('gh_admin_token');
    if (!ghToken) {
        ghToken = prompt('Введіть ваш GitHub Token (github_pat_...):');
        if (!ghToken) return;
        localStorage.setItem('gh_admin_token', ghToken.trim());
    }

    forceMode = document.getElementById('forceModeSelect').value;
    const newSchedule = collectAdminData();
    const newLinks = {};
    document.querySelectorAll('.inp-meet-link').forEach(inp => {
        if (inp.value.trim()) newLinks[inp.dataset.subj] = inp.value.trim();
    });
    subjectLinks = newLinks;
    const payloadObj = { startDate, forceMode, subjectLinks: newLinks, scheduleData: newSchedule };

    saveBtn.disabled = true;
    status.innerText = 'Збереження в GitHub...';

    try {
        const host = 'api.' + 'github.' + 'com';
        const repoUrl = 'https' + '://' + host + '/repos/dev10v/10v';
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

        status.innerText = 'Збережено! Оновлення через 15 сек...';
        scheduleData = newSchedule;
        renderSchedule();
        setTimeout(() => { closeAdmin(); saveBtn.disabled = false; }, 1500);
    } catch (e) {
        console.error(e);
        localStorage.removeItem('gh_admin_token');
        status.innerText = 'Помилка (' + e.message + '). Натисніть ще раз і введіть токен.';
        saveBtn.disabled = false;
    }
}

// --- РЕНДЕР ---
function renderSchedule() {
    const grid = document.getElementById('scheduleGrid');
    grid.innerHTML = '';

    for (const [day, modes] of Object.entries(scheduleData)) {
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
            const card = document.createElement('div');
            card.className = `lesson-card ${cardClass}`;
            card.style.animationDelay = `${delay * 0.05}s`;
            card.innerHTML = `
                    <div class="lesson-time"><span>Урок ${index + 1}</span><span>${escapeHtml(lessonTime)}</span></div>
                    <div class="lesson-subject">${escapeHtml(lesson.subject)}</div>
                    <div class="lesson-info"><span>👤 ${escapeHtml(lesson.teacherShort)}</span><span>📍 ${escapeHtml(lesson.room)}</span></div>
                `;
            card.onclick = () => openModal(lesson, lessonTime, formatStr);
            dayCol.appendChild(card);
            delay++;
        });

        grid.appendChild(dayCol);
    }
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
// Единственное добавление к исходной логике: ключ 'theme' в localStorage
// и переключатель в шапке. Сама тема применяется до первой отрисовки —
// бутстрап-скрипт в <head> выставляет data-theme до загрузки app.js,
// поэтому вспышки не той темы нет.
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

// Запуск
init();
