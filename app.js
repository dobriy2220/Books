async function requestApi(path, options = {}) {
    if (window.location.protocol === "file:") {
        throw new Error(
            "Страница открыта как файл и не может подключиться к серверу. Запустите start.bat в папке проекта и откройте http://127.0.0.1:3000.",
        );
    }

    let response;
    try {
        response = await fetch(path, {
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...options.headers,
            },
        });
    } catch {
        throw new Error(
            "Не удалось связаться с сервером. Для локального запуска откройте start.bat и перейдите на http://127.0.0.1:3000.",
        );
    }

    let result;
    try {
        result = await response.json();
    } catch {
        if (window.location.hostname.endsWith(".github.io")) {
            throw new Error(
                "GitHub Pages показывает только страницу и не запускает API. Для регистрации и проверки пароля нужен отдельный сервер.",
            );
        }
        throw new Error(
            "Получен ответ не от сервера регистрации. Запустите start.bat и откройте http://127.0.0.1:3000.",
        );
    }

    if (!response.ok) {
        throw new Error(result.error || "Не удалось выполнить запрос.");
    }

    return result;
}

const translations = {
    ru: {
        title: "Регистрация",
        intro: "Введите свои данные, чтобы зарегистрироваться.",
        name: "Имя",
        phone: "Телефон",
        phoneHelp: "Введите номер без кода страны.",
        country: "Страна",
        passwordCreate: "Создайте пароль",
        passwordHelp: "Минимум 8 символов. Можно использовать буквы, цифры или их комбинацию.",
        register: "Зарегистрироваться",
        showLogin: "Уже есть аккаунт? Войти",
        password: "Пароль",
        verificationTitle: "Подтверждение регистрации",
        verificationIntro: "Повторите выбранный пароль.",
        yourPassword: "Ваш пароль",
    },
    en: {
        title: "Registration",
        intro: "Enter your details to register.",
        name: "Name",
        phone: "Phone",
        phoneHelp: "Enter the number without the country code.",
        country: "Country",
        passwordCreate: "Create password",
        passwordHelp: "Minimum 8 characters. Use letters, numbers, or both.",
        register: "Register",
        showLogin: "Already have an account? Sign in",
        password: "Password",
        verificationTitle: "Registration confirmation",
        verificationIntro: "Repeat your selected password.",
        yourPassword: "Your password",
    },
    tg: {
        title: "Бақайдгирӣ",
        intro: "Барои бақайдгирӣ маълумоти худро ворид кунед.",
        name: "Ном",
        phone: "Телефон",
        phoneHelp: "Рақамро бе рамзи кишвар ворид кунед.",
        country: "Кишвар",
        passwordCreate: "Парол эҷод кунед",
        passwordHelp: "Ҳадди ақал 8 аломат. Ҳарфҳо, рақамҳо ё ҳамҷояи онҳо.",
        register: "Бақайдгирӣ",
        showLogin: "Аллакай аккаунт доред? Даромадан",
        password: "Парол",
        verificationTitle: "Тасдиқи бақайдгирӣ",
        verificationIntro: "Пароли интихобшударо дубора ворид кунед.",
        yourPassword: "Пароли шумо",
    },
};

function applyLanguage(language) {
    const selected = translations[language] ? language : "ru";
    document.documentElement.lang = selected;
    localStorage.setItem("app-language", selected);
    document.querySelectorAll("[data-i18n]").forEach((element) => {
        const key = element.dataset.i18n;
        if (translations[selected][key]) {
            if (key === "verificationIntro") {
                element.childNodes.forEach((node) => {
                    if (node.nodeType === Node.TEXT_NODE) {
                        node.textContent = translations[selected][key];
                    }
                });
            } else {
                element.textContent = translations[selected][key];
            }
        }
    });
}

const languageSelect = document.querySelector("#language-select");
if (languageSelect) {
    languageSelect.value = localStorage.getItem("app-language") || "ru";
    applyLanguage(languageSelect.value);
    languageSelect.addEventListener("change", () => applyLanguage(languageSelect.value));
}

const registrationForm = document.querySelector("#registration-form");
const isGitHubPages = window.location.hostname.endsWith(".github.io");

if (registrationForm) {
    const loginForm = document.querySelector("#login-form");
    const registrationMessage = document.querySelector("#registration-message");
    const showLoginButton = document.querySelector("#show-login");
    const showRegistrationButton = document.querySelector("#show-registration");

    showLoginButton.addEventListener("click", () => {
        registrationForm.hidden = true;
        showLoginButton.hidden = true;
        loginForm.hidden = false;
        document.querySelector("#login-phone").focus();
    });

    showRegistrationButton.addEventListener("click", () => {
        loginForm.hidden = true;
        registrationForm.hidden = false;
        showLoginButton.hidden = false;
        registrationForm.elements.namedItem("name").focus();
    });

    const query = new URLSearchParams(window.location.search);
    const name = query.get("name");
    const phone = query.get("phone");
    const country = query.get("country");

    if (name !== null) {
        registrationForm.elements.namedItem("name").value = name;
    }
    if (phone !== null) {
        registrationForm.elements.namedItem("phone").value = phone;
    }
    if (country !== null) {
        const countryField = registrationForm.elements.namedItem("country");
        if ([...countryField.options].some((option) => option.value === country)) {
            countryField.value = country;
        }
    }

    if (query.has("name") || query.has("phone") || query.has("country")) {
        window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    }

    if (isGitHubPages) {
        const hostingNotice = document.querySelector("#hosting-notice");
        hostingNotice.hidden = false;
    }

    registrationForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const message = document.querySelector("#registration-message");

        if (isGitHubPages) {
            message.textContent =
                "Форма отображается, но для регистрации и проверки пароля нужен отдельный сервер с API.";
            return;
        }

        const button = registrationForm.querySelector("button[type='submit']");
        const formData = new FormData(registrationForm);

        button.disabled = true;
        message.textContent = "Создаём регистрацию…";

        try {
            const phone = "+992" + String(formData.get("phone")).replace(/\D/g, "");
            await requestApi("/api/registration/start", {
                method: "POST",
                body: JSON.stringify({
                    name: formData.get("name"),
                    phone,
                    pin: formData.get("pin"),
                }),
            });
            const verificationDialog = document.querySelector("#verification-dialog");
            if (verificationDialog) {
                document.querySelector("#phone-number").textContent = phone;
                const notice = document.querySelector("#delivery-notice");
                notice.textContent =
                    "SMS не отправляется. Пароль выбран вами и не подтверждает принадлежность номера телефона.";
                notice.hidden = false;

                document.querySelector("#verification-form").hidden = false;
                if (!verificationDialog.open) {
                    verificationDialog.showModal();
                }
                document.querySelector("#verification-code").focus();
                document.querySelector("#verification-code").value = "";
                document.querySelector("#verification-load-message").textContent = "";
                document.querySelector("#verification-message").textContent = "";
                message.textContent = "";
            } else {
                window.location.href = "verify.html";
            }
        } catch (error) {
            message.textContent = error.message;
            button.disabled = false;
        }
    });

    loginForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const message = document.querySelector("#login-message");

        if (isGitHubPages) {
            message.textContent =
                "Для входа в аккаунт требуется отдельный сервер с API. GitHub Pages не запускает серверный код.";
            return;
        }

        const button = loginForm.querySelector("button[type='submit']");
        const formData = new FormData(loginForm);
        button.disabled = true;
        message.textContent = "Входим в аккаунт…";

        try {
            const phone = "+992" + String(formData.get("phone")).replace(/\D/g, "");
            await requestApi("/api/auth/login", {
                method: "POST",
                body: JSON.stringify({
                    phone,
                    pin: formData.get("pin"),
                }),
            });
            window.location.href = "welcome.html";
        } catch (error) {
            message.textContent = error.message;
            button.disabled = false;
        }
    });
}

const verificationForm = document.querySelector("#verification-form");

if (verificationForm) {
    const loadMessage = document.querySelector("#verification-load-message");
    const submitButton = document.querySelector("#verify-button");

    if (!registrationForm) {
        requestApi("/api/session")
            .then((session) => {
                if (!session.challengeStarted) {
                    if (window.location.pathname.endsWith("/verify.html")) {
                        window.location.replace("index.html");
                    }
                    return;
                }

                document.querySelector("#phone-number").textContent = session.phoneMasked;
                const notice = document.querySelector("#delivery-notice");
                notice.textContent =
                    "SMS не отправляется. Пароль выбран вами и не подтверждает принадлежность номера телефона.";
                notice.hidden = false;
                verificationForm.hidden = false;
                const verificationDialog = document.querySelector("#verification-dialog");
                if (verificationDialog && !verificationDialog.open) {
                    verificationDialog.showModal();
                }
                loadMessage.textContent = "";
            })
            .catch((error) => {
                loadMessage.textContent = error.message;
            });
    }

    verificationForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        submitButton.disabled = true;
        const message = document.querySelector("#verification-message");
        const code = new FormData(verificationForm).get("code").trim();
        message.textContent = "Проверяем пароль…";

        try {
            await requestApi("/api/registration/confirm", {
                method: "POST",
                body: JSON.stringify({ code }),
            });
            window.location.href = "welcome.html";
        } catch (error) {
            message.textContent = error.message;
            submitButton.disabled = false;
        }
    });

    const closeVerificationButton = document.querySelector("#close-verification");
    if (closeVerificationButton) {
        const verificationDialog = document.querySelector("#verification-dialog");
        closeVerificationButton.addEventListener("click", () => {
            verificationDialog.close();
        });
        verificationDialog.addEventListener("close", () => {
            registrationForm.querySelector("button[type='submit']").disabled = false;
        });
    }
}

const welcomeMessage = document.querySelector("#welcome-message");

if (welcomeMessage) {
    const starterBooks = [
        {
            title: "Белый Клык",
            authors: ["Джек Лондон"],
            year: 1906,
            coverUrl: null,
            description: "Роман о диком волке-собаке и его жизни среди людей.",
            source: "Локальная подборка",
            link: "https://www.gutenberg.org/ebooks/search/?query=White+Fang",
            downloadUrl: null,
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
        {
            title: "Приключения Алисы в Стране чудес",
            authors: ["Льюис Кэрролл"],
            year: 1865,
            coverUrl: null,
            description: "",
            source: "Project Gutenberg",
            link: "https://www.gutenberg.org/ebooks/11",
            downloadUrl: "https://www.gutenberg.org/ebooks/11.epub.images",
            readUrl: "https://www.gutenberg.org/files/11/11-8.txt",
        },
        {
            title: "Моби Дик",
            authors: ["Герман Мелвилл"],
            year: 1851,
            coverUrl: null,
            description: "",
            source: "Project Gutenberg",
            link: "https://www.gutenberg.org/ebooks/2701",
            downloadUrl: "https://www.gutenberg.org/ebooks/2701.epub.images",
            readUrl: "https://www.gutenberg.org/files/2701/2701-8.txt",
        },
        {
            title: "Приключения Шерлока Холмса",
            authors: ["Артур Конан Дойл"],
            year: 1892,
            coverUrl: null,
            description: "",
            source: "Project Gutenberg",
            link: "https://www.gutenberg.org/ebooks/1661",
            downloadUrl: "https://www.gutenberg.org/ebooks/1661.epub.images",
            readUrl: "https://www.gutenberg.org/files/1661/1661-8.txt",
        },
    ];
    const searchForm = document.querySelector("#book-search-form");
    const searchField = document.querySelector("#book-search");
    const resultsContainer = document.querySelector("#book-results");
    const bookStatus = document.querySelector("#book-status");
    const bookCount = document.querySelector("#book-count");
    let searchRequestId = 0;
    let savedBookKeys = new Set();

    function addBookText(parent, tagName, className, text) {
        const element = document.createElement(tagName);
        element.className = className;
        element.textContent = text;
        parent.append(element);
        return element;
    }

    function getSafeBookUrl(value) {
        if (typeof value !== "string") {
            return null;
        }

        try {
            const url = new URL(value);
            if (
                url.protocol === "https:"
                && ["www.gutenberg.org", "openlibrary.org", "books.google.com", "covers.openlibrary.org"].includes(url.hostname)
            ) {
                return url.href;
            }
        } catch {
            return null;
        }
        return null;
    }

    function getBookKey(book) {
        const authors = Array.isArray(book.authors)
            ? book.authors.filter((author) => typeof author === "string").join(",")
            : "";
        return `${book.title || ""}`.toLocaleLowerCase() + "|" + authors.toLocaleLowerCase();
    }

    async function openReader(book) {
        const dialog = document.querySelector("#reader-dialog");
        const status = document.querySelector("#reader-status");
        const text = document.querySelector("#reader-text");
        document.querySelector("#reader-title").textContent = book.title || "Чтение книги";
        text.textContent = "";
        status.textContent = "Загружаем текст…";
        if (!dialog.open) {
            dialog.showModal();
        }

        try {
            const readUrl = getSafeBookUrl(book.readUrl);
            if (!readUrl) {
                status.textContent = "Полнотекстовая версия этой книги пока недоступна.";
                return;
            }
            const result = await requestApi(`/api/books/read?url=${encodeURIComponent(readUrl)}`);
            status.textContent = "";
            text.textContent = result.content || "Текст книги не найден.";
        } catch (error) {
            status.textContent = error.message;
        }
    }

    document.querySelector("#close-reader").addEventListener("click", () => {
        document.querySelector("#reader-dialog").close();
    });

    function renderBooks(books) {
        resultsContainer.replaceChildren();

        for (const book of books) {
            const card = document.createElement("article");
            card.className = "book-card";
            const cover = document.createElement("div");
            cover.className = "book-cover";

            const coverUrl = getSafeBookUrl(book.coverUrl);
            if (coverUrl) {
                const image = document.createElement("img");
                image.src = coverUrl;
                image.alt = `Обложка книги «${book.title}»`;
                image.loading = "lazy";
                cover.append(image);
            } else {
                cover.setAttribute("aria-hidden", "true");
                cover.textContent = "К";
            }
            card.append(cover);

            const details = document.createElement("div");
            details.className = "book-details";
            addBookText(details, "h3", "book-title", book.title || "Без названия");
            const authors = Array.isArray(book.authors)
                ? book.authors.filter((author) => typeof author === "string").join(", ")
                : "";
            addBookText(details, "p", "book-author", authors || "Автор не указан");

            if (Number.isInteger(book.year)) {
                addBookText(details, "p", "book-subjects", String(book.year));
            }

            if (book.description) {
                addBookText(details, "p", "book-description", book.description);
            }

            const downloadUrl = getSafeBookUrl(book.downloadUrl);
            const readUrl = getSafeBookUrl(book.readUrl);

            if (readUrl) {
                const readButton = document.createElement("button");
                readButton.type = "button";
                readButton.className = "book-download";
                readButton.textContent = "Читать сейчас";
                readButton.addEventListener("click", () => openReader(book));
                details.append(readButton);
            }

            if (downloadUrl && book.source === "Project Gutenberg") {
                const downloadLink = document.createElement("a");
                downloadLink.className = "book-download";
                downloadLink.href = `/api/books/download?url=${encodeURIComponent(downloadUrl)}`;
                downloadLink.download = "";
                downloadLink.textContent = "Скачать EPUB";
                details.append(downloadLink);
            }

            addBookText(details, "p", "book-source", book.source || "Источник");
            const saveButton = document.createElement("button");
            const bookKey = getBookKey(book);
            saveButton.type = "button";
            saveButton.className = "book-save-button";
            saveButton.textContent = savedBookKeys.has(bookKey)
                ? "Удалить из сохранённых"
                : "Сохранить книгу";
            saveButton.addEventListener("click", async () => {
                saveButton.disabled = true;
                try {
                    if (savedBookKeys.has(bookKey)) {
                        const result = await requestApi("/api/books/saved", {
                            method: "DELETE",
                            body: JSON.stringify({ key: bookKey }),
                        });
                        savedBookKeys = new Set(result.books.map(getBookKey));
                    } else {
                        const result = await requestApi("/api/books/saved", {
                            method: "POST",
                            body: JSON.stringify({ book }),
                        });
                        savedBookKeys = new Set(result.books.map(getBookKey));
                    }
                    renderBooks(books);
                } catch (error) {
                    saveButton.disabled = false;
                    document.querySelector("#welcome-error").textContent = error.message;
                }
            });
            details.append(saveButton);
            card.append(details);
            resultsContainer.append(card);
        }
    }

    async function searchBooks(query = "") {
        const requestId = ++searchRequestId;
        bookStatus.textContent = "Ищем книги…";
        bookCount.textContent = "";
        const normalizedQuery = query.toLocaleLowerCase();
        const localBooks = starterBooks.filter((book) => {
            const searchableText = [
                book.title,
                ...book.authors,
            ].join(" ").toLocaleLowerCase();
            const queryVariants = [normalizedQuery];
            if (normalizedQuery.includes("джек лондон")) {
                queryVariants.push("jack london");
            }
            if (normalizedQuery.includes("jack london")) {
                queryVariants.push("джек лондон");
            }
            return !normalizedQuery || queryVariants.some((variant) => searchableText.includes(variant));
        });
        if (!query) {
            renderBooks(starterBooks);
            bookCount.textContent = `Подборка: ${starterBooks.length}`;
            bookStatus.textContent = "Введите название книги или автора для поиска по каталогам.";
            return;
        }

        try {
            const result = await requestApi(`/api/books/search?q=${encodeURIComponent(query)}`);
            if (requestId !== searchRequestId) {
                return;
            }

            const books = Array.isArray(result.books) ? result.books : [];
            renderBooks(books);
            bookCount.textContent = `Найдено: ${books.length}`;
            if (result.unavailableCatalogs?.length) {
                bookStatus.textContent =
                    `Часть каталогов недоступна (${result.unavailableCatalogs.join(", ")}). Показаны доступные результаты.`;
            } else {
                bookStatus.textContent = books.length
                    ? ""
                    : "Ничего не найдено. Попробуйте изменить запрос.";
            }
        } catch (error) {
            if (requestId !== searchRequestId) {
                return;
            }
            renderBooks(localBooks);
            bookCount.textContent = `Локальная подборка: ${localBooks.length}`;
            bookStatus.textContent =
                `${error.message} Показаны совпадения из локальной подборки.`;
        }
    }

    searchForm.addEventListener("submit", (event) => {
        event.preventDefault();
        searchBooks(searchField.value.trim());
    });

    const accountDialog = document.querySelector("#account-dialog");
    const openAccountButton = document.querySelector("#open-account");
    const closeAccountButton = document.querySelector("#close-account");
    const savedBookList = document.querySelector("#saved-book-list");
    const savedBookStatus = document.querySelector("#saved-book-status");
    const savedBookCount = document.querySelector("#saved-book-count");

    function renderSavedBooks(books) {
        savedBookList.replaceChildren();
        savedBookCount.textContent = String(books.length);
        savedBookStatus.textContent = books.length
            ? ""
            : "Вы ещё не сохранили ни одной книги.";

        for (const book of books) {
            const card = document.createElement("article");
            card.className = "saved-book-card";
            addBookText(card, "h4", "", book.title || "Без названия");
            const authors = Array.isArray(book.authors)
                ? book.authors.join(", ")
                : "";
            addBookText(card, "p", "", authors || "Автор не указан");

            const actions = document.createElement("div");
            actions.className = "saved-book-actions";
            if (getSafeBookUrl(book.readUrl)) {
                const readButton = document.createElement("button");
                readButton.type = "button";
                readButton.textContent = "Читать";
                readButton.addEventListener("click", () => openReader(book));
                actions.append(readButton);
            }
            const savedDownloadUrl = getSafeBookUrl(book.downloadUrl);
            if (savedDownloadUrl && book.source === "Project Gutenberg") {
                const downloadLink = document.createElement("a");
                downloadLink.href = `/api/books/download?url=${encodeURIComponent(savedDownloadUrl)}`;
                downloadLink.textContent = "Скачать";
                actions.append(downloadLink);
            }

            const removeButton = document.createElement("button");
            removeButton.type = "button";
            removeButton.textContent = "Удалить";
            removeButton.addEventListener("click", async () => {
                removeButton.disabled = true;
                try {
                    const result = await requestApi("/api/books/saved", {
                        method: "DELETE",
                        body: JSON.stringify({ key: getBookKey(book) }),
                    });
                    savedBookKeys = new Set(result.books.map(getBookKey));
                    renderSavedBooks(result.books);
                    renderBooks(starterBooks);
                } catch (error) {
                    removeButton.disabled = false;
                    savedBookStatus.textContent = error.message;
                }
            });
            actions.append(removeButton);
            card.append(actions);
            savedBookList.append(card);
        }
    }

    async function openAccount() {
        savedBookStatus.textContent = "Загружаем сохранённые книги…";
        if (!accountDialog.open) {
            accountDialog.showModal();
        }
        try {
            const result = await requestApi("/api/books/saved");
            const books = Array.isArray(result.books) ? result.books : [];
            savedBookKeys = new Set(books.map(getBookKey));
            renderBooks(starterBooks);
            renderSavedBooks(books);
        } catch (error) {
            savedBookStatus.textContent = error.message;
        }
    }

    openAccountButton.addEventListener("click", openAccount);
    closeAccountButton.addEventListener("click", () => accountDialog.close());

    requestApi("/api/session")
        .then((session) => {
            if (!session.registrationConfirmed) {
                window.location.replace("index.html");
                return;
            }

            welcomeMessage.textContent = session.name
                ? `${session.name}, регистрация завершена. Номер телефона не проверялся. Ищите и открывайте книги.`
                : "Регистрация завершена. Номер телефона не проверялся. Ищите книги по названию или автору.";
            document.querySelector("#account-name").textContent = session.name
                ? `Имя: ${session.name}`
                : "Имя не указано";
            document.querySelector("#account-phone").textContent = session.phoneMasked
                ? `Телефон: ${session.phoneMasked}`
                : "";
            requestApi("/api/books/saved")
                .then((result) => {
                    const books = Array.isArray(result.books) ? result.books : [];
                    savedBookKeys = new Set(books.map(getBookKey));
                    renderBooks(starterBooks);
                })
                .catch(() => {});
            renderBooks(starterBooks);
            bookCount.textContent = `Подборка: ${starterBooks.length}`;
            bookStatus.textContent = "Введите название книги или автора для поиска по каталогам.";
        })
        .catch((error) => {
            welcomeMessage.textContent = "Чтобы открыть библиотеку, завершите регистрацию.";
            document.querySelector("#welcome-error").textContent = error.message;
        });
}
