/* Cuic的站点 — 档案式导航、整屏作品展示、站内阅读与检索 */
(() => {
  "use strict";

  document.documentElement.classList.add("js");
  const DATA = window.SITE;
  if (!DATA || !Array.isArray(DATA.entries)) return;

  const $ = (id) => document.getElementById(id);
  const view = $("view");
  const entries = DATA.entries.slice().sort((a, b) => b.date.localeCompare(a.date));
  const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pad = (n) => String(n).padStart(2, "0");
  const esc = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
  const formatDate = (date) => String(date).replaceAll("-", ".");
  const byId = (id) => entries.find((entry) => entry.id === id);

  let currentView = "home";
  let slideIndex = 0;
  let slideBusy = false;
  let slideTimer = null;
  let transitionBusy = false;
  let revealObserver = null;
  let archiveTag = "全部";
  let previousFocus = null;

  /* ---------- 主题 ---------- */
  const THEME_KEY = "cuic:theme";
  function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#131818" : "#e9dfcf";
    $("themeToggle").setAttribute("aria-label", theme === "dark" ? "切换为浅色主题" : "切换为深色主题");
    try { localStorage.setItem(THEME_KEY, theme); } catch (error) { /* 存储不可用时使用当前主题 */ }
  }
  let savedTheme = "dark";
  try { savedTheme = localStorage.getItem(THEME_KEY) || "dark"; } catch (error) { /* 默认深色 */ }
  setTheme(savedTheme === "light" ? "light" : "dark");
  $("themeToggle").addEventListener("click", () => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  });

  /* ---------- 音乐唱片 ---------- */
  const music = $("siteMusic");
  const musicToggle = $("musicToggle");
  const musicHint = $("musicHint");
  const musicSource = DATA.music && DATA.music.src ? DATA.music.src : "";
  const musicTitle = DATA.music && DATA.music.title ? DATA.music.title : musicSource;
  const musicArtist = DATA.music && DATA.music.artist ? DATA.music.artist : "";
  const musicLicense = DATA.music && DATA.music.license ? DATA.music.license : "";
  const musicCredit = [musicArtist, musicLicense].filter(Boolean).join(" · ");
  let musicHintTimer = null;
  let musicAnnounced = false;
  if (musicSource) music.src = musicSource;
  music.volume = 0.55;

  function setMusicState(playing) {
    musicToggle.classList.toggle("is-playing", playing);
    musicToggle.setAttribute("aria-pressed", String(playing));
    const label = playing ? "关闭音乐" : "播放音乐";
    musicToggle.setAttribute("aria-label", label);
    musicToggle.dataset.label = label;
    musicToggle.title = playing && musicCredit ? musicTitle + " — " + musicCredit : label;
  }

  function showMusicHint(message) {
    clearTimeout(musicHintTimer);
    musicHint.textContent = message;
    musicHint.classList.add("is-visible");
    musicHintTimer = setTimeout(() => musicHint.classList.remove("is-visible"), 3200);
  }

  musicToggle.addEventListener("click", async () => {
    if (!music.getAttribute("src")) {
      showMusicHint("请在 content.js 中配置音乐文件路径");
      return;
    }
    if (!music.paused) {
      music.pause();
      return;
    }
    try {
      await music.play();
    } catch (error) {
      setMusicState(false);
      showMusicHint("音乐暂不可用，请检查 " + musicSource);
    }
  });
  music.addEventListener("playing", () => {
    setMusicState(true);
    if (!musicAnnounced) {
      musicAnnounced = true;
      showMusicHint([ "正在播放：" + musicTitle, musicCredit ].filter(Boolean).join(" · "));
    }
  });
  music.addEventListener("pause", () => setMusicState(false));
  music.addEventListener("error", () => {
    setMusicState(false);
    showMusicHint("音乐暂不可用，请检查 " + musicSource);
  });

  /* ---------- 导航外壳 ---------- */
  const navMarkup = () => DATA.nav.map((item) =>
    '<button class="nav-item" type="button" data-nav="' + esc(item.id) + '">' +
      '<span class="nav-item__cn">' + esc(item.label) + '</span>' +
      '<span class="nav-item__en">' + esc(item.en) + '</span>' +
    '</button>'
  ).join("");
  $("mainNav").innerHTML = navMarkup();
  $("mobileNav").innerHTML = navMarkup();

  function updateNav() {
    document.querySelectorAll("[data-nav]").forEach((button) => {
      const active = button.dataset.nav === currentView;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  }

  function closeMenu() {
    $("mobileMenu").hidden = true;
    $("menuScrim").hidden = true;
    $("menuToggle").setAttribute("aria-expanded", "false");
    $("menuToggle").classList.remove("is-open");
    document.body.classList.remove("menu-open");
  }
  $("menuToggle").addEventListener("click", () => {
    const open = $("mobileMenu").hidden;
    $("mobileMenu").hidden = !open;
    $("menuScrim").hidden = !open;
    $("menuToggle").setAttribute("aria-expanded", String(open));
    $("menuToggle").classList.toggle("is-open", open);
    document.body.classList.toggle("menu-open", open);
  });
  $("menuScrim").addEventListener("click", closeMenu);

  /* ---------- 转场与显现 ---------- */
  function observeReveals() {
    const items = view.querySelectorAll(".reveal:not(.is-visible)");
    if (!items.length) return;
    if (!("IntersectionObserver" in window) || reduceMotion()) {
      items.forEach((item) => item.classList.add("is-visible"));
      return;
    }
    if (revealObserver) revealObserver.disconnect();
    revealObserver = new IntersectionObserver((observations) => {
      observations.forEach((observation) => {
        if (observation.isIntersecting) {
          observation.target.classList.add("is-visible");
          revealObserver.unobserve(observation.target);
        }
      });
    }, { threshold: 0.08, rootMargin: "0px 0px -24px" });
    items.forEach((item) => revealObserver.observe(item));
  }

  function transition(render) {
    if (transitionBusy || reduceMotion()) { render(); return; }
    transitionBusy = true;
    $("pageCurtain").classList.add("is-active");
    setTimeout(() => {
      render();
      window.scrollTo({ top: 0, behavior: "instant" });
      requestAnimationFrame(() => {
        $("pageCurtain").classList.remove("is-active");
        setTimeout(() => { transitionBusy = false; }, 320);
      });
    }, 230);
  }

  function navigate(next, push = true) {
    if (!DATA.nav.some((item) => item.id === next)) next = "home";
    closeMenu();
    closeSearch();
    transition(() => {
      currentView = next;
      if (next === "works") slideIndex = 0;
      if (next === "archive") archiveTag = "全部";
      render();
      updateNav();
    });
    if (push) {
      try { history.pushState({ view: next }, "", "#/" + next); } catch (error) { /* 本地文件模式 */ }
    }
  }

  /* ---------- 首页 ---------- */
  function renderHome() {
    const featured = entries[0];
    const second = entries[1];
    view.innerHTML =
      '<section class="hero">' +
        '<div class="hero__copy">' +
          '<p class="kicker hero__kicker reveal"><span></span>A PERSONAL ARCHIVE · ' + esc(DATA.site.edition) + '</p>' +
          '<h1 class="wordmark reveal" aria-label="Cuic的站点">' +
            '<span class="wordmark__latin">CUIC</span>' +
            '<span class="wordmark__cn"><i></i><b>的站点</b><i></i></span>' +
            '<span class="wordmark__en">THE LITTLE STATION</span>' +
          '</h1>' +
          '<p class="hero__lead reveal">把喜欢的东西，留在这里。<br><span>作品、实验与记录，一座不断生长的个人档案室。</span></p>' +
          '<div class="hero__actions reveal">' +
            '<button class="text-link text-link--solid" type="button" data-nav="works"><span>浏览作品</span><b>→</b></button>' +
            '<button class="text-link" type="button" data-nav="archive"><span>查阅档案</span><b>↓</b></button>' +
          '</div>' +
        '</div>' +
        '<div class="hero__visual reveal" aria-label="最新收录作品">' +
          '<span class="hero__year" aria-hidden="true">1999</span>' +
          '<button class="specimen" type="button" data-open="' + esc(featured.id) + '" aria-label="打开作品：' + esc(featured.title) + '">' +
            '<span class="specimen__top"><span>SPECIMEN / ' + pad(entries.length) + '</span><span>最新收录</span></span>' +
            '<span class="specimen__image"><img src="' + esc(featured.image) + '" alt="' + esc(featured.alt) + '" fetchpriority="high"></span>' +
            '<span class="specimen__bottom"><span>' + esc(featured.title) + '</span><span>' + esc(featured.subtitle) + '</span></span>' +
            '<span class="specimen__stamp" aria-hidden="true">CUIC<br>ARCHIVE</span>' +
          '</button>' +
          '<span class="hero__caption">FIG. 01 — ' + esc(featured.category) + ' / ' + esc(formatDate(featured.date)) + '</span>' +
        '</div>' +
        '<div class="hero__foot reveal">' +
          '<span>EST. ' + esc(DATA.site.established) + '</span>' +
          '<span class="hero__foot-line"></span>' +
          '<span>循着记录，回到那些值得留存的时刻。</span>' +
          '<span class="hero__scroll">SCROLL <i></i></span>' +
        '</div>' +
      '</section>' +
      '<section class="selected section-shell" aria-labelledby="selectedTitle">' +
        '<div class="section-heading reveal">' +
          '<div><p class="kicker">SELECTED WORKS</p><h2 id="selectedTitle">收录作品</h2></div>' +
          '<button class="text-link" type="button" data-nav="works"><span>全部作品</span><b>→</b></button>' +
        '</div>' +
        '<div class="selected-list">' + entries.map((entry, index) =>
          '<button class="selected-row reveal" type="button" data-open="' + esc(entry.id) + '">' +
            '<span class="selected-row__no">' + pad(index + 1) + '</span>' +
            '<span class="selected-row__thumb"><img src="' + esc(entry.image) + '" alt="" loading="lazy"></span>' +
            '<span class="selected-row__title"><b>' + esc(entry.title) + '</b><small>' + esc(entry.subtitle) + '</small></span>' +
            '<span class="selected-row__category">' + esc(entry.category) + '</span>' +
            '<span class="selected-row__date">' + esc(formatDate(entry.date)) + '</span>' +
            '<span class="selected-row__arrow">→</span>' +
          '</button>'
        ).join("") + '</div>' +
      '</section>' +
      '<section class="home-note section-shell reveal">' +
        '<p class="kicker">A NOTE FROM CUIC</p>' +
        '<blockquote>“记录不必宏大。<br>那些认真做过的事，本身就值得被收藏。”</blockquote>' +
        (second ? '<button class="text-link" type="button" data-open="' + esc(second.id) + '"><span>继续翻阅：' + esc(second.title) + '</span><b>→</b></button>' : '') +
      '</section>';
  }

  /* ---------- 作品：整屏展示 ---------- */
  function renderWorks() {
    const slides = entries.map((entry, index) => {
      const active = index === slideIndex;
      return '<section class="work-slide' + (active ? ' is-active' : '') + '" data-slide="' + index + '" aria-hidden="' + (!active) + '">' +
        '<div class="work-slide__copy">' +
          '<p class="work-slide__no reveal">WORK / ' + pad(index + 1) + ' <span>—</span> ' + pad(entries.length) + '</p>' +
          '<p class="kicker reveal">' + esc(entry.category) + '</p>' +
          '<h1 class="work-slide__title reveal">' + esc(entry.title) + '</h1>' +
          '<p class="work-slide__subtitle reveal">' + esc(entry.subtitle) + '</p>' +
          '<p class="work-slide__desc reveal">' + esc(entry.summary) + '</p>' +
          '<div class="work-slide__actions reveal">' +
            '<button class="text-link text-link--solid" type="button" data-open="' + esc(entry.id) + '"><span>进入作品</span><b>↗</b></button>' +
            '<button class="text-link" type="button" data-nav="archive"><span>查看档案</span><b>→</b></button>' +
          '</div>' +
        '</div>' +
        '<button class="work-slide__visual reveal" type="button" data-next aria-label="下一件作品">' +
          '<span class="work-slide__image"><img src="' + esc(entry.image) + '" alt="' + esc(entry.alt) + '" loading="' + (index === 0 ? 'eager' : 'lazy') + '"></span>' +
          '<span class="work-slide__caption">FIG. ' + pad(index + 1) + ' — ' + esc(entry.category) + ' / ' + esc(formatDate(entry.date)) + '</span>' +
          '<span class="work-slide__next">NEXT <b>→</b></span>' +
        '</button>' +
      '</section>';
    }).join("");

    view.innerHTML = '<section class="works" aria-label="作品展示">' + slides +
      '<div class="works__controls">' +
        '<div class="works__progress" role="tablist" aria-label="选择作品">' + entries.map((entry, index) =>
          '<button class="works__dot' + (index === slideIndex ? ' is-active' : '') + '" type="button" role="tab" aria-selected="' + (index === slideIndex) + '" data-slide-go="' + index + '" aria-label="第 ' + (index + 1) + ' 件：' + esc(entry.title) + '"><span></span></button>'
        ).join("") + '</div>' +
        '<span class="works__count">' + pad(slideIndex + 1) + ' / ' + pad(entries.length) + '</span>' +
        '<div class="works__arrows">' +
          '<button type="button" data-prev aria-label="上一件作品">←</button>' +
          '<button type="button" data-next aria-label="下一件作品">→</button>' +
        '</div>' +
      '</div>' +
    '</section>';
  }

  function updateSlides() {
    const slides = view.querySelectorAll(".work-slide");
    slides.forEach((slide, index) => {
      const active = index === slideIndex;
      slide.classList.toggle("is-active", active);
      slide.setAttribute("aria-hidden", String(!active));
    });
    view.querySelectorAll(".works__dot").forEach((dot, index) => {
      dot.classList.toggle("is-active", index === slideIndex);
      dot.setAttribute("aria-selected", String(index === slideIndex));
    });
    const count = view.querySelector(".works__count");
    if (count) count.textContent = pad(slideIndex + 1) + " / " + pad(entries.length);
  }

  function goSlide(index, direction) {
    if (currentView !== "works" || slideBusy || index === slideIndex || index < 0 || index >= entries.length) return;
    if (reduceMotion()) { slideIndex = index; updateSlides(); return; }
    slideBusy = true;
    const slides = view.querySelectorAll(".work-slide");
    const outgoing = slides[slideIndex];
    const incoming = slides[index];
    incoming.classList.add(direction > 0 ? "from-next" : "from-prev");
    outgoing.classList.add(direction > 0 ? "to-prev" : "to-next");
    slideIndex = index;
    updateSlides();
    requestAnimationFrame(() => requestAnimationFrame(() => incoming.classList.remove("from-next", "from-prev")));
    clearTimeout(slideTimer);
    slideTimer = setTimeout(() => {
      outgoing.classList.remove("to-prev", "to-next");
      slideBusy = false;
    }, 700);
  }
  const nextSlide = () => goSlide((slideIndex + 1) % entries.length, 1);
  const prevSlide = () => goSlide((slideIndex - 1 + entries.length) % entries.length, -1);

  /* ---------- 档案 ---------- */
  function renderArchive() {
    const tags = ["全部", ...new Set(entries.flatMap((entry) => entry.tags))];
    const filtered = archiveTag === "全部" ? entries : entries.filter((entry) => entry.tags.includes(archiveTag));
    const years = [...new Set(filtered.map((entry) => entry.date.slice(0, 4)))];
    view.innerHTML =
      '<section class="archive section-shell">' +
        '<div class="archive__head reveal">' +
          '<div><p class="kicker">THE ARCHIVE</p><h1>全部档案</h1></div>' +
          '<p>以时间为线索，收录每一件作品与实验。<br><span>' + pad(entries.length) + ' 条记录 · ' + years.length + ' 个年份</span></p>' +
        '</div>' +
        '<div class="archive__filters reveal" role="group" aria-label="按标签筛选">' + tags.map((tag) =>
          '<button type="button" class="' + (archiveTag === tag ? 'is-active' : '') + '" data-filter="' + esc(tag) + '" aria-pressed="' + (archiveTag === tag) + '">' + esc(tag) + '</button>'
        ).join("") + '</div>' +
        '<div class="archive__years">' + years.map((year) =>
          '<section class="archive-year reveal">' +
            '<div class="archive-year__label"><span>' + esc(year) + '</span><small>YEAR</small></div>' +
            '<div class="archive-year__list">' + filtered.filter((entry) => entry.date.startsWith(year)).map((entry) =>
              '<button class="archive-row" type="button" data-open="' + esc(entry.id) + '">' +
                '<time datetime="' + esc(entry.date) + '">' + esc(formatDate(entry.date)) + '</time>' +
                '<span class="archive-row__title"><b>' + esc(entry.title) + '</b><small>' + esc(entry.subtitle) + '</small></span>' +
                '<span class="archive-row__category">' + esc(entry.category) + '</span>' +
                '<span class="archive-row__arrow">↗</span>' +
              '</button>'
            ).join("") + '</div>' +
          '</section>'
        ).join("") + '</div>' +
      '</section>';
  }

  /* ---------- 关于 ---------- */
  function renderAbout() {
    const about = DATA.about;
    view.innerHTML =
      '<section class="about section-shell">' +
        '<div class="about__title reveal">' +
          '<p class="kicker">ABOUT THE STATION</p>' +
          '<h1>' + esc(about.title) + '</h1>' +
          '<span class="about__seal" aria-hidden="true">CUIC<br>ARCHIVE</span>' +
        '</div>' +
        '<div class="about__body">' +
          '<p class="about__lead reveal">' + esc(about.lead) + '</p>' +
          '<div class="about__text reveal">' + about.paragraphs.map((paragraph) => '<p>' + esc(paragraph) + '</p>').join("") + '</div>' +
          '<div class="about__points reveal">' + about.points.map((point, index) =>
            '<div><span>' + pad(index + 1) + '</span><b>' + esc(point) + '</b></div>'
          ).join("") + '</div>' +
          '<p class="about__sign reveal">— CUIC · ' + esc(DATA.site.established) + '</p>' +
        '</div>' +
      '</section>';
  }

  /* ---------- 站内作品阅读 ---------- */
  function openReader(id, push = true) {
    const entry = byId(id);
    if (!entry) return;
    closeSearch();
    closeMenu();
    previousFocus = document.activeElement;
    const index = entries.indexOf(entry);
    $("readerIndex").textContent = "ARCHIVE / " + pad(index + 1);
    $("readerKicker").textContent = entry.category;
    $("readerTitle").textContent = entry.title;
    $("readerSubtitle").textContent = entry.subtitle;
    $("readerDesc").textContent = entry.description;
    $("readerMeta").innerHTML =
      '<div><dt>收录日期</dt><dd>' + esc(formatDate(entry.date)) + '</dd></div>' +
      '<div><dt>档案编号</dt><dd>CUIC-' + entry.date.slice(0, 4) + '-' + pad(index + 1) + '</dd></div>';
    $("readerTags").innerHTML = entry.tags.map((tag) => '<span>' + esc(tag) + '</span>').join("");
    const frame = $("readerFrame");
    frame.title = entry.title;
    frame.src = entry.embed;
    $("reader").hidden = false;
    document.body.classList.add("reader-open");
    requestAnimationFrame(() => $("reader").classList.add("is-open"));
    $("reader").querySelector("[data-close-reader]").focus({ preventScroll: true });
    $("announcer").textContent = "已打开作品：" + entry.title;
    if (push) {
      try { history.pushState({ reader: id }, "", "#/work/" + id); } catch (error) { /* 本地文件模式 */ }
    }
  }

  function closeReader(useHistory = true) {
    if ($("reader").hidden) return;
    $("reader").classList.remove("is-open");
    document.body.classList.remove("reader-open");
    $("readerFrame").src = "about:blank";
    setTimeout(() => { $("reader").hidden = true; }, reduceMotion() ? 0 : 300);
    if (previousFocus && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    if (useHistory && location.hash.startsWith("#/work/")) history.back();
  }

  /* ---------- 检索 ---------- */
  function renderResults(query = "") {
    const q = query.trim().toLowerCase();
    const results = entries.filter((entry) => {
      const text = [entry.title, entry.subtitle, entry.summary, entry.category, entry.tags.join(" ")].join(" ").toLowerCase();
      return !q || text.includes(q);
    });
    $("searchResults").innerHTML = results.length ?
      '<p class="search-results__label">' + (q ? '匹配结果 · ' + results.length : '全部档案 · ' + results.length) + '</p>' +
      results.map((entry) =>
        '<button class="search-result" type="button" data-open="' + esc(entry.id) + '">' +
          '<span class="search-result__index">CUIC-' + entry.date.slice(0, 4) + '-' + pad(entries.indexOf(entry) + 1) + '</span>' +
          '<span class="search-result__title"><b>' + esc(entry.title) + '</b><small>' + esc(entry.subtitle) + '</small></span>' +
          '<span class="search-result__arrow">↗</span>' +
        '</button>'
      ).join("") :
      '<div class="search-empty">没有找到相关记录。<span>试试「Agent」「神经网络」或「实验」。</span></div>';
  }

  function openSearch() {
    closeMenu();
    $("searchInput").value = "";
    renderResults();
    if (!$("searchDialog").open) $("searchDialog").showModal();
    setTimeout(() => $("searchInput").focus(), 30);
  }
  function closeSearch() {
    if ($("searchDialog").open) $("searchDialog").close();
  }

  /* ---------- 路由与渲染 ---------- */
  function render() {
    document.body.classList.toggle("view-works", currentView === "works");
    if (currentView === "home") renderHome();
    else if (currentView === "works") renderWorks();
    else if (currentView === "archive") renderArchive();
    else renderAbout();
    updateNav();
    observeReveals();
  }

  function routeFromLocation() {
    const hash = location.hash.replace(/^#\/?/, "");
    if (hash.startsWith("work/")) {
      const id = hash.slice(5);
      if (byId(id)) {
        currentView = "works";
        render();
        openReader(id, false);
        return;
      }
    }
    currentView = DATA.nav.some((item) => item.id === hash) ? hash : "home";
    render();
  }

  /* ---------- 事件 ---------- */
  document.addEventListener("click", (event) => {
    const nav = event.target.closest("[data-nav]");
    if (nav) { navigate(nav.dataset.nav); return; }
    const open = event.target.closest("[data-open]");
    if (open) { openReader(open.dataset.open); return; }
    if (event.target.closest("[data-close-reader]")) { closeReader(); return; }
    if (event.target.closest(".search-trigger")) { openSearch(); return; }
    if (event.target.closest("[data-close-search]")) { closeSearch(); return; }
    if (event.target.closest("[data-next]")) { nextSlide(); return; }
    if (event.target.closest("[data-prev]")) { prevSlide(); return; }
    const dot = event.target.closest("[data-slide-go]");
    if (dot) { const index = Number(dot.dataset.slideGo); goSlide(index, index > slideIndex ? 1 : -1); return; }
    const filter = event.target.closest("[data-filter]");
    if (filter) { archiveTag = filter.dataset.filter; renderArchive(); observeReveals(); }
  });

  $("searchInput").addEventListener("input", (event) => renderResults(event.target.value));
  $("searchInput").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      const first = $("searchResults").querySelector("[data-open]");
      if (first) openReader(first.dataset.open);
    }
  });
  $("searchDialog").addEventListener("click", (event) => {
    if (event.target === $("searchDialog")) closeSearch();
  });

  document.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      $("searchDialog").open ? closeSearch() : openSearch();
      return;
    }
    if (event.key === "Escape") {
      if (!$("reader").hidden) closeReader();
      closeSearch();
      closeMenu();
      return;
    }
    if (!$("reader").hidden || $("searchDialog").open || currentView !== "works") return;
    if (event.target.closest("input, textarea, select")) return;
    if (event.key === "ArrowRight" || event.key === "PageDown") { event.preventDefault(); nextSlide(); }
    if (event.key === "ArrowLeft" || event.key === "PageUp") { event.preventDefault(); prevSlide(); }
  });

  let wheelLock = false;
  view.addEventListener("wheel", (event) => {
    if (currentView !== "works" || slideBusy || wheelLock || window.innerWidth < 861 || Math.abs(event.deltaY) < 18) return;
    const works = view.querySelector(".works");
    if (!works || !works.contains(event.target)) return;
    event.preventDefault();
    wheelLock = true;
    event.deltaY > 0 ? nextSlide() : prevSlide();
    setTimeout(() => { wheelLock = false; }, 760);
  }, { passive: false });

  let touchStart = null;
  view.addEventListener("touchstart", (event) => {
    if (currentView === "works" && event.target.closest(".work-slide")) {
      touchStart = { x: event.touches[0].clientX, y: event.touches[0].clientY };
    }
  }, { passive: true });
  view.addEventListener("touchend", (event) => {
    if (!touchStart || currentView !== "works") return;
    const dx = event.changedTouches[0].clientX - touchStart.x;
    const dy = event.changedTouches[0].clientY - touchStart.y;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.3) dx < 0 ? nextSlide() : prevSlide();
    touchStart = null;
  }, { passive: true });

  window.addEventListener("popstate", () => {
    if (!$("reader").hidden) {
      $("reader").classList.remove("is-open");
      document.body.classList.remove("reader-open");
      $("readerFrame").src = "about:blank";
      $("reader").hidden = true;
    }
    routeFromLocation();
  });

  /* ---------- 光标的轻微跟随 ---------- */
  if (window.matchMedia("(pointer: fine)").matches && !reduceMotion()) {
    const cursor = $("cursor");
    let targetX = -100, targetY = -100, currentX = -100, currentY = -100;
    document.addEventListener("pointermove", (event) => {
      targetX = event.clientX; targetY = event.clientY;
      cursor.classList.add("is-visible");
    }, { passive: true });
    document.addEventListener("pointerover", (event) => {
      cursor.classList.toggle("is-hovering", Boolean(event.target.closest("button, a, input")));
    });
    document.addEventListener("pointerleave", () => cursor.classList.remove("is-visible"));
    const follow = () => {
      currentX += (targetX - currentX) * 0.16;
      currentY += (targetY - currentY) * 0.16;
      cursor.style.transform = "translate3d(" + currentX + "px," + currentY + "px,0)";
      requestAnimationFrame(follow);
    };
    follow();
  } else {
    $("cursor").style.display = "none";
  }

  /* ---------- 启动 ---------- */
  routeFromLocation();
  setTimeout(() => { $("intro").hidden = true; }, reduceMotion() ? 0 : 1400);
})();
