document.addEventListener("DOMContentLoaded", () => {
  const prefersReducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)"
  ).matches;

  // 1. Typing Specialty Rotator (zero emojis, respects reduced motion)
  const phrases = [
    "Multi-model AI automation",
    "Desktop-class Android engineering",
    "Fast WebGL and native tooling",
  ];
  const typedEl = document.getElementById("typing-text");
  if (typedEl && !prefersReducedMotion) {
    let phraseIdx = 0;
    let charIdx = phrases[0].length;
    let erasing = true;

    const tick = () => {
      const target = phrases[phraseIdx];
      if (erasing) {
        charIdx--;
        typedEl.textContent = target.slice(0, charIdx);
        if (charIdx <= 0) {
          erasing = false;
          phraseIdx = (phraseIdx + 1) % phrases.length;
          setTimeout(tick, 350);
          return;
        }
        setTimeout(tick, 35);
      } else {
        charIdx++;
        typedEl.textContent = target.slice(0, charIdx);
        if (charIdx >= target.length) {
          erasing = true;
          setTimeout(tick, 2200);
          return;
        }
        setTimeout(tick, 68);
      }
    };
    setTimeout(tick, 2400);
  }

  // 2. Sticky Header State + Mobile Drawer
  const header = document.getElementById("site-header");
  const menuToggle = document.getElementById("menu-toggle");
  const mobileNav = document.getElementById("mobile-nav");

  const syncHeader = () => {
    if (!header) return;
    header.classList.toggle("scrolled", window.scrollY > 24);
  };
  window.addEventListener("scroll", syncHeader, { passive: true });
  syncHeader();

  if (menuToggle && mobileNav) {
    const closeMenu = () => {
      menuToggle.setAttribute("aria-expanded", "false");
      menuToggle.setAttribute("aria-label", "Open navigation menu");
      mobileNav.hidden = true;
    };

    menuToggle.addEventListener("click", () => {
      const expanded = menuToggle.getAttribute("aria-expanded") === "true";
      menuToggle.setAttribute("aria-expanded", String(!expanded));
      menuToggle.setAttribute(
        "aria-label",
        expanded ? "Open navigation menu" : "Close navigation menu"
      );
      mobileNav.hidden = expanded;
    });

    mobileNav.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", closeMenu);
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !mobileNav.hidden) {
        closeMenu();
        menuToggle.focus();
      }
    });
  }

  // 3. Scroll Reveal Observer
  const reveals = document.querySelectorAll(".reveal");
  if (prefersReducedMotion || !("IntersectionObserver" in window)) {
    reveals.forEach((el) => el.classList.add("active"));
  } else {
    const revealObs = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("active");
            revealObs.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08, rootMargin: "0px 0px -30px 0px" }
    );
    reveals.forEach((el) => revealObs.observe(el));
  }

  // 4. Lazy-load & Pause Off-Screen Background Videos + Disable Context Menu
  const allVideos = document.querySelectorAll("video");
  allVideos.forEach((v) => {
    v.addEventListener("contextmenu", (e) => e.preventDefault());
  });

  const lazyVideos = document.querySelectorAll("video.lazy-video");
  const heroVideo = document.getElementById("hero-video");

  if (prefersReducedMotion) {
    if (heroVideo) heroVideo.pause();
    lazyVideos.forEach((v) => v.pause());
  } else if ("IntersectionObserver" in window) {
    const videoObs = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const video = entry.target;
          if (entry.isIntersecting) {
            if (video.dataset.src && !video.getAttribute("src")) {
              video.setAttribute("src", video.dataset.src);
              video.load();
            }
            video.play().catch(() => {});
          } else {
            video.pause();
          }
        });
      },
      { rootMargin: "200px 0px" }
    );

    lazyVideos.forEach((v) => videoObs.observe(v));
    if (heroVideo) videoObs.observe(heroVideo);

    // Unlock muted autoplay on strict Android WebViews after first user gesture
    const unlockVideos = () => {
      allVideos.forEach((v) => {
        const rect = v.getBoundingClientRect();
        const visible = rect.bottom > 0 && rect.top < window.innerHeight;
        if (visible && v.paused) {
          if (v.dataset.src && !v.getAttribute("src")) {
            v.setAttribute("src", v.dataset.src);
            v.load();
          }
          v.play().catch(() => {});
        }
      });
    };
    window.addEventListener("pointerdown", unlockVideos, { once: true, passive: true });
  }

  // 5. Interactive Video2ASCII WebGL2 Hero Shader
  const heroSection = document.getElementById("home");
  const heroMedia = document.getElementById("hero-media");
  const asciiCanvas = document.getElementById("ascii-canvas");
  const asciiControls = document.getElementById("ascii-controls");
  const charsetSelect = document.getElementById("ascii-charset");
  const colorToggle = document.getElementById("ascii-color-toggle");
  const asciiStats = document.getElementById("ascii-stats");
  const modeTabs = document.querySelectorAll(".shader-tab");

  let asciiRenderer = null;

  if (
    heroSection &&
    heroMedia &&
    heroVideo &&
    asciiCanvas &&
    typeof window.VideoAsciiRenderer === "function"
  ) {
    asciiRenderer = new window.VideoAsciiRenderer({
      video: heroVideo,
      canvas: asciiCanvas,
      container: heroMedia,
      charset: "detailed",
      colorMode: "cyan",
      reducedMotion: prefersReducedMotion,
      onStats: ({ fps, cols, rows }) => {
        if (!asciiStats) return;
        asciiStats.textContent =
          fps > 0 ? `${cols}x${rows} · ${fps} FPS` : `${cols}x${rows}`;
      },
    });

    const setMode = (mode) => {
      const isAscii = mode === "ascii";
      if (isAscii && !asciiRenderer.enable()) {
        if (asciiStats) asciiStats.textContent = "WebGL2 N/A";
        return;
      }
      if (!isAscii) {
        asciiRenderer.disable();
      }
      heroSection.classList.toggle("is-ascii", isAscii);
      if (asciiControls) asciiControls.hidden = !isAscii;
      modeTabs.forEach((btn) => {
        const active = btn.dataset.mode === mode;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      });
    };

    modeTabs.forEach((btn) => {
      btn.addEventListener("click", () => {
        setMode(btn.dataset.mode || "video");
      });
    });

    if (charsetSelect) {
      charsetSelect.addEventListener("change", (e) => {
        asciiRenderer.setCharset(e.target.value);
      });
    }

    if (colorToggle) {
      colorToggle.addEventListener("click", () => {
        const useColor = colorToggle.getAttribute("aria-pressed") !== "true";
        colorToggle.setAttribute("aria-pressed", String(useColor));
        colorToggle.textContent = useColor ? "Color" : "Cyan";
        asciiRenderer.setColorMode(useColor ? "color" : "cyan");
      });
    }

    heroMedia.addEventListener("pointermove", (e) => {
      asciiRenderer.handlePointerMove(e.clientX, e.clientY);
    });
    heroMedia.addEventListener("pointerleave", () => {
      asciiRenderer.handlePointerLeave();
    });
    heroMedia.addEventListener("click", (e) => {
      asciiRenderer.spawnRipple(e.clientX, e.clientY);
    });
  }

  // 6. Remotion Showreel Chapter Seek Controls & Visibility Autoplay
  const showreelVideo = document.getElementById("showreel-video");
  const chapterBtns = document.querySelectorAll(".chapter-btn");
  const showreelProgress = document.getElementById("showreel-progress");
  const showreelChapterLabel = document.getElementById("showreel-chapter-label");
  const showreelTime = document.getElementById("showreel-time");

  const chapterLabels = {
    0: "01 // ZEN METABOT",
    3: "02 // ATOMIC NOTEBOOK",
    6: "03 // DESKWEB",
    9: "04 // CALCULATOR VAULT",
  };

  const formatTime = (sec) => {
    const clamped = Math.max(0, Math.floor(sec || 0));
    return `00:${String(clamped).padStart(2, "0")}`;
  };

  if (showreelVideo && chapterBtns.length) {
    if (!prefersReducedMotion && "IntersectionObserver" in window) {
      const reelObs = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              showreelVideo.play().catch(() => {});
            } else {
              showreelVideo.pause();
            }
          });
        },
        { threshold: 0.25 }
      );
      reelObs.observe(showreelVideo);
    }

    const syncActiveChapter = () => {
      const t = showreelVideo.currentTime || 0;
      const dur = showreelVideo.duration && Number.isFinite(showreelVideo.duration)
        ? showreelVideo.duration
        : 12;
      let activeSeek = 0;
      if (t >= 9) activeSeek = 9;
      else if (t >= 6) activeSeek = 6;
      else if (t >= 3) activeSeek = 3;

      chapterBtns.forEach((btn) => {
        btn.classList.toggle("is-active", Number(btn.dataset.seek) === activeSeek);
      });

      if (showreelProgress) {
        const pct = Math.min(100, Math.max(0, (t / dur) * 100));
        showreelProgress.style.width = `${pct.toFixed(1)}%`;
      }
      if (showreelChapterLabel) {
        showreelChapterLabel.textContent = chapterLabels[activeSeek];
      }
      if (showreelTime) {
        showreelTime.textContent = `${formatTime(t)} / ${formatTime(dur)}`;
      }
    };

    chapterBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetTime = Number(btn.dataset.seek || 0);
        showreelVideo.currentTime = targetTime;
        showreelVideo.play().catch(() => {});
        syncActiveChapter();
      });
    });

    showreelVideo.addEventListener("timeupdate", syncActiveChapter);
    syncActiveChapter();
  }
});
