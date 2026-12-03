(() => {
  "use strict";

  const slides = Array.from(document.querySelectorAll(".slide"));
  if (slides.length < 2) return;

  const deck = document.getElementById("deck");
  const dots = Array.from(document.querySelectorAll(".progress-dot"));
  const prevBtn = document.getElementById("prevBtn");
  const nextBtn = document.getElementById("nextBtn");
  const headerCount = document.getElementById("headerCount");
  const announcer = document.getElementById("announcer");

  let current = 0;
  let busy = false;
  const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pad = (n) => String(n).padStart(2, "0");

  const initialHash = window.location.hash.match(/^#work-(\d+)$/);
  if (initialHash) {
    const n = Number(initialHash[1]) - 1;
    if (n > 0 && n < slides.length) {
      slides[0].style.transition = "none";
      slides[n].style.transition = "none";
      slides[0].classList.remove("is-active");
      slides[n].classList.add("is-active");
      void slides[n].offsetWidth;
      slides[0].style.transition = "";
      slides[n].style.transition = "";
      current = n;
    }
  }

  function updateUI() {
    if (headerCount) headerCount.textContent = pad(current + 1) + " / " + pad(slides.length);
    dots.forEach((dot, i) => {
      const on = i === current;
      dot.classList.toggle("is-active", on);
      dot.setAttribute("aria-selected", String(on));
    });
    if (announcer) {
      const title = (slides[current].querySelector(".slide-title") || {}).innerText || "作品";
      announcer.textContent = "第 " + (current + 1) + " 页，共 " + slides.length + " 页：" + title.replace(/\s+/g, " ");
    }
    try { window.history.replaceState(null, "", "#work-" + (current + 1)); } catch (e) { /* 忽略 */ }
  }

  function goTo(index, dir) {
    if (busy || index === current || index < 0 || index >= slides.length) return;
    const outgoing = slides[current];
    const incoming = slides[index];

    if (reduceMotion()) {
      outgoing.classList.remove("is-active");
      incoming.classList.add("is-active");
      current = index;
      updateUI();
      return;
    }

    busy = true;
    const enterClass = dir > 0 ? "enter-next" : "enter-prev";
    const exitClass = dir > 0 ? "exit-next" : "exit-prev";

    incoming.classList.add(enterClass);
    outgoing.classList.add(exitClass);
    void incoming.offsetWidth;

    outgoing.classList.remove("is-active");
    incoming.classList.add("is-active");
    requestAnimationFrame(() => incoming.classList.remove(enterClass));

    current = index;
    updateUI();

    window.setTimeout(() => {
      outgoing.classList.remove(exitClass);
      busy = false;
    }, 660);
  }

  function go(dir) {
    let target = current + dir;
    if (target < 0) target = slides.length - 1;
    if (target >= slides.length) target = 0;
    goTo(target, dir);
  }

  if (prevBtn) prevBtn.addEventListener("click", () => go(-1));
  if (nextBtn) nextBtn.addEventListener("click", () => go(1));

  dots.forEach((dot, i) => {
    dot.addEventListener("click", () => goTo(i, i > current ? 1 : -1));
  });

  document.querySelectorAll(".slide-visual").forEach((visual) => {
    visual.addEventListener("click", () => go(1));
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); go(1); }
    else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); go(-1); }
    else if (e.key === " " && !e.target.closest("a, button")) { e.preventDefault(); go(1); }
  });

  let wheelLock = false;
  window.addEventListener("wheel", (e) => {
    if (window.innerWidth <= 980 || busy || wheelLock || Math.abs(e.deltaY) < 18) return;
    wheelLock = true;
    go(e.deltaY > 0 ? 1 : -1);
    window.setTimeout(() => { wheelLock = false; }, 720);
  }, { passive: true });

  let touchX = null;
  let touchY = null;
  deck.addEventListener("touchstart", (e) => {
    touchX = e.changedTouches[0].clientX;
    touchY = e.changedTouches[0].clientY;
  }, { passive: true });
  deck.addEventListener("touchend", (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    const dy = e.changedTouches[0].clientY - touchY;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
    touchX = null;
    touchY = null;
  }, { passive: true });

  updateUI();
})();
