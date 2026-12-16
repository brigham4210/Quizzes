document.addEventListener("DOMContentLoaded", () => {
    const STORAGE_KEY = "uscis-flashcards-v1";
    const $ = (id) => document.getElementById(id);

    const el = {
        card: $("flip-card"),
        stage: document.querySelector(".card-stage"),
        back: document.querySelector(".card-back"),
        question: $("question-text"),
        questionEcho: $("question-echo"),
        answers: $("answer-list"),
        cardNumber: $("card-number"),
        position: $("card-position"),
        score: $("score-display"),
        progress: $("progress-fill"),
        starredCount: $("starred-count"),
        empty: $("empty-msg"),
        star: $("star-btn"),
        prev: $("prev-btn"),
        next: $("next-btn"),
        flip: $("flip-btn"),
        shuffle: $("shuffle-btn"),
        deck: $("deck-select"),
        fontDown: $("font-down-btn"),
        fontUp: $("font-up-btn"),
        align: $("align-toggle-btn"),
        theme: $("theme-btn"),
        help: $("help-btn"),
        helpDialog: $("help-dialog"),
        reset: $("reset-btn"),
        jumpForm: $("jump-form"),
        jumpInput: $("jump-input"),
        quizPanel: $("quiz-panel"),
        got: $("got-btn"),
        missed: $("missed-btn"),
        typePanel: $("type-panel"),
        typeForm: $("type-form"),
        typeInput: $("type-input"),
        typeSubmit: $("type-submit"),
        typeFeedback: $("type-feedback"),
        modeBtns: document.querySelectorAll(".seg-btn"),
        controls: document.querySelector(".controls"),
    };

    /* ---------- State ---------- */

    let cards = [];            // [{id, num, question, answers}]
    const byId = new Map();

    const defaults = {
        mode: "study",          // study | quiz | type
        deck: "all",            // all | starred | missed
        shuffled: false,
        order: null,            // array of ids when shuffled
        currentId: null,
        starred: [],
        results: {},            // id -> "got" | "missed"
        fontScale: 1,
        align: "left",
        theme: null,            // null = follow system
    };

    let state = { ...defaults };
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
        state = { ...defaults, ...saved };
    } catch (e) {
        console.warn("Could not read saved progress", e);
    }
    let starred = new Set(state.starred);
    let typeChecked = false;   // type mode: has the current answer been checked?

    const save = () => {
        state.starred = [...starred];
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch (e) {
            /* storage full or disabled: keep working without saving */
        }
    };

    /* ---------- Deck / view ---------- */

    const orderedIds = () => {
        if (state.shuffled && Array.isArray(state.order) && state.order.length === cards.length) {
            return state.order.filter((id) => byId.has(id));
        }
        return cards.map((c) => c.id);
    };

    const viewIds = () => {
        const ids = orderedIds();
        if (state.deck === "starred") return ids.filter((id) => starred.has(id));
        if (state.deck === "missed") return ids.filter((id) => state.results[id] === "missed");
        return ids;
    };

    // Index of the current card in the view; fixes up currentId if it fell out of the view.
    let lastIndex = 0;
    const currentIndex = (view) => {
        if (!view.length) return -1;
        let idx = view.indexOf(state.currentId);
        if (idx === -1) {
            idx = Math.min(lastIndex, view.length - 1);
            state.currentId = view[idx];
        }
        lastIndex = idx;
        return idx;
    };

    /* ---------- Answer checking ---------- */

    const ARTICLES = new Set(["the", "a", "an", "of", "to"]);
    const normalize = (s) =>
        s
            .toLowerCase()
            .replace(/[’']/g, "")
            .replace(/&/g, " and ")
            .replace(/u\.s\.?/g, "us")
            .replace(/[^a-z0-9 ]+/g, " ")
            .split(/\s+/)
            .filter((w) => w && !ARTICLES.has(w))
            .join(" ");

    // Build the accepted spellings of one answer, e.g. "Four (4) years" -> "four years", "4 years".
    const variants = (answer) => {
        const base = answer.replace(/\[[^\]]*\]?/g, "").trim(); // drop bracketed notes
        const out = new Set([
            base,
            base.replace(/\([^)]*\)/g, " "),                      // without parentheticals
            base.replace(/[()]/g, " "),                           // parentheticals kept as words
            base.replace(/\b[\w-]+\s*\((\d+)\)/g, "$1"),          // number words -> digits
        ]);
        return [...out].map(normalize).filter(Boolean);
    };

    const editDistance = (a, b) => {
        if (Math.abs(a.length - b.length) > 2) return 3;
        const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
        for (let i = 1; i <= a.length; i += 1) {
            let prev = dp[0];
            dp[0] = i;
            for (let j = 1; j <= b.length; j += 1) {
                const tmp = dp[j];
                dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
                prev = tmp;
            }
        }
        return dp[b.length];
    };

    const matches = (input, variant) => {
        if (input === variant) return true;
        const allowed = variant.length >= 10 ? 2 : variant.length >= 5 ? 1 : 0;
        if (allowed && editDistance(input, variant) <= allowed) return true;
        // Typed extra words around the answer ("he was the first president").
        if (variant.length >= 3 && ` ${input} `.includes(` ${variant} `)) return true;
        // Typed a shorter but meaningful part ("constitution" for "us constitution").
        const iw = input.split(" ");
        const vw = variant.split(" ");
        if (input.length >= 4 && iw.length >= Math.ceil(vw.length / 2) && ` ${variant} `.includes(` ${input} `)) {
            return true;
        }
        return false;
    };

    const isOpenAnswer = (card) => card.answers.some((a) => /answers will vary/i.test(a));

    // Returns indexes of the answers that the typed text matches.
    const checkAnswer = (card, text) => {
        const input = normalize(text);
        if (!input) return [];
        const hits = [];
        card.answers.forEach((answer, i) => {
            if (variants(answer).some((v) => matches(input, v))) hits.push(i);
        });
        return hits;
    };

    /* ---------- Rendering ---------- */

    const setFlipped = (on) => {
        el.card.classList.toggle("is-flipped", on);
        el.back.setAttribute("aria-hidden", String(!on));
        el.card.querySelector(".card-front").setAttribute("aria-hidden", String(on));
    };

    const renderAnswers = (card, hits = []) => {
        el.answers.innerHTML = "";
        card.answers.forEach((answer, i) => {
            const li = document.createElement("li");
            li.textContent = answer;
            if (hits.includes(i)) li.classList.add("match");
            el.answers.appendChild(li);
        });
    };

    const renderScore = () => {
        const values = Object.values(state.results);
        const got = values.filter((v) => v === "got").length;
        const missed = values.length - got;
        if (state.mode === "study") {
            el.score.textContent = starred.size ? `★ ${starred.size} starred` : "";
            return;
        }
        el.score.innerHTML = "";
        const g = document.createElement("span");
        g.className = "g";
        g.textContent = `✓ ${got}`;
        const m = document.createElement("span");
        m.className = "m";
        m.textContent = `✗ ${missed}`;
        el.score.append(g, "  ", m, `  · ${values.length}/${cards.length} done`);
    };

    const render = () => {
        // Mode UI
        el.modeBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === state.mode)));
        el.quizPanel.hidden = state.mode !== "quiz";
        el.typePanel.hidden = state.mode !== "type";
        el.deck.value = state.deck;
        el.shuffle.setAttribute("aria-pressed", String(state.shuffled));
        el.shuffle.textContent = state.shuffled ? "Shuffled" : "Shuffle";
        el.starredCount.textContent = `${starred.size} starred`;
        el.deck.options[1].textContent = `Starred only (${starred.size})`;
        const missedCount = Object.values(state.results).filter((v) => v === "missed").length;
        el.deck.options[2].textContent = `Missed only (${missedCount})`;
        renderScore();

        const view = viewIds();
        const idx = currentIndex(view);
        const hasCards = idx !== -1;

        el.card.hidden = !hasCards;
        el.empty.hidden = hasCards;
        [el.prev, el.next, el.flip, el.got, el.missed, el.typeInput, el.typeSubmit].forEach((b) => {
            b.disabled = !hasCards;
        });

        if (!hasCards) {
            el.position.textContent = "No cards";
            el.progress.style.width = "0";
            el.empty.textContent = !cards.length
                ? "Could not load the flash cards."
                : state.deck === "starred"
                    ? "No starred cards yet. Tap ☆ on a card to star it."
                    : "No missed cards. Nice work! Use Quiz or Type mode to find the ones you miss.";
            el.typeFeedback.textContent = "";
            save();
            return;
        }

        const card = byId.get(state.currentId);
        el.question.textContent = card.question;
        el.questionEcho.textContent = card.question;
        el.cardNumber.textContent = `#${card.num}`;
        renderAnswers(card);
        el.back.classList.remove("result-correct", "result-wrong");

        const isStarred = starred.has(card.id);
        el.star.textContent = isStarred ? "★" : "☆";
        el.star.setAttribute("aria-pressed", String(isStarred));
        el.star.setAttribute("aria-label", isStarred ? "Unstar this card" : "Star this card");

        el.position.textContent = `${idx + 1} of ${view.length}${state.deck !== "all" ? ` (${state.deck})` : ""}`;
        el.progress.style.width = `${((idx + 1) / view.length) * 100}%`;
        el.jumpInput.value = String(card.num);
        el.jumpInput.max = String(cards.length);

        save();
    };

    const applyDisplay = () => {
        document.documentElement.style.setProperty("--font-scale", String(state.fontScale));
        el.stage.classList.toggle("align-center", state.align === "center");
        el.align.textContent = state.align === "center" ? "↔" : "⇤";
        el.align.title = state.align === "center" ? "Text: centered" : "Text: left";
        if (state.theme) {
            document.documentElement.dataset.theme = state.theme;
        } else {
            delete document.documentElement.dataset.theme;
        }
        el.theme.textContent = effectiveTheme() === "dark" ? "☀" : "☾";
        el.theme.title = effectiveTheme() === "dark" ? "Switch to light mode" : "Switch to dark mode";
    };

    const effectiveTheme = () =>
        state.theme || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

    /* ---------- Actions ---------- */

    const resetCardState = () => {
        setFlipped(false);
        typeChecked = false;
        el.typeInput.value = "";
        el.typeFeedback.textContent = "";
        el.typeFeedback.className = "type-feedback";
    };

    const animate = (dir) => {
        el.card.classList.remove("slide-left", "slide-right");
        void el.card.offsetWidth; // restart animation
        el.card.classList.add(dir > 0 ? "slide-left" : "slide-right");
    };

    const go = (step) => {
        const view = viewIds();
        if (!view.length) return;
        const idx = currentIndex(view);
        const nextIdx = (idx + step + view.length) % view.length;
        state.currentId = view[nextIdx];
        lastIndex = nextIdx;
        resetCardState();
        animate(step);
        render();
        if (state.mode === "type" && !isTouch()) el.typeInput.focus();
    };

    const flip = () => {
        if (el.card.hidden) return;
        setFlipped(!el.card.classList.contains("is-flipped"));
    };

    const toggleStar = () => {
        const id = state.currentId;
        if (!id || el.card.hidden) return;
        if (starred.has(id)) starred.delete(id);
        else starred.add(id);
        const wasFlipped = el.card.classList.contains("is-flipped");
        render();
        setFlipped(wasFlipped);
    };

    const grade = (result) => {
        const id = state.currentId;
        if (!id || el.card.hidden) return;
        const view = viewIds();
        const idx = view.indexOf(id);
        state.results[id] = result;
        // In the "missed" deck a card you now got leaves the deck, so the next card slides into its place.
        const leavesDeck = state.deck === "missed" && result === "got";
        const nextView = viewIds();
        if (!nextView.length) {
            resetCardState();
            render();
            return;
        }
        const nextIdx = leavesDeck ? idx % nextView.length : (idx + 1) % nextView.length;
        state.currentId = nextView[nextIdx];
        lastIndex = nextIdx;
        resetCardState();
        animate(1);
        render();
    };

    const shuffleIds = () => {
        const ids = cards.map((c) => c.id);
        for (let i = ids.length - 1; i > 0; i -= 1) {
            const j = Math.floor(Math.random() * (i + 1));
            [ids[i], ids[j]] = [ids[j], ids[i]];
        }
        return ids;
    };

    const toggleShuffle = () => {
        state.shuffled = !state.shuffled;
        state.order = state.shuffled ? shuffleIds() : null;
        const view = viewIds();
        state.currentId = view[0] || null;
        lastIndex = 0;
        resetCardState();
        render();
    };

    const setMode = (mode) => {
        state.mode = mode;
        resetCardState();
        render();
        if (mode === "type" && !isTouch()) el.typeInput.focus();
    };

    const setDeck = (deck) => {
        state.deck = deck;
        lastIndex = 0;
        resetCardState();
        render();
    };

    const jump = () => {
        const n = Number.parseInt(el.jumpInput.value, 10);
        const card = cards.find((c) => c.num === n);
        if (!card) {
            render();
            return;
        }
        if (!viewIds().includes(card.id)) state.deck = "all";
        state.currentId = card.id;
        resetCardState();
        render();
        el.jumpInput.blur();
    };

    const submitTyped = () => {
        if (el.card.hidden) return;
        if (typeChecked) {
            go(1);
            return;
        }
        const card = byId.get(state.currentId);
        const text = el.typeInput.value.trim();
        if (!text) {
            el.typeFeedback.textContent = "Type an answer first, or press Flip to see it.";
            el.typeFeedback.className = "type-feedback";
            return;
        }
        typeChecked = true;
        setFlipped(true);

        if (isOpenAnswer(card)) {
            el.typeFeedback.textContent = "This answer depends on where you live. Mark yourself:";
            el.typeFeedback.className = "type-feedback";
            el.quizPanel.hidden = false;
            return;
        }

        const hits = checkAnswer(card, text);
        renderAnswers(card, hits);
        const ok = hits.length > 0;
        el.back.classList.toggle("result-correct", ok);
        el.back.classList.toggle("result-wrong", !ok);
        el.typeFeedback.textContent = ok ? "✓ Correct! Press Enter for the next card." : "✗ Not quite. Press Enter for the next card.";
        el.typeFeedback.className = `type-feedback ${ok ? "ok" : "bad"}`;
        state.results[card.id] = ok ? "got" : "missed";
        renderScore();
        save();
    };

    /* ---------- Events ---------- */

    const isTouch = () => window.matchMedia("(pointer: coarse)").matches;

    // Tap to flip, swipe to change cards.
    let startX = 0;
    let startY = 0;
    let swiped = false;
    el.card.addEventListener("pointerdown", (e) => {
        startX = e.clientX;
        startY = e.clientY;
        swiped = false;
    });
    el.card.addEventListener("pointerup", (e) => {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
            swiped = true;
            go(dx < 0 ? 1 : -1);
        }
    });
    el.card.addEventListener("click", () => {
        if (swiped) {
            swiped = false;
            return;
        }
        flip();
    });
    el.card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && e.target === el.card) {
            e.preventDefault();
            flip();
        }
    });

    el.star.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleStar();
    });
    el.star.addEventListener("pointerup", (e) => e.stopPropagation());

    el.prev.addEventListener("click", () => go(-1));
    el.next.addEventListener("click", () => go(1));
    el.flip.addEventListener("click", flip);
    el.shuffle.addEventListener("click", toggleShuffle);
    el.deck.addEventListener("change", () => setDeck(el.deck.value));
    el.modeBtns.forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
    el.got.addEventListener("click", () => grade("got"));
    el.missed.addEventListener("click", () => grade("missed"));

    el.typeForm.addEventListener("submit", (e) => {
        e.preventDefault();
        submitTyped();
    });
    el.jumpForm.addEventListener("submit", (e) => {
        e.preventDefault();
        jump();
    });

    el.fontUp.addEventListener("click", () => {
        state.fontScale = Math.min(1.6, +(state.fontScale + 0.1).toFixed(2));
        applyDisplay();
        save();
    });
    el.fontDown.addEventListener("click", () => {
        state.fontScale = Math.max(0.7, +(state.fontScale - 0.1).toFixed(2));
        applyDisplay();
        save();
    });
    el.align.addEventListener("click", () => {
        state.align = state.align === "center" ? "left" : "center";
        applyDisplay();
        save();
    });
    el.theme.addEventListener("click", () => {
        state.theme = effectiveTheme() === "dark" ? "light" : "dark";
        applyDisplay();
        save();
    });
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyDisplay);

    el.help.addEventListener("click", () => el.helpDialog.showModal());

    el.reset.addEventListener("click", () => {
        if (!window.confirm("Clear all quiz scores (✓ and ✗)? Your starred cards are kept.")) return;
        state.results = {};
        if (state.deck === "missed") state.deck = "all";
        resetCardState();
        render();
    });

    window.addEventListener("keydown", (e) => {
        if (el.helpDialog.open || e.metaKey || e.ctrlKey || e.altKey) return;
        const tag = e.target.tagName;
        if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") {
            if (e.key === "Escape") e.target.blur();
            return;
        }
        const key = e.key.toLowerCase();
        if (key === "arrowright") go(1);
        else if (key === "arrowleft") go(-1);
        else if (key === " " || key === "f") {
            e.preventDefault();
            flip();
        } else if (key === "s") toggleStar();
        else if (key === "?") el.helpDialog.showModal();
        else if (!el.quizPanel.hidden && key === "1") grade("missed");
        else if (!el.quizPanel.hidden && key === "2") grade("got");
        else if (state.mode === "type" && key === "enter" && typeChecked) go(1);
        else return;
        // Keep focus off buttons so Space doesn't also "click" them next time.
        if (tag === "BUTTON" && e.target !== el.card) e.target.blur();
    });

    /* ---------- Load ---------- */

    const loadCards = (raw) => {
        cards = Object.entries(raw)
            .map(([id, item]) => ({
                id,
                num: Number.parseInt(id, 10),
                question: item.Q,
                answers: Array.isArray(item.A) ? item.A : [],
            }))
            .sort((a, b) => a.num - b.num);
        byId.clear();
        cards.forEach((c) => byId.set(c.id, c));
        // Drop saved data for cards that no longer exist.
        starred = new Set([...starred].filter((id) => byId.has(id)));
        Object.keys(state.results).forEach((id) => {
            if (!byId.has(id)) delete state.results[id];
        });
        if (state.shuffled && (!Array.isArray(state.order) || state.order.length !== cards.length)) {
            state.order = shuffleIds();
        }
        if (!byId.has(state.currentId)) state.currentId = cards[0] ? cards[0].id : null;
    };

    const init = async () => {
        applyDisplay();
        try {
            if (window.QUIZZES_DATA && typeof window.QUIZZES_DATA === "object") {
                loadCards(window.QUIZZES_DATA);
            } else {
                const res = await fetch("quizzes.json", { cache: "no-store" });
                if (!res.ok) throw new Error(`Could not load quizzes.json (status ${res.status})`);
                loadCards(await res.json());
            }
        } catch (err) {
            console.error(err);
            cards = [];
        }
        render();
    };

    init();
});
