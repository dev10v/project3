/**
 * nz-worker.js — серверный парсер дневника NZ.UA для Cloudflare Workers (OD-3).
 *
 * Это исходник для самостоятельного деплоя владельцем: он НЕ исполняется
 * сайтом и не содержит секретов. Креди ученика приходят в теле запроса,
 * все настройки воркера — переменные окружения Cloudflare (wrangler secret /
 * vars), например ALLOWED_ORIGIN, если origin Pages изменится.
 *
 * Деплой:
 *   npx wrangler deploy   (совместимо с воркером формата "export default { fetch }")
 *
 * Единственный эндпоинт: POST { "login": "...", "password": "..." }
 * → { ok: true, student: {...}, subjects: [...], homework: [...] }
 * Ошибки: { ok: false, code, message } — по-украински, HTTP 4xx/5xx.
 *
 * Воркер — stateless: каждый запрос несёт полный логин-флоу, без хранилища
 * сессий. Браузер ученика никогда не обращается к nz.ua напрямую.
 */

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const NZ_TIMEOUT_MS = 15000;

// CORS руками: Workers не добавляют заголовки автоматически.
function corsHeaders(env) {
    return {
        'Access-Control-Allow-Origin': (env && env.ALLOWED_ORIGIN) || 'https://dev10v.github.io',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'content-type',
        'Access-Control-Max-Age': '86400'
    };
}

function json(data, status, env) {
    return new Response(JSON.stringify(data), {
        status,
        headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, corsHeaders(env))
    });
}

function fail(code, message, status, env) {
    return json({ ok: false, code, message }, status, env);
}

// --- Ошибки (всегда понятные, по-украински) ---
const ERR = {
    BAD_REQUEST: ['BAD_REQUEST', 'Вкажіть логін і пароль.', 400],
    BAD_CREDENTIALS: ['BAD_CREDENTIALS', 'Невірний логін або пароль.', 401],
    CAPTCHA: ['CAPTCHA', 'Сайт вимагає введення капчі. Увійдіть вручну на nz.ua і спробуйте пізніше.', 403],
    UNEXPECTED_PAGE: ['UNEXPECTED_PAGE', 'Сервіс nz.ua відповів неочікуваним чином. Можливо, змінився інтерфейс входу або працює захист від автоматичних запитів.', 502],
    NZ_UNAVAILABLE: ['NZ_UNAVAILABLE', 'Сервіс nz.ua недоступний. Спробуйте пізніше.', 504]
};

// --- Расшифровка Set-Cookie в простой cookie jar ---
function jarFromResponse(response, jar) {
    const cookies = [];
    // В Workers response.headers.getSetCookie() возвращает массив;
    // get('Set-Cookie') даёт только первое значение, поэтому читаем оба пути.
    if (typeof response.headers.getSetCookie === 'function') {
        cookies.push(...response.headers.getSetCookie());
    } else {
        const single = response.headers.get('Set-Cookie');
        if (single) cookies.push(single);
    }
    for (const line of cookies) {
        const pair = line.split(';', 1)[0];
        const eq = pair.indexOf('=');
        if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    return jar;
}

function cookieHeader(jar) {
    return Array.from(jar.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

// fetch с таймаутом ~15 с, чтобы воркер не держал соединение до лимита Cloudflare
async function fetchWithTimeout(url, init) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), NZ_TIMEOUT_MS);
    try {
        return await fetch(url, Object.assign({}, init, { signal: controller.signal, redirect: 'manual' }));
    } finally {
        clearTimeout(timer);
    }
}

// --- Обобщённый разбор HTML без DOM-парсера (regex по структуре формы) ---

function detectCaptcha(html) {
    return /recaptcha|h-captcha|hcaptcha|turnstile|cf-challenge|challenge-platform/i.test(html);
}

// Все <form>...</form> на странице
function extractForms(html) {
    const forms = [];
    const re = /<form\b[^>]*>[\s\S]*?<\/form>/gi;
    let m;
    while ((m = re.exec(html)) !== null) forms.push(m[0]);
    return forms;
}

function formAttr(form, name) {
    const m = form.match(new RegExp(`<form\\b[^>]*\\b${name}\\s*=\\s*"([^"]*)"`, 'i'))
        || form.match(new RegExp(`<form\\b[^>]*\\b${name}\\s*=\\s*'([^']*)'`, 'i'));
    return m ? m[1] : '';
}

function resolveUrl(action, base) {
    if (!action) return base;
    return new URL(action, base).href;
}

// Скрытые input'ы формы → {name: value}
function hiddenInputs(form) {
    const out = {};
    const re = /<input\b[^>]*>/gi;
    let m;
    while ((m = re.exec(form)) !== null) {
        const tag = m[0];
        if (!/\btype\s*=\s*["']?hidden\b/i.test(tag)) continue;
        const name = (tag.match(/\bname\s*=\s*["']([^"']*)["']/i) || [])[1];
        if (!name) continue;
        const value = (tag.match(/\bvalue\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
        out[name] = value;
    }
    return out;
}

// CSRF-токен обобщённо: первый hidden input с именем по /csrf/i
function extractCsrf(form) {
    const inputs = hiddenInputs(form);
    for (const [name, value] of Object.entries(inputs)) {
        if (/csrf/i.test(name)) return { name, value };
    }
    return null;
}

// Имена полей логина/пароля — по type внутри той же формы
function extractCredentialsFields(form) {
    const loginName = findInputName(form, /\btype\s*=\s*["']?(text|email)\b/i);
    const passwordName = findInputName(form, /\btype\s*=\s*["']?password\b/i);
    return { loginName, passwordName };
}

function findInputName(form, typeRe) {
    const re = /<input\b[^>]*>/gi;
    let m;
    while ((m = re.exec(form)) !== null) {
        const tag = m[0];
        if (!typeRe.test(tag)) continue;
        const name = (tag.match(/\bname\s*=\s*["']([^"']*)["']/i) || [])[1];
        if (name) return name;
    }
    return null;
}

function looksLikeLoginForm(form) {
    return extractCredentialsFields(form).passwordName !== null;
}

function extractBody(form) {
    const m = form.match(/<form\b[^>]*>([\s\S]*)<\/form>/i);
    return m ? m[1] : form;
}

// Признак ошибки валидации на форме входа
function formHasValidationError(html) {
    return /error-summary|invalid|incorrect|помилк|невірн|некорект|has-error/i.test(html);
}

// --- Парсинг таблиц дневника (адреса страниц уточняются на первом живом прогоне) ---

function decodeEntities(text) {
    return text
        .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
        .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
}

function stripTags(html) {
    return decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function parseDiaryPages(html) {
    const subjects = [];
    const homework = [];
    const tables = [];
    let m;
    const tableRe = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
    while ((m = tableRe.exec(html)) !== null) tables.push(m[0]);
    for (const table of tables) {
        const rows = [];
        let r;
        const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
        while ((r = rowRe.exec(table)) !== null) {
            const cells = [];
            let c;
            const cellRe = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
            while ((c = cellRe.exec(r[1])) !== null) cells.push(stripTags(c[1]));
            if (cells.length) rows.push(cells);
        }
        // Строка-заголовок с колонкой «Предмет»/«Предмет/ДЗ» — таблица успеваемости
        const headerIdx = rows.findIndex(cells => cells.some(t => /предмет|завдання/i.test(t)));
        if (headerIdx !== -1) {
            const header = rows[headerIdx].map(t => t.toLowerCase());
            const dateCols = header.map((t, i) => (/^\d{2}[.-]\d{2}([.-]\d{2,4})?$/.test(t) ? i : -1)).filter(i => i !== -1);
            const hwCol = header.findIndex(t => /завдання|домашн/i.test(t));
            for (const cells of rows.slice(headerIdx + 1)) {
                if (!cells[0]) continue;
                const name = cells[0];
                if (/предмет/i.test(name)) continue;
                const grades = [];
                for (const i of dateCols) {
                    const value = parseInt(cells[i], 10);
                    if (!isNaN(value)) {
                        grades.push({
                            date: rows[headerIdx][i].replace(/\./g, '-'),
                            value,
                            topic: ''
                        });
                    }
                }
                if (grades.length) {
                    subjects.push({ name, grades, average: grades.reduce((a, g) => a + g.value, 0) / grades.length });
                }
                if (hwCol !== -1 && cells[hwCol]) {
                    homework.push({
                        date: (rows[headerIdx][hwCol] || '').replace(/\./g, '-') || '',
                        subject: name,
                        task: cells[hwCol]
                    });
                }
            }
        }
    }
    return { subjects, homework };
}

function extractStudentName(html) {
    const m = html.match(/class="[^"]*(?:user-name|profile-name|student-name)[^"]*"[^>]*>([^<]{2,80})</i)
        || html.match(/<title>([^<]{2,120})<\/title>/i);
    return m ? stripTags(m[1]) : 'Учень';
}

// --- Основной логин-флоу: от страницы входа до таблиц ---

async function runLoginFlow(login, password) {
    const entryUrl = 'https://nz.ua/';
    const jar = new Map();

    // Шаг 2: GET страницы входа
    const first = await fetchWithTimeout(entryUrl, {
        headers: { 'User-Agent': BROWSER_UA, 'Accept': 'text/html,application/xhtml+xml' }
    });
    if (!first.ok) {
        const e = new Error(ERR.NZ_UNAVAILABLE[1]);
        e.code = 'NZ_UNAVAILABLE';
        throw e;
    }
    const firstHtml = await first.text();
    jarFromResponse(first, jar);

    if (detectCaptcha(firstHtml)) {
        const e = new Error(ERR.CAPTCHA[1]);
        e.code = 'CAPTCHA';
        throw e;
    }

    const forms = extractForms(firstHtml).filter(looksLikeLoginForm);
    if (!forms.length) {
        const e = new Error(ERR.UNEXPECTED_PAGE[1]);
        e.code = 'UNEXPECTED_PAGE';
        throw e;
    }
    const form = forms[0];
    const csrf = extractCsrf(form);
    if (!csrf) {
        const e = new Error(ERR.UNEXPECTED_PAGE[1]);
        e.code = 'UNEXPECTED_PAGE';
        throw e;
    }
    const { loginName, passwordName } = extractCredentialsFields(form);
    if (!loginName || !passwordName) {
        const e = new Error(ERR.UNEXPECTED_PAGE[1]);
        e.code = 'UNEXPECTED_PAGE';
        throw e;
    }
    const postUrl = resolveUrl(formAttr(form, 'action'), first.url || entryUrl);

    // Шаг 3: POST авторизации — креды + токен под его же именем + cookies + UA
    const body = new URLSearchParams();
    for (const [name, value] of Object.entries(hiddenInputs(extractBody(form)))) {
        body.append(name, value);
    }
    body.set(csrf.name, csrf.value); // токен уходит под своим же именем
    body.set(loginName, login);
    body.set(passwordName, password);

    const post = await fetchWithTimeout(postUrl, {
        method: 'POST',
        headers: {
            'User-Agent': BROWSER_UA,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Cookie': cookieHeader(jar),
            'Referer': first.url || entryUrl
        },
        body: body.toString()
    });
    jarFromResponse(post, jar);
    const postHtml = post.status >= 300 && post.status < 400
        ? '' // редирект после успешного логина — маркер успеха
        : await post.text();

    if (post.status >= 300 && post.status < 400) {
        // Успех по редиректу — забираем страницу, куда ведёт redirect
        const location = post.headers.get('Location');
        const next = await fetchWithTimeout(location ? resolveUrl(location, postUrl) : first.url, {
            headers: { 'User-Agent': BROWSER_UA, 'Cookie': cookieHeader(jar) }
        });
        jarFromResponse(next, jar);
        return next.text();
    }

    if (post.status >= 500) {
        const e = new Error(ERR.NZ_UNAVAILABLE[1]);
        e.code = 'NZ_UNAVAILABLE';
        throw e;
    }
    if (detectCaptcha(postHtml)) {
        const e = new Error(ERR.CAPTCHA[1]);
        e.code = 'CAPTCHA';
        throw e;
    }
    // Маркер неудачи: вернулась форма входа
    const stillLogin = extractForms(postHtml).some(f => looksLikeLoginForm(f) && /csrf/i.test(f));
    if (stillLogin) {
        const e = new Error(formHasValidationError(postHtml) ? ERR.BAD_CREDENTIALS[1] : ERR.UNEXPECTED_PAGE[1]);
        e.code = formHasValidationError(postHtml) ? 'BAD_CREDENTIALS' : 'UNEXPECTED_PAGE';
        throw e;
    }

    // Шаг 4: GET страниц дневника/табеля. Адреса фиксируются по фактическому
    // HTML на первом живом прогоне (спецификация OD-3, таблица потока, шаг 4).
    const diaryUrl = postUrl.replace(/login|auth/gi, 'diary'); // уточняется на живом прогоне
    const diary = await fetchWithTimeout(diaryUrl, {
        headers: { 'User-Agent': BROWSER_UA, 'Cookie': cookieHeader(jar) }
    });
    jarFromResponse(diary, jar);
    if (diary.status >= 500) {
        const e = new Error(ERR.NZ_UNAVAILABLE[1]);
        e.code = 'NZ_UNAVAILABLE';
        throw e;
    }
    return diary.text();
}

// --- HTTP-обработчик ---

export default {
    async fetch(request, env, ctx) {
        // Preflight
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: corsHeaders(env) });
        }
        if (request.method !== 'POST') {
            return fail('BAD_REQUEST', 'Вкажіть логін і пароль.', 405, env);
        }

        let payload;
        try {
            payload = await request.json();
        } catch (e) {
            return fail('BAD_REQUEST', 'Вкажіть логін і пароль.', 400, env);
        }
        const login = payload && typeof payload.login === 'string' ? payload.login.trim() : '';
        const password = payload && typeof payload.password === 'string' ? payload.password : '';
        if (!login || !password) {
            return fail('BAD_REQUEST', 'Вкажіть логін і пароль.', 400, env);
        }

        let diaryHtml;
        try {
            diaryHtml = await runLoginFlow(login, password);
        } catch (e) {
            const code = e && e.code && ERR[e.code] ? e.code : 'NZ_UNAVAILABLE';
            return fail(code, ERR[code][1], ERR[code][2], env);
        }

        if (detectCaptcha(diaryHtml)) {
            return fail('CAPTCHA', ERR.CAPTCHA[1], ERR.CAPTCHA[2], env);
        }

        const parsed = parseDiaryPages(diaryHtml);
        return json({
            ok: true,
            student: { name: extractStudentName(diaryHtml) },
            subjects: parsed.subjects,
            homework: parsed.homework
        }, 200, env);
    }
};
