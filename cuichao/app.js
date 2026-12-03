/*
 * Cuic的站点 — 交互逻辑
 * 保留原有的导航视图、主题切换、搜索、标签筛选、详情内嵌与移动端抽屉；
 * 增加档案式入场/转场、滚动显现、摘要展开、首页抽象主视觉与站内作品展示。
 */
(() => {
  "use strict";

  document.documentElement.classList.add("js");

  const DATA = window.SITE;
  if (!DATA || !Array.isArray(DATA.entries)) return;

  const THEME_KEY = "cuichao-site:theme:v1";
  const $ = (id) => document.getElementById(id);
  const els = {
    avatar: $("avatar"), siteName: $("siteName"), siteTagline: $("siteTagline"),
    nav: $("nav"), footer: $("footer"), sidebarFoot: $("sidebarFoot"),
    breadcrumb: $("breadcrumb"), search: $("searchInput"), view: $("view"),
    themeOptions: $("themeOptions"), menuToggle: $("menuToggle"),
    sidebar: $("sidebar"), scrim: $("scrim"), toast: $("toast"),
    curtain: $("pageCurtain")
  };

  const NAV_SUB = {
    home: "INDEX", works: "WORKS", showcase: "SHOW", categories: "KINDS",
    tags: "TAGS", archive: "ARCHIVE", about: "ABOUT"
  };

  const icons = {
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V21h13V9.5"/><path d="M9.5 21v-6h5v6"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>',
    tag: '<path d="M20 13 12 21 3 12V4h8z"/><circle cx="7.5" cy="8" r="1.3"/>',
    archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/><path d="M10 12h4"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="8" r=".8" fill="currentColor" stroke="none"/>',
    date: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    slide: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M3 9h18"/><path d="m10 12.5 4 2-4 2z"/>'
  };

  let currentView = "home";
  let keyword = "";
  let toastTimer = null;
  let transitionTimer = null;
  let curtainTimer = null;
  let revealObserver = null;
  let slideIndex = 0;
  let slideBusy = false;
  let slideTimer = null;

  /* ---------- 工具 ---------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }
  function svg(name) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true">' + (icons[name] || "") + "</svg>";
  }
  function reduceMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2200);
  }
  function sortedEntries() {
    return DATA.entries.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }
  function fmtDate(d) {
    const p = String(d).split("-");
    return p.length === 3 ? p[0] + "/" + p[1] + "/" + p[2] : String(d);
  }
  function byId(id) { return DATA.entries.find((e) => e.id === id); }
  function pad(n) { return String(n).padStart(2, "0"); }

  /* ---------- 动效基础设施 ---------- */
  function observeReveals() {
    const items = els.view.querySelectorAll(".reveal:not(.is-visible)");
    if (!items.length) return;
    if (!("IntersectionObserver" in window) || reduceMotion()) {
      items.forEach((el) => el.classList.add("is-visible"));
      return;
    }
    if (revealObserver) revealObserver.disconnect();
    revealObserver = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting) {
          en.target.classList.add("is-visible");
          revealObserver.unobserve(en.target);
        }
      });
    }, { threshold: 0.08, rootMargin: "0px 0px -36px 0px" });
    items.forEach((el) => revealObserver.observe(el));
  }

  function pulseView() {
    els.view.classList.remove("view-enter");
    void els.view.offsetWidth;
    els.view.classList.add("view-enter");
  }

  function transitionTo(fn) {
    if (reduceMotion()) { fn(); return; }
    clearTimeout(transitionTimer);
    clearTimeout(curtainTimer);
    document.body.classList.add("is-leaving");
    els.curtain.hidden = false;
    requestAnimationFrame(() => els.curtain.classList.add("is-active"));
    transitionTimer = setTimeout(() => {
      fn();
      window.scrollTo({ top: 0, behavior: "auto" });
      els.curtain.classList.remove("is-active");
      document.body.classList.remove("is-leaving");
      pulseView();
      curtainTimer = setTimeout(() => { els.curtain.hidden = true; }, 360);
    }, 240);
  }

  /* ---------- 主题 ---------- */
  function applyTheme(mode) {
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    const resolve = () => (mode === "system" ? (dark.matches ? "dark" : "light") : mode);
    document.documentElement.setAttribute("data-theme", resolve());
    els.themeOptions.querySelectorAll(".theme-btn").forEach((b) => {
      const on = b.getAttribute("data-theme") === mode;
      b.classList.toggle("active", on);
      if (on) b.setAttribute("aria-pressed", "true"); else b.removeAttribute("aria-pressed");
    });
    dark.onchange = () => {
      if (mode === "system") document.documentElement.setAttribute("data-theme", resolve());
    };
  }
  function initTheme() {
    let mode = "dark";
    try { mode = localStorage.getItem(THEME_KEY) || "dark"; } catch (e) { mode = "dark"; }
    applyTheme(mode);
    els.themeOptions.addEventListener("click", (e) => {
      const b = e.target.closest(".theme-btn");
      if (!b) return;
      const next = b.getAttribute("data-theme");
      try { localStorage.setItem(THEME_KEY, next); } catch (err) { /* 忽略 */ }
      applyTheme(next);
      showToast("主题已切换");
    });
  }

  /* ---------- 导航 / 顶栏 ---------- */
  function renderChrome() {
    els.avatar.textContent = DATA.site.avatar || "C";
    els.siteName.textContent = DATA.site.name || "Cuic的站点";
    els.siteTagline.textContent = DATA.site.tagline || "";
    els.footer.textContent = (DATA.site.foot || "") + " · 内容内嵌展示，无需跳转";
    els.sidebarFoot.textContent = "共 " + pad(DATA.entries.length) + " 条内容";

    els.nav.innerHTML = DATA.nav.map((n) => {
      const count = n.id === "works" ? '<span class="nav-count">' + pad(DATA.entries.length) + "</span>" : "";
      return '<button class="nav-item" type="button" data-view="' + esc(n.id) + '">' +
        svg(n.icon) +
        '<span class="nav-text"><span class="nav-label">' + esc(n.label) + "</span>" +
        '<span class="nav-sub">' + esc(NAV_SUB[n.id] || n.id.toUpperCase()) + "</span></span>" +
        count + "</button>";
    }).join("");
    updateNav();
  }

  function updateNav() {
    els.nav.querySelectorAll(".nav-item").forEach((b) => {
      const active = b.getAttribute("data-view") === currentView;
      b.classList.toggle("active", active);
      if (active) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    document.body.classList.toggle("view-showcase", currentView === "showcase");
    const label = (DATA.nav.find((n) => n.id === currentView) || {}).label || "首页";
    els.breadcrumb.innerHTML = '<span>CUIC ARCHIVE</span>' +
      (currentView === "home" ? "" : '<span class="sep">/</span><span class="cur">' + esc(label) + "</span>");
  }

  function closeSidebar() {
    els.sidebar.classList.remove("open");
    els.scrim.hidden = true;
    els.menuToggle.setAttribute("aria-expanded", "false");
  }
  els.menuToggle.addEventListener("click", () => {
    const open = !els.sidebar.classList.contains("open");
    els.sidebar.classList.toggle("open", open);
    els.scrim.hidden = !open;
    els.menuToggle.setAttribute("aria-expanded", String(open));
  });
  els.scrim.addEventListener("click", closeSidebar);

  /* ---------- 卡片 ---------- */
  function entryCard(e, i) {
    const tags = (e.tags || []).map((t) => '<span class="entry-tag">' + esc(t) + "</span>").join("");
    return '<article class="entry reveal" style="--i:' + (i % 5) + '" data-entry="' + esc(e.id) + '">' +
      '<span class="entry-index">' + pad(i + 1) + "</span>" +
      '<div class="entry-main">' +
        '<h3 class="entry-title">' + esc(e.title) + "</h3>" +
        '<p class="entry-summary">' + esc(e.summary) + "</p>" +
        '<div class="entry-meta">' +
          '<span class="date">' + svg("date") + esc(fmtDate(e.date)) + "</span>" +
          '<div class="entry-tags">' + tags + "</div>" +
          '<button class="expand-btn" type="button" data-expand aria-expanded="false">展开 <span>↓</span></button>' +
          '<span class="entry-cta">查看内容 <span>→</span></span>' +
        "</div>" +
      "</div></article>";
  }

  function moduleCard(e, i) {
    const c = e.color || ["#2f6b5f", "#4f9b86"];
    return '<article class="module-card reveal" style="--i:' + (i % 4) + '" data-entry="' + esc(e.id) + '">' +
      '<div class="module-cover" style="--c1:' + esc(c[0]) + ';--c2:' + esc(c[1]) + '">' +
        '<span class="module-index">NO. ' + pad(i + 1) + "</span>" +
        '<span class="module-glyph">' + esc(e.icon || "站") + "</span>" +
        '<span class="module-corner"></span>' +
      "</div>" +
      '<div class="module-body"><h3>' + esc(e.title) + "</h3>" +
        "<p>" + esc(e.summary) + "</p>" +
        '<div class="entry-meta"><span class="date">' + svg("date") + esc(fmtDate(e.date)) + "</span>" +
        '<span class="entry-tag">' + esc(e.category || "未分类") + "</span></div>" +
        '<span class="module-cta">进入档案 →</span>' +
      "</div></article>";
  }

  function emptyState(text) {
    return '<div class="empty-state reveal"><div class="big">✦</div><p>' + esc(text) + "</p></div>";
  }

  /* ---------- 视图 ---------- */
  function renderHome() {
    const list = sortedEntries();
    const tags = hotTags();
    const tagBtns = tags.map((t) => '<button type="button" data-tag="' + esc(t.name) + '">' +
      esc(t.name) + " · " + t.count + "</button>").join("");
    const recent = list.slice(0, 6).map((e) =>
      '<li data-entry="' + esc(e.id) + '"><span class="mini-title">' + esc(e.title) + "</span>" +
      '<span class="mini-date">' + esc(fmtDate(e.date)) + "</span></li>"
    ).join("");

    els.view.innerHTML =
      '<section class="hero reveal" style="--i:0">' +
        '<div class="hero-copy">' +
          '<p class="eyebrow"><span class="eyebrow-line"></span>CUIC / PERSONAL ARCHIVE</p>' +
          '<h1 class="hero-title">Cuic的站点<span class="hero-title-en">CUIC · THE STATION</span></h1>' +
          '<p class="hero-desc">把喜欢的东西，留在这里。<br>作品、记录与收藏，在一页之间慢慢展开。</p>' +
          '<div class="hero-actions">' +
            '<button class="btn btn--primary" type="button" data-view-jump="works">进入档案 <span>→</span></button>' +
            '<button class="btn btn--ghost" type="button" data-scroll="#homeContent">向下浏览 <span>↓</span></button>' +
          "</div>" +
          '<div class="hero-meta"><span>NO. 001</span><span>EST. 2026</span><span>' + pad(list.length) + " ENTRIES</span></div>" +
        "</div>" +
        '<div class="hero-art" aria-hidden="true">' +
          '<div class="orbit orbit--one"></div><div class="orbit orbit--two"></div><div class="orbit orbit--three"></div>' +
          '<div class="hero-core"><span class="hero-core__letter">C</span></div>' +
          '<i class="hero-spark hero-spark--a"></i><i class="hero-spark hero-spark--b"></i><i class="hero-spark hero-spark--c"></i>' +
        "</div>" +
      "</section>" +
      '<div class="section-divider"><span>RECENT ENTRIES</span></div>' +
      '<div id="homeContent">' +
        '<div class="view-heading reveal" style="--i:0"><h2>最近的内容</h2><p>共 ' + list.length + " 条，点击任意一条即可在站内查看。</p></div>" +
        (list.length ? '<div class="entry-list">' + list.map((e, i) => entryCard(e, i)).join("") + "</div>"
                     : emptyState("暂时还没有内容")) +
        '<div class="side-panel">' +
          '<section class="mini-panel reveal" style="--i:1"><div class="section-head"><h2>最近更新</h2><span class="section-hint">LATEST</span></div>' +
            '<ul class="mini-list">' + (recent || "<li>暂无</li>") + "</ul></section>" +
          '<section class="mini-panel reveal" style="--i:2"><div class="section-head"><h2>热门标签</h2><span class="section-hint">TAGS</span></div>' +
            '<div class="tag-cloud">' + (tagBtns || "<span>暂无</span>") + "</div></section>" +
        "</div>" +
      "</div>";
  }

  function renderWorks() {
    const list = sortedEntries();
    els.view.innerHTML =
      '<div class="view-heading reveal"><p class="detail-kicker">COLLECTION / 001</p><h2>作品</h2><p>这里的内容都可以直接在本站内打开、操作。</p>' +
        '<button class="btn btn--ghost" type="button" data-view-jump="showcase">进入作品展示 <span>→</span></button></div>' +
      (list.length ? '<div class="module-grid">' + list.map((e, i) => moduleCard(e, i)).join("") + "</div>"
                   : emptyState("暂时还没有作品"));
  }

  /* ---------- 站内作品展示：每页一屏 ---------- */
  function showSlideEls() {
    return Array.from(els.view.querySelectorAll(".show-slide"));
  }

  function renderShowcase() {
    const list = sortedEntries().filter((e) => e.slideImage);
    if (!list.length) {
      els.view.innerHTML = emptyState("暂时还没有可展示的作品");
      return;
    }
    if (slideIndex >= list.length) slideIndex = 0;
    clearTimeout(slideTimer);
    slideBusy = false;

    const slides = list.map((e, i) => {
      const title = e.slideTitle || e.title;
      const subtitle = e.slideSubtitle || "";
      const highlights = (e.slideHighlights || []).map((h, j) =>
        '<li><span>' + pad(j + 1) + "</span>" + esc(h) + "</li>").join("");
      const tags = (e.tags || []).slice(0, 4).map((t) => "<span>" + esc(t) + "</span>").join("");
      return '<section class="show-slide' + (i === slideIndex ? " is-active" : "") + '" data-slide="' + i +
          '" aria-label="第 ' + (i + 1) + " 页：" + esc(title) + '">' +
        '<div class="show-copy">' +
          '<p class="show-kicker"><span>' + pad(i + 1) + "</span> SELECTED WORK / " + pad(list.length) + "</p>" +
          '<h3 class="show-title">' + esc(title) + (subtitle ? "<span>" + esc(subtitle) + "</span>" : "") + "</h3>" +
          '<p class="show-meta">' + esc(fmtDate(e.date)) + " · 作品</p>" +
          '<p class="show-desc">' + esc(e.summary) + "</p>" +
          (highlights ? '<ul class="show-highlights">' + highlights + "</ul>" : "") +
          '<div class="show-tags">' + tags + "</div>" +
          '<button class="btn btn--primary show-open" type="button" data-entry="' + esc(e.id) +
            '">查看作品 <span>→</span></button>' +
        "</div>" +
        '<figure class="show-visual" data-slide-visual>' +
          '<div class="show-frame"><img src="' + esc(e.slideImage) + '" alt="' +
            esc(e.slideCaption || title) + '" loading="' + (i === 0 ? "eager" : "lazy") + '"></div>' +
          "<figcaption>" + esc(e.slideCaption || ("FIG. " + pad(i + 1))) + "</figcaption>" +
          '<span class="show-hint">点击画面继续 →</span>' +
        "</figure>" +
      "</section>";
    }).join("");

    const dots = list.map((e, i) =>
      '<button class="show-dot' + (i === slideIndex ? " is-active" : "") + '" type="button" data-slide-go="' + i +
      '" role="tab" aria-selected="' + (i === slideIndex) + '" aria-label="第 ' + (i + 1) + ' 页"></button>'
    ).join("");

    els.view.innerHTML =
      '<div class="show-wrap">' +
        '<div class="view-heading reveal"><p class="detail-kicker">SHOWCASE / SELECTED</p><h2>作品展示</h2>' +
          "<p>每页一个作品，点击画面、使用方向键或左右滑动切换。</p></div>" +
        '<div class="showcase-deck" id="showcaseDeck">' + slides + "</div>" +
        '<div class="show-controls">' +
          '<div class="show-progress" role="tablist" aria-label="作品展示进度">' + dots + "</div>" +
          '<span class="show-count" id="showCount">' + pad(slideIndex + 1) + " / " + pad(list.length) + "</span>" +
          '<div class="show-nav">' +
            '<button class="nav-btn" type="button" data-slide-prev aria-label="上一页">← <span>上一页</span></button>' +
            '<button class="nav-btn nav-btn--next" type="button" data-slide-next aria-label="下一页"><span>下一页</span> →</button>' +
          "</div>" +
        "</div>" +
        '<div class="sr-only" id="showAnnouncer" aria-live="polite"></div>' +
      "</div>";
  }

  function updateShowcaseUI() {
    const slides = showSlideEls();
    if (!slides.length) return;
    slides.forEach((s, i) => s.classList.toggle("is-active", i === slideIndex));
    els.view.querySelectorAll(".show-dot").forEach((dot, i) => {
      const on = i === slideIndex;
      dot.classList.toggle("is-active", on);
      dot.setAttribute("aria-selected", String(on));
    });
    const count = $("showCount");
    if (count) count.textContent = pad(slideIndex + 1) + " / " + pad(slides.length);
    const announcer = $("showAnnouncer");
    if (announcer) {
      const title = (slides[slideIndex].querySelector(".show-title") || {}).innerText || "作品";
      announcer.textContent = "第 " + (slideIndex + 1) + " 页，共 " + slides.length + " 页：" + title.replace(/\s+/g, " ");
    }
  }

  function goShowcaseTo(index, dir) {
    const slides = showSlideEls();
    if (currentView !== "showcase" || slideBusy || index < 0 || index >= slides.length || index === slideIndex) return;
    const outgoing = slides[slideIndex];
    const incoming = slides[index];
    if (reduceMotion()) {
      slideIndex = index;
      updateShowcaseUI();
      return;
    }
    slideBusy = true;
    const enterClass = dir > 0 ? "enter-next" : "enter-prev";
    const exitClass = dir > 0 ? "exit-next" : "exit-prev";
    incoming.classList.add(enterClass);
    outgoing.classList.add(exitClass);
    void incoming.offsetWidth;
    slideIndex = index;
    updateShowcaseUI();
    requestAnimationFrame(() => incoming.classList.remove(enterClass));
    clearTimeout(slideTimer);
    slideTimer = setTimeout(() => {
      outgoing.classList.remove(exitClass);
      slideBusy = false;
    }, 660);
  }

  function goShowcase(dir) {
    const slides = showSlideEls();
    if (!slides.length) return;
    goShowcaseTo((slideIndex + dir + slides.length) % slides.length, dir);
  }

  function renderCategories() {
    const map = {};
    DATA.entries.forEach((e) => { const c = e.category || "未分类"; (map[c] = map[c] || []).push(e); });
    const keys = Object.keys(map).sort();
    els.view.innerHTML =
      '<div class="view-heading reveal"><p class="detail-kicker">INDEX / KINDS</p><h2>分类</h2><p>共 ' + keys.length + " 个分类。</p></div>" +
      (keys.length ? keys.map((c, i) =>
        '<section class="group-section reveal" style="--i:' + (i % 4) + '">' +
          '<div class="section-head"><h2>' + esc(c) + " · " + pad(map[c].length) + "</h2>" +
          '<span class="section-hint">CATEGORY</span></div>' +
          '<div class="entry-list">' + map[c].sort((a, b) => String(b.date).localeCompare(String(a.date)))
            .map((e, j) => entryCard(e, j)).join("") + "</div>" +
        "</section>"
      ).join("") : emptyState("暂时还没有分类"));
  }

  function renderTags() {
    const tags = hotTags();
    els.view.innerHTML =
      '<div class="view-heading reveal"><p class="detail-kicker">INDEX / TAGS</p><h2>标签</h2><p>点击标签查看相关内容。</p></div>' +
      (tags.length ? '<div class="tag-cloud reveal">' + tags.map((t) =>
        '<button type="button" data-tag="' + esc(t.name) + '">' + esc(t.name) + " · " + t.count + "</button>"
      ).join("") + "</div>" : emptyState("暂时还没有标签"));
  }

  function renderArchive() {
    const map = {};
    sortedEntries().forEach((e) => { const y = String(e.date).slice(0, 4) || "未标注"; (map[y] = map[y] || []).push(e); });
    const years = Object.keys(map).sort().reverse();
    els.view.innerHTML =
      '<div class="view-heading reveal"><p class="detail-kicker">INDEX / ARCHIVE</p><h2>归档</h2><p>按年份整理的全部内容。</p></div>' +
      years.map((y, i) =>
        '<section class="group-section reveal" style="--i:' + (i % 4) + '">' +
          '<div class="section-head"><h2>' + esc(y) + " · " + pad(map[y].length) + "</h2>" +
          '<span class="section-hint">YEAR</span></div>' +
          '<div class="entry-list">' + map[y].map((e, j) => entryCard(e, j)).join("") + "</div>" +
        "</section>"
      ).join("");
  }

  function renderAbout() {
    const a = DATA.about || {};
    els.view.innerHTML =
      '<div class="about-card reveal"><p class="detail-kicker">PROFILE / 001</p>' +
      "<h2>" + esc(a.title || "关于") + "</h2>" +
      (a.paragraphs || []).map((p) => "<p>" + esc(p) + "</p>").join("") +
      ((a.points && a.points.length) ? "<ul>" + a.points.map((p) => "<li>" + esc(p) + "</li>").join("") + "</ul>" : "") +
      "</div>";
  }

  function renderDetail(id) {
    const e = byId(id);
    if (!e) { renderHome(); return; }
    const tags = (e.tags || []).map((t) => '<span class="entry-tag">' + esc(t) + "</span>").join("");
    els.view.innerHTML =
      '<div class="detail-head reveal"><div class="detail-title-wrap">' +
        '<p class="detail-kicker">ARCHIVE / DETAIL</p>' +
        "<h2>" + esc(e.title) + "</h2>" +
        '<div class="entry-meta"><span class="date">' + svg("date") + esc(fmtDate(e.date)) + "</span>" +
        '<div class="entry-tags">' + tags + "</div></div>" +
      '</div><button class="back-btn" type="button" data-back>← 返回</button></div>' +
      '<div class="embed-shell reveal" style="--i:1"><iframe class="embed-frame" src="' + esc(e.embed) +
        '" title="' + esc(e.title) + '" loading="lazy" referrerpolicy="no-referrer"></iframe></div>' +
      '<p class="embed-note reveal" style="--i:2">上面展示的是该作品的真实页面，可直接在站内操作和浏览。</p>';
    currentView = "detail";
    updateNav();
  }

  function hotTags() {
    const map = {};
    DATA.entries.forEach((e) => (e.tags || []).forEach((t) => { map[t] = (map[t] || 0) + 1; }));
    return Object.keys(map).map((name) => ({ name, count: map[name] }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
  }

  function renderFiltered(tag) {
    const list = sortedEntries().filter((e) => (e.tags || []).indexOf(tag) !== -1);
    els.view.innerHTML =
      '<div class="view-heading reveal"><p class="detail-kicker">INDEX / TAG</p><h2>标签：' + esc(tag) + "</h2><p>共 " + list.length + " 条相关内容。</p></div>" +
      (list.length ? '<div class="entry-list">' + list.map((e, i) => entryCard(e, i)).join("") + "</div>"
                   : emptyState("该标签下暂无内容"));
    currentView = "tag:" + tag;
    updateNav();
  }

  function renderSearch() {
    const q = keyword.toLowerCase();
    const list = sortedEntries().filter((e) => {
      const hay = [e.title, e.summary, e.category, (e.tags || []).join(" ")].join(" ").toLowerCase();
      return hay.indexOf(q) !== -1;
    });
    els.view.innerHTML =
      '<div class="view-heading reveal"><p class="detail-kicker">INDEX / SEARCH</p><h2>搜索结果</h2><p>关键词「' + esc(keyword) + "」共匹配 " + list.length + " 条。</p></div>" +
      (list.length ? '<div class="entry-list">' + list.map((e, i) => entryCard(e, i)).join("") + "</div>"
                   : emptyState("没有匹配的内容，换个关键词试试"));
    currentView = "search";
    updateNav();
  }

  function render() {
    switch (currentView) {
      case "home": renderHome(); break;
      case "works": renderWorks(); break;
      case "showcase": renderShowcase(); break;
      case "categories": renderCategories(); break;
      case "tags": renderTags(); break;
      case "archive": renderArchive(); break;
      case "about": renderAbout(); break;
      default:
        if (currentView.indexOf("tag:") === 0) renderFiltered(currentView.slice(4));
        else renderHome();
    }
    observeReveals();
  }

  function go(view) {
    transitionTo(() => {
      currentView = view;
      if (view === "showcase") slideIndex = 0;
      keyword = "";
      els.search.value = "";
      closeSidebar();
      render();
      updateNav();
    });
  }

  /* ---------- 事件 ---------- */
  els.nav.addEventListener("click", (e) => {
    const b = e.target.closest(".nav-item");
    if (b) go(b.getAttribute("data-view"));
  });

  els.view.addEventListener("click", (e) => {
    const slidePrev = e.target.closest("[data-slide-prev]");
    if (slidePrev) { goShowcase(-1); return; }
    const slideNext = e.target.closest("[data-slide-next]");
    if (slideNext) { goShowcase(1); return; }
    const slideDot = e.target.closest("[data-slide-go]");
    if (slideDot) {
      const target = Number(slideDot.getAttribute("data-slide-go"));
      goShowcaseTo(target, target > slideIndex ? 1 : -1);
      return;
    }
    if (e.target.closest("[data-slide-visual]")) { goShowcase(1); return; }

    const expandBtn = e.target.closest("[data-expand]");
    if (expandBtn) {
      e.stopPropagation();
      const card = expandBtn.closest(".entry");
      if (!card) return;
      const open = card.classList.toggle("expanded");
      expandBtn.setAttribute("aria-expanded", String(open));
      expandBtn.innerHTML = open ? '收起 <span>↑</span>' : '展开 <span>↓</span>';
      return;
    }

    const jump = e.target.closest("[data-view-jump]");
    if (jump) { go(jump.getAttribute("data-view-jump")); return; }

    const scrollBtn = e.target.closest("[data-scroll]");
    if (scrollBtn) {
      const target = document.querySelector(scrollBtn.getAttribute("data-scroll"));
      if (target) target.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "start" });
      return;
    }

    if (e.target.closest("[data-back]")) { go("works"); return; }

    const tagBtn = e.target.closest("[data-tag]");
    if (tagBtn) {
      const tag = tagBtn.getAttribute("data-tag");
      transitionTo(() => { currentView = "tag:" + tag; render(); updateNav(); });
      return;
    }

    const card = e.target.closest("[data-entry]");
    if (card) {
      const id = card.getAttribute("data-entry");
      transitionTo(() => renderDetail(id));
    }
  });

  let searchTimer = null;
  els.search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      keyword = els.search.value.trim();
      if (keyword) { renderSearch(); pulseView(); }
      else go("home");
    }, 180);
  });

  /* ---------- 作品展示：键盘 / 滚轮 / 触摸 ---------- */
  document.addEventListener("keydown", (e) => {
    if (currentView !== "showcase") return;
    const onControl = e.target && e.target.closest && e.target.closest("a, button, input, textarea");
    if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); goShowcase(1); }
    else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); goShowcase(-1); }
    else if (e.key === " " && !onControl) { e.preventDefault(); goShowcase(1); }
  });

  let slideWheelLock = false;
  window.addEventListener("wheel", (e) => {
    if (currentView !== "showcase" || slideBusy || slideWheelLock || window.innerWidth <= 860) return;
    if (Math.abs(e.deltaY) < 18) return;
    const deck = $("showcaseDeck");
    if (deck && e.target && !deck.contains(e.target)) return;
    slideWheelLock = true;
    goShowcase(e.deltaY > 0 ? 1 : -1);
    setTimeout(() => { slideWheelLock = false; }, 720);
  }, { passive: true });

  let touchX = null;
  let touchY = null;
  els.view.addEventListener("touchstart", (e) => {
    if (currentView !== "showcase" || !e.target.closest(".show-slide")) return;
    touchX = e.changedTouches[0].clientX;
    touchY = e.changedTouches[0].clientY;
  }, { passive: true });
  els.view.addEventListener("touchend", (e) => {
    if (touchX === null || currentView !== "showcase") return;
    const dx = e.changedTouches[0].clientX - touchX;
    const dy = e.changedTouches[0].clientY - touchY;
    if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.3) goShowcase(dx < 0 ? 1 : -1);
    touchX = null;
    touchY = null;
  }, { passive: true });

  /* ---------- 轻视差 ---------- */
  let ticking = false;
  window.addEventListener("scroll", () => {
    if (ticking || reduceMotion()) return;
    ticking = true;
    requestAnimationFrame(() => {
      const art = els.view.querySelector(".hero-art");
      if (art) {
        const shift = Math.min(window.scrollY, 600) * 0.09;
        art.style.setProperty("--shift", shift.toFixed(1) + "px");
      }
      ticking = false;
    });
  }, { passive: true });

  /* ---------- 启动 ---------- */
  initTheme();
  renderChrome();
  render();
  pulseView();
})();
