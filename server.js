require("dotenv").config();

const crypto = require("node:crypto");
const express = require("express");
const session = require("express-session");
const connectPgSimple = require("connect-pg-simple");
const { Pool } = require("pg");
const { rateLimit } = require("express-rate-limit");
const path = require("node:path");

const isProduction = process.env.NODE_ENV === "production";

if (isProduction && !process.env.DATABASE_URL) {
    console.error("DATABASE_URL is required in production to store verification sessions.");
    process.exit(1);
}

if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length < 32) {
    console.error("SESSION_SECRET must contain at least 32 characters.");
    process.exit(1);
}

if (isProduction && !process.env.SESSION_SECRET) {
    console.error("SESSION_SECRET is required in production.");
    process.exit(1);
}

const sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(48).toString("base64");
const app = express();
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "0.0.0.0";
const sessionPool = isProduction
    ? new Pool({ connectionString: process.env.DATABASE_URL })
    : null;
const localAccounts = new Map();
const localSavedBooks = new Map();
const sessionStore = sessionPool
    ? new (connectPgSimple(session))({
        pool: sessionPool,
        createTableIfMissing: true,
    })
    : undefined;
if (isProduction) {
    app.set("trust proxy", 1);
}

app.use(express.json({ limit: "10kb" }));
app.use(session({
    name: "registration.sid",
    secret: sessionSecret,
    ...(sessionStore ? { store: sessionStore } : {}),
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: isProduction,
        maxAge: 15 * 60 * 1000,
    },
}));

function hashPin(pin, salt) {
    return crypto.scryptSync(pin, salt, 64).toString("hex");
}

function isValidPin(pin) {
    return typeof pin === "string"
        && pin.length >= 8
        && pin.length <= 64
        && !/[\r\n]/.test(pin);
}

async function createAccount({ name, phone, pinSalt, pinHash }) {
    if (!sessionPool) {
        if (localAccounts.has(phone)) {
            return false;
        }
        localAccounts.set(phone, { name, phone, pinSalt, pinHash });
        return true;
    }

    try {
        await sessionPool.query(
            `INSERT INTO registration_accounts (phone, name, pin_salt, pin_hash)
             VALUES ($1, $2, $3, $4)`,
            [phone, name, pinSalt, pinHash],
        );
        return true;
    } catch (error) {
        if (error.code === "23505") {
            return false;
        }
        throw error;
    }
}

async function findAccount(phone) {
    if (!sessionPool) {
        return localAccounts.get(phone) || null;
    }

    const result = await sessionPool.query(
        "SELECT phone, name, pin_salt, pin_hash FROM registration_accounts WHERE phone = $1",
        [phone],
    );
    return result.rows[0] || null;
}

function accountPinSalt(account) {
    return account.pinSalt || account.pin_salt;
}

function accountPinHash(account) {
    return account.pinHash || account.pin_hash;
}

function verifyAccountPin(account, pin) {
    const submittedHash = Buffer.from(hashPin(pin, accountPinSalt(account)), "hex");
    const storedHash = Buffer.from(accountPinHash(account), "hex");
    return submittedHash.length === storedHash.length
        && crypto.timingSafeEqual(submittedHash, storedHash);
}

function saveSession(sessionObject) {
    return new Promise((resolve, reject) => {
        sessionObject.save((error) => {
            if (error) {
                reject(error);
                return;
            }
            resolve();
        });
    });
}

const startRegistrationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 3,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Слишком много попыток регистрации. Попробуйте позже." },
});

const confirmRegistrationLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Слишком много попыток. Попробуйте позже." },
});

const bookSearchLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Слишком много поисковых запросов. Попробуйте позже." },
});

async function fetchBookCatalog(url, headers = {}) {
    const response = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
        throw new Error(`Catalog responded with status ${response.status}`);
    }
    return response.json();
}

function getGoogleBooksUrl(value) {
    if (typeof value !== "string") {
        return null;
    }

    try {
        const url = new URL(value);
        return url.protocol === "https:" && url.hostname === "books.google.com"
            ? url.href
            : null;
    } catch {
        return null;
    }
}

function getGutenbergDownload(formats) {
    const format = [
        "application/epub+zip",
        "text/plain; charset=utf-8",
        "text/plain",
        "text/html; charset=utf-8",
        "text/html",
    ].find((key) => typeof formats?.[key] === "string");

    if (!format) {
        return null;
    }

    try {
        const url = new URL(formats[format]);
        return url.protocol === "https:" && url.hostname === "www.gutenberg.org"
            ? url.href
            : null;
    } catch {
        return null;
    }
}

function getGutenbergReadUrl(formats) {
    const format = [
        "text/html; charset=utf-8",
        "text/html",
        "text/plain; charset=utf-8",
        "text/plain",
    ].find((key) => typeof formats?.[key] === "string");

    if (!format) {
        return null;
    }

    try {
        const url = new URL(formats[format]);
        return url.protocol === "https:" && url.hostname === "www.gutenberg.org"
            ? url.href
            : null;
    } catch {
        return null;
    }
}

async function searchGutenbergBooks(query) {
    const url = new URL("https://gutendex.com/books/");
    url.searchParams.set("search", query);
    const result = await fetchBookCatalog(url);
    return (Array.isArray(result.results) ? result.results : []).map((book) => ({
        title: typeof book.title === "string" ? book.title : "Без названия",
        authors: Array.isArray(book.authors)
            ? book.authors.map((author) => author.name).filter((name) => typeof name === "string")
            : [],
        year: null,
        coverUrl: (() => {
            try {
                const coverUrl = new URL(book.formats?.["image/jpeg"]);
                return coverUrl.protocol === "https:" && coverUrl.hostname === "www.gutenberg.org"
                    ? coverUrl.href
                    : null;
            } catch {
                return null;
            }
        })(),
        description: "",
        source: "Project Gutenberg",
        link: Number.isInteger(Number(book.id)) && Number(book.id) > 0
            ? `https://www.gutenberg.org/ebooks/${Number(book.id)}`
            : "https://www.gutenberg.org/",
        downloadUrl: getGutenbergDownload(book.formats),
        readUrl: getGutenbergReadUrl(book.formats),
    }));
}

async function searchOpenLibraryBooks(query) {
    const url = new URL("https://openlibrary.org/search.json");
    url.searchParams.set("q", query);
    url.searchParams.set("limit", "40");
    url.searchParams.set("fields", "key,title,author_name,first_publish_year,cover_i,ia");
    if (/[\u0400-\u04FF]/.test(query)) {
        url.searchParams.set("language", "rus");
    }
    const result = await fetchBookCatalog(url, { "User-Agent": "OpenBookLibrary/1.0" });
    return (Array.isArray(result.docs) ? result.docs : []).map((book) => {
        const workKey = typeof book.key === "string" && /^\/works\/OL\d+W$/.test(book.key)
            ? book.key
            : null;
        const coverId = Number(book.cover_i);
        const archiveId = Array.isArray(book.ia) && typeof book.ia[0] === "string"
            ? book.ia[0]
            : null;
        return {
            title: typeof book.title === "string" ? book.title : "Без названия",
            authors: Array.isArray(book.author_name)
                ? book.author_name.filter((name) => typeof name === "string").slice(0, 3)
                : [],
            year: Number.isInteger(book.first_publish_year) ? book.first_publish_year : null,
            coverUrl: Number.isInteger(coverId) && coverId > 0
                ? `https://covers.openlibrary.org/b/id/${coverId}-M.jpg`
                : null,
            description: "",
            source: "Open Library",
            link: workKey ? `https://openlibrary.org${workKey}` : "https://openlibrary.org/",
            downloadUrl: null,
            readUrl: archiveId
                ? `https://archive.org/metadata/${encodeURIComponent(archiveId)}`
                : null,
        };
    });
}

async function searchGoogleBooks(query) {
    const url = new URL("https://www.googleapis.com/books/v1/volumes");
    url.searchParams.set("q", query);
    url.searchParams.set("maxResults", "40");
    if (/[\u0400-\u04FF]/.test(query)) {
        url.searchParams.set("langRestrict", "ru");
    }
    const result = await fetchBookCatalog(url);
    return (Array.isArray(result.items) ? result.items : []).map((book) => {
        const info = book.volumeInfo || {};
        const access = book.accessInfo || {};
        const volumeId = typeof book.id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(book.id)
            ? book.id
            : null;
        const previewUrl = getGoogleBooksUrl(info.previewLink)
            || (volumeId
                ? `https://books.google.com/books?id=${encodeURIComponent(volumeId)}`
                : "https://books.google.com/");
        const downloadUrl = access.epub?.isAvailable === true
            ? getGoogleBooksUrl(access.epub.downloadLink)
            : null;
        const imageUrl = getGoogleBooksUrl(info.imageLinks?.thumbnail);
        return {
            title: typeof info.title === "string" ? info.title : "Без названия",
            authors: Array.isArray(info.authors) ? info.authors.slice(0, 3) : [],
            year: typeof info.publishedDate === "string"
                ? Number.parseInt(info.publishedDate.slice(0, 4), 10) || null
                : null,
            coverUrl: imageUrl,
            description: typeof info.description === "string"
                ? info.description.slice(0, 500)
                : "",
            source: "Google Books",
            link: previewUrl,
            downloadUrl,
        };
    });
}

const localBookCatalog = [
    {
        title: "Белый Клык",
        authors: ["Джек Лондон"],
        year: 1906,
        coverUrl: null,
        description: "Роман о диком волке-собаке и его жизни среди людей.",
        source: "Локальная подборка",
        link: "https://www.gutenberg.org/ebooks/search/?query=White+Fang",
        downloadUrl: null,
        readUrl: null,
    },
    {
        title: "Зов предков",
        authors: ["Джек Лондон"],
        year: 1903,
        coverUrl: null,
        description: "Роман о псе Баке, который возвращается к первобытной природе.",
        source: "Локальная подборка",
        link: "https://www.gutenberg.org/ebooks/search/?query=The+Call+of+the+Wild",
        downloadUrl: null,
        readUrl: null,
    },
    {
        title: "Морской волк",
        authors: ["Джек Лондон"],
        year: 1904,
        coverUrl: null,
        description: "История человека, попавшего на китобойное судно.",
        source: "Локальная подборка",
        link: "https://www.gutenberg.org/ebooks/search/?query=The+Sea-Wolf",
        downloadUrl: null,
        readUrl: null,
    },
    {
        title: "Гордость и предубеждение",
        authors: ["Джейн Остин"],
        year: 1813,
        coverUrl: null,
        description: "",
        source: "Project Gutenberg",
        link: "https://www.gutenberg.org/ebooks/1342",
        downloadUrl: "https://www.gutenberg.org/ebooks/1342.epub.images",
        readUrl: "https://www.gutenberg.org/files/1342/1342-8.txt",
    },
    {
        title: "Франкенштейн, или Современный Прометей",
        authors: ["Мэри Шелли"],
        year: 1818,
        coverUrl: null,
        description: "",
        source: "Project Gutenberg",
        link: "https://www.gutenberg.org/ebooks/84",
        downloadUrl: "https://www.gutenberg.org/ebooks/84.epub.images",
        readUrl: "https://www.gutenberg.org/files/84/84-8.txt",
    },
];

function transliterateCyrillic(value) {
    const pairs = [
        ["щ", "shch"], ["ш", "sh"], ["ч", "ch"], ["ц", "ts"], ["ю", "yu"], ["я", "ya"],
        ["ё", "yo"], ["ж", "zh"], ["х", "kh"], ["э", "e"], ["ы", "y"],
        ["а", "a"], ["б", "b"], ["в", "v"], ["г", "g"], ["д", "d"], ["е", "e"],
        ["з", "z"], ["и", "i"], ["й", "y"], ["к", "k"], ["л", "l"], ["м", "m"],
        ["н", "n"], ["о", "o"], ["п", "p"], ["р", "r"], ["с", "s"], ["т", "t"],
        ["у", "u"], ["ф", "f"], ["ь", ""], ["ъ", ""],
    ];
    let result = value.toLocaleLowerCase();
    for (const [cyrillic, latin] of pairs) {
        result = result.split(cyrillic).join(latin);
    }
    return result;
}

function getCatalogSearchQueries(query) {
    const originals = new Set([query.trim()]);
    if (/[\u0400-\u04FF]/.test(query)) {
        originals.add(transliterateCyrillic(query));
    }
    return [...originals].filter((value) => value.length >= 2).slice(0, 3);
}

function getSearchVariants(query) {
    const normalized = query.normalize("NFKC").trim().toLocaleLowerCase();
    const variants = new Set([normalized]);
    if (normalized.includes("джек лондон") || normalized.includes("jack london")) {
        variants.add("джек лондон");
        variants.add("jack london");
    }
    if (normalized.includes("джейн остин") || normalized.includes("jane austen")) {
        variants.add("джейн остин");
        variants.add("jane austen");
    }
    if (normalized.includes("мэри шелли") || normalized.includes("mary shelley")) {
        variants.add("мэри шелли");
        variants.add("mary shelley");
    }
    return [...variants];
}

function searchLocalBooks(query) {
    const variants = getSearchVariants(query);
    return localBookCatalog.filter((book) => {
        const text = [
            book.title,
            ...book.authors,
        ].join(" ").normalize("NFKC").toLocaleLowerCase();
        return variants.some((variant) => text.includes(variant));
    });
}

function maskPhone(phone) {
    return phone.replace(/\d(?=(?:\D*\d){4})/g, "*");
}

app.post("/api/registration/start", startRegistrationLimiter, async (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const pin = typeof body.pin === "string" ? body.pin : "";

    if (name.length < 1 || name.length > 80) {
        return res.status(400).json({ error: "Введите имя длиной не более 80 символов." });
    }

    if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
        return res.status(400).json({
            error: "Введите номер в международном формате, например +992900123456.",
        });
    }

    if (!isValidPin(pin)) {
        return res.status(400).json({
            error: "Пароль должен содержать от 8 до 64 символов.",
        });
    }

    const salt = crypto.randomBytes(16).toString("hex");
    req.session.registrationPinSalt = salt;
    req.session.registrationPinHash = hashPin(pin, salt);
    req.session.registrationName = name;
    req.session.registrationPhone = phone;
    req.session.registrationConfirmed = false;
    try {
        await saveSession(req.session);
        return res.json({ started: true });
    } catch (error) {
        console.error("Failed to save registration session:", error.message);
        return res.status(500).json({ error: "Не удалось сохранить регистрацию. Попробуйте снова." });
    }
});

app.post("/api/registration/confirm", confirmRegistrationLimiter, async (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const pin = typeof body.code === "string" ? body.code : "";

    if (!req.session.registrationPhone || !req.session.registrationPinSalt || !req.session.registrationPinHash) {
        return res.status(400).json({ error: "Сначала начните регистрацию и задайте пароль." });
    }

    if (!isValidPin(pin)) {
        return res.status(400).json({
            error: "Пароль должен содержать от 8 до 64 символов.",
        });
    }

    const submittedHash = Buffer.from(hashPin(pin, req.session.registrationPinSalt), "hex");
    const storedHash = Buffer.from(req.session.registrationPinHash, "hex");
    const isApproved = submittedHash.length === storedHash.length
        && crypto.timingSafeEqual(submittedHash, storedHash);

    if (!isApproved) {
        return res.status(400).json({ error: "Пароль не совпадает. Проверьте введённые символы." });
    }

    try {
        const created = await createAccount({
            name: req.session.registrationName,
            phone: req.session.registrationPhone,
            pinSalt: req.session.registrationPinSalt,
            pinHash: req.session.registrationPinHash,
        });
        if (!created) {
            return res.status(409).json({ error: "Аккаунт с таким номером уже существует. Войдите в него." });
        }

        req.session.registrationConfirmed = true;
        delete req.session.registrationPinHash;
        delete req.session.registrationPinSalt;
        await saveSession(req.session);
        return res.json({ confirmed: true });
    } catch (error) {
        console.error("Failed to create registration account:", error.message);
        return res.status(500).json({ error: "Не удалось сохранить аккаунт. Попробуйте снова." });
    }
});

app.post("/api/auth/login", confirmRegistrationLimiter, async (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const pin = typeof body.pin === "string" ? body.pin : "";

    if (!/^\+[1-9]\d{7,14}$/.test(phone) || !isValidPin(pin)) {
        return res.status(400).json({ error: "Введите корректный номер телефона и пароль." });
    }

    try {
        const account = await findAccount(phone);
        if (!account || !verifyAccountPin(account, pin)) {
            return res.status(401).json({ error: "Номер телефона или пароль неверный." });
        }

        await new Promise((resolve, reject) => {
            req.session.regenerate((error) => {
                if (error) {
                    reject(error);
                    return;
                }
                resolve();
            });
        });
        req.session.registrationName = account.name;
        req.session.registrationPhone = phone;
        req.session.registrationConfirmed = true;
        await saveSession(req.session);
        return res.json({ loggedIn: true });
    } catch (error) {
        console.error("Account login failed:", error.message);
        return res.status(500).json({ error: "Не удалось войти в аккаунт. Попробуйте снова." });
    }
});

app.get("/api/session", (req, res) => {
    res.json({
        challengeStarted: Boolean(req.session.registrationPhone),
        phoneMasked: req.session.registrationPhone
            ? maskPhone(req.session.registrationPhone)
            : "",
        registrationConfirmed: req.session.registrationConfirmed === true,
        name: req.session.registrationConfirmed === true
            ? req.session.registrationName
            : "",
    });
});

app.get("/api/books/search", bookSearchLimiter, async (req, res) => {
    if (req.session.registrationConfirmed !== true) {
        return res.status(401).json({ error: "Завершите регистрацию, чтобы искать книги." });
    }

    const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (query.length < 2 || query.length > 120) {
        return res.status(400).json({ error: "Введите запрос длиной от 2 до 120 символов." });
    }

    const catalogs = [
        ["Project Gutenberg", searchGutenbergBooks],
        ["Open Library", searchOpenLibraryBooks],
        ["Google Books", searchGoogleBooks],
    ];
    const searchQueries = getCatalogSearchQueries(query);
    const requests = catalogs.flatMap(([, search]) =>
        searchQueries.map((searchQuery) => search(searchQuery)),
    );
    const results = await Promise.allSettled(requests);
    const books = [];
    const unavailableCatalogs = [];
    const seenBooks = new Set();

    results.forEach((result, index) => {
        if (result.status === "rejected") {
            const catalogIndex = Math.floor(index / searchQueries.length);
            const catalogName = catalogs[catalogIndex]?.[0] || "Книжный каталог";
            if (!unavailableCatalogs.includes(catalogName)) {
                unavailableCatalogs.push(catalogName);
            }
            console.error(`${catalogName} book search failed:`, result.reason.message);
            return;
        }

        for (const book of result.value) {
            const key = `${book.title.toLocaleLowerCase()}|${book.authors.join(",").toLocaleLowerCase()}`;
            if (!seenBooks.has(key)) {
                seenBooks.add(key);
                books.push(book);
            }
        }
    });

    const normalizedQuery = query
        .normalize("NFKC")
        .toLocaleLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
    const searchableQuery = transliterateCyrillic(normalizedQuery).trim();
    books.sort((first, second) => {
        const score = (book) => {
            const title = book.title
                .normalize("NFKC")
                .toLocaleLowerCase()
                .replace(/[^\p{L}\p{N}]+/gu, " ")
                .trim();
            const titleTransliterated = transliterateCyrillic(title);
            const authors = book.authors.join(" ")
                .normalize("NFKC")
                .toLocaleLowerCase();
            const authorTransliterated = transliterateCyrillic(authors);
            const combined = `${title} ${authors}`;
            const combinedTransliterated = `${titleTransliterated} ${authorTransliterated}`;
            if (title === normalizedQuery || titleTransliterated === searchableQuery) return 0;
            if (title.startsWith(normalizedQuery) || titleTransliterated.startsWith(searchableQuery)) return 1;
            if (title.includes(normalizedQuery) || combinedTransliterated.includes(searchableQuery)) return 2;
            const queryWords = searchableQuery.split(" ").filter((word) => word.length > 1);
            const matchedWords = queryWords.filter((word) =>
                combinedTransliterated.includes(word) || combined.includes(word),
            ).length;
            if (matchedWords > 0) return 3 - matchedWords / (queryWords.length || 1);
            return 4;
        };
        return score(first) - score(second);
    });

    const localBooks = searchLocalBooks(query);
    for (const book of localBooks) {
        const key = `${book.title.toLocaleLowerCase()}|${book.authors.join(",").toLocaleLowerCase()}`;
        if (!seenBooks.has(key)) {
            seenBooks.add(key);
            books.unshift(book);
        }
    }

    return res.json({
        books: books.slice(0, 40),
        unavailableCatalogs,
    });
});

function getSavedBookKey(book) {
    const title = typeof book?.title === "string" ? book.title : "";
    const authors = Array.isArray(book?.authors)
        ? book.authors.filter((author) => typeof author === "string").join(",")
        : "";
    return `${title.toLocaleLowerCase()}|${authors.toLocaleLowerCase()}`;
}

function normalizeSavedBook(book) {
    if (!book || typeof book !== "object") {
        return null;
    }

    return {
        title: typeof book.title === "string" ? book.title.slice(0, 300) : "Без названия",
        authors: Array.isArray(book.authors)
            ? book.authors.filter((author) => typeof author === "string").slice(0, 20).map((author) => author.slice(0, 150))
            : [],
        year: Number.isInteger(book.year) ? book.year : null,
        coverUrl: typeof book.coverUrl === "string" ? book.coverUrl.slice(0, 1000) : null,
        description: typeof book.description === "string" ? book.description.slice(0, 1000) : "",
        source: typeof book.source === "string" ? book.source.slice(0, 100) : "Источник",
        link: typeof book.link === "string" ? book.link.slice(0, 1000) : null,
        downloadUrl: typeof book.downloadUrl === "string" ? book.downloadUrl.slice(0, 1000) : null,
        readUrl: typeof book.readUrl === "string" ? book.readUrl.slice(0, 1000) : null,
    };
}

async function getSavedBooks(phone) {
    if (!sessionPool) {
        return localSavedBooks.get(phone) || [];
    }

    const result = await sessionPool.query(
        "SELECT books FROM saved_books WHERE phone = $1",
        [phone],
    );
    return result.rows[0]?.books || [];
}

async function setSavedBooks(phone, books) {
    if (!sessionPool) {
        localSavedBooks.set(phone, books);
        return;
    }

    await sessionPool.query(
        `INSERT INTO saved_books (phone, books)
         VALUES ($1, $2::jsonb)
         ON CONFLICT (phone) DO UPDATE SET books = EXCLUDED.books, updated_at = NOW()`,
        [phone, JSON.stringify(books)],
    );
}

app.get("/api/books/saved", async (req, res) => {
    if (req.session.registrationConfirmed !== true || !req.session.registrationPhone) {
        return res.status(401).json({ error: "Войдите в личный кабинет." });
    }

    const books = await getSavedBooks(req.session.registrationPhone);
    return res.json({ books });
});

app.post("/api/books/saved", async (req, res) => {
    if (req.session.registrationConfirmed !== true || !req.session.registrationPhone) {
        return res.status(401).json({ error: "Войдите в личный кабинет." });
    }

    const book = normalizeSavedBook(req.body.book);
    if (!book) {
        return res.status(400).json({ error: "Не удалось сохранить книгу." });
    }

    const books = await getSavedBooks(req.session.registrationPhone);
    const key = getSavedBookKey(book);
    if (!books.some((saved) => getSavedBookKey(saved) === key)) {
        books.push(book);
        await setSavedBooks(req.session.registrationPhone, books);
    }
    return res.status(201).json({ books });
});

app.delete("/api/books/saved", async (req, res) => {
    if (req.session.registrationConfirmed !== true || !req.session.registrationPhone) {
        return res.status(401).json({ error: "Войдите в личный кабинет." });
    }

    const key = typeof req.body.key === "string" ? req.body.key : "";
    const books = (await getSavedBooks(req.session.registrationPhone))
        .filter((book) => getSavedBookKey(book) !== key);
    await setSavedBooks(req.session.registrationPhone, books);
    return res.json({ books });
});

app.get("/api/books/read", async (req, res) => {
    if (req.session.registrationConfirmed !== true) {
        return res.status(401).json({ error: "Войдите, чтобы читать книги." });
    }

    const value = typeof req.query.url === "string" ? req.query.url : "";
    let url;
    try {
        url = new URL(value);
    } catch {
        return res.status(400).json({ error: "Не указана книга для чтения." });
    }

    if (
        url.protocol !== "https:"
        || !["www.gutenberg.org", "gutendex.com", "archive.org"].includes(url.hostname)
    ) {
        return res.status(400).json({ error: "Этот источник нельзя открыть встроенным читателем." });
    }

    try {
        if (url.hostname === "archive.org" && url.pathname.startsWith("/metadata/")) {
            const metadata = await fetchBookCatalog(url);
            const files = Array.isArray(metadata.files) ? metadata.files : [];
            const textFile = files.find((file) =>
                typeof file.name === "string"
                && (file.name.endsWith("_djvu.txt") || file.name.endsWith(".txt"))
            );
            if (!textFile) {
                return res.status(404).json({ error: "Полнотекстовая версия этой книги недоступна." });
            }
            const archiveId = url.pathname.split("/")[2];
            const textUrl = new URL(`https://archive.org/download/${encodeURIComponent(archiveId)}/${textFile.name}`);
            const response = await fetch(textUrl, { signal: AbortSignal.timeout(8000) });
            if (!response.ok) throw new Error("Text file unavailable");
            const text = (await response.text()).slice(0, 150000);
            return res.json({ title: "", content: text });
        }

        const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error("Book text unavailable");
        const raw = (await response.text()).slice(0, 500000);
        if (url.pathname.toLowerCase().endsWith(".txt")) {
            return res.json({ content: raw });
        }

        const content = raw
            .replace(/<script[\s\S]*?<\/script>/gi, " ")
            .replace(/<style[\s\S]*?<\/style>/gi, " ")
            .replace(/<(?:br|\/p|\/h1|\/h2|\/h3|\/div)[^>]*>/gi, "\n")
            .replace(/<[^>]+>/g, " ")
            .replace(/&nbsp;/gi, " ")
            .replace(/&amp;/gi, "&")
            .replace(/&lt;/gi, "<")
            .replace(/&gt;/gi, ">")
            .replace(/\s+\n/g, "\n")
            .replace(/\n{3,}/g, "\n\n")
            .replace(/[ \t]{2,}/g, " ")
            .trim();
        return res.json({ content });
    } catch (error) {
        console.error("Book read failed:", error);
        return res.status(502).json({ error: "Не удалось загрузить текст книги." });
    }
});

app.get("/api/books/download", async (req, res) => {
    if (req.session.registrationConfirmed !== true) {
        return res.status(401).json({ error: "Войдите, чтобы скачать книгу." });
    }

    const value = typeof req.query.url === "string" ? req.query.url : "";
    let url;
    try {
        url = new URL(value);
    } catch {
        return res.status(400).json({ error: "Не указана ссылка для скачивания." });
    }
    if (url.protocol !== "https:" || url.hostname !== "www.gutenberg.org") {
        return res.status(400).json({ error: "Скачивание доступно только для бесплатных изданий Gutenberg." });
    }

    try {
        const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error("Download unavailable");
        res.setHeader("Content-Type", response.headers.get("content-type") || "application/octet-stream");
        res.setHeader("Content-Disposition", "attachment");
        const buffer = Buffer.from(await response.arrayBuffer());
        return res.send(buffer);
    } catch (error) {
        console.error("Book download failed:", error);
        return res.status(502).json({ error: "Не удалось скачать книгу." });
    }
});

const publicFiles = new Set([
    "/",
    "/index.html",
    "/verify.html",
    "/welcome.html",
    "/CSS.css",
    "/app.js",
]);

app.use((req, res, next) => {
    if (!["GET", "HEAD"].includes(req.method) || !publicFiles.has(req.path)) {
        return res.sendStatus(404);
    }

    return next();
});

app.use(express.static(path.join(__dirname), { dotfiles: "deny" }));

async function startServer() {
    if (sessionPool) {
        await sessionPool.query(`
            CREATE TABLE IF NOT EXISTS registration_accounts (
                phone TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                pin_salt TEXT NOT NULL,
                pin_hash TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        `);
        await sessionPool.query(`
            CREATE TABLE IF NOT EXISTS saved_books (
                phone TEXT PRIMARY KEY,
                books JSONB NOT NULL DEFAULT '[]'::jsonb,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        `);
    }

    app.listen(port, host, () => {
        console.log(`Registration app running at http://${host}:${port}`);
        console.log(sessionPool
            ? "PIN registration mode: accounts are stored in PostgreSQL; no SMS is sent."
            : "PIN registration mode: accounts are stored in memory; no SMS is sent.");
    });
}

startServer().catch((error) => {
    console.error("Failed to start registration server:", error.message);
    process.exitCode = 1;
});
