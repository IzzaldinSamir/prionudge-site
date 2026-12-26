/* =========================================================
   PrioNudge — landing page behaviour
   No dependencies. Progressive enhancement only: every link
   already works with JavaScript disabled.
   ========================================================= */
(function () {
  "use strict";

  var RELEASES_REPO = "https://github.com/IzzaldinSamir/prionudge-releases";
  var LATEST_API = "https://api.github.com/repos/IzzaldinSamir/prionudge-releases/releases/latest";
  var FALLBACK_VERSION = "0.1.33";

  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var finePointer = window.matchMedia("(pointer: fine)").matches;

  /* ---------------------------------------------------------
     1. Nav backdrop once the page has scrolled
     --------------------------------------------------------- */
  var nav = document.getElementById("nav");
  if (nav) {
    var ticking = false;
    var sync = function () {
      nav.classList.toggle("is-scrolled", window.scrollY > 8);
      ticking = false;
    };
    var onScroll = function () {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(sync);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    sync();
  }

  /* ---------------------------------------------------------
     2. Reveal on scroll
     --------------------------------------------------------- */
  var revealables = document.querySelectorAll("[data-reveal]");
  if (revealables.length) {
    if (reduceMotion || !("IntersectionObserver" in window)) {
      revealables.forEach(function (el) { el.classList.add("is-visible"); });
    } else {
      var observer = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            if (entry.isIntersecting) {
              entry.target.classList.add("is-visible");
              observer.unobserve(entry.target);
            }
          });
        },
        { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }
      );
      revealables.forEach(function (el) { observer.observe(el); });
    }
  }

  /* ---------------------------------------------------------
     3. Sticky mobile CTA
        Show once the hero is scrolled past, hide when the
        final CTA is visible.
     --------------------------------------------------------- */
  var sticky = document.getElementById("sticky-cta");
  var heroCta = document.querySelector(".hero__actions") || document.getElementById("top");
  var finalCta = document.getElementById("cta-final");
  if (sticky && heroCta && finalCta && "IntersectionObserver" in window) {
    sticky.removeAttribute("hidden");

    var setSticky = function (show) {
      sticky.classList.toggle("is-visible", show);
      document.body.classList.toggle("sticky-cta-active", show);
    };

    var heroObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          // hide when hero is visible, show otherwise
          setSticky(!entry.isIntersecting);
        });
      },
      { rootMargin: "0px", threshold: 0.05 }
    );

    var ctaObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) setSticky(false);
        });
      },
      { rootMargin: "0px", threshold: 0.25 }
    );

    heroObserver.observe(heroCta);
    ctaObserver.observe(finalCta);
  }

  /* ---------------------------------------------------------
     4. Subtle hero parallax + cursor lighting
        Only on fine-pointer devices and when reduced motion
        is not requested.
     --------------------------------------------------------- */
  var heroSection = document.querySelector(".hero");
  var shotFrame = document.querySelector(".shot__frame");
  if (heroSection && shotFrame && finePointer && !reduceMotion) {
    heroSection.classList.add("hero--parallax");

    var bounds = heroSection.getBoundingClientRect();
    var targetX = 0;
    var targetY = 0;
    var currentX = 0;
    var currentY = 0;
    var raf = null;
    var isActive = true;
    var scrollScheduled = false;

    var updateBounds = function () {
      bounds = heroSection.getBoundingClientRect();
    };

    var onScroll = function () {
      if (!isActive || scrollScheduled) return;
      scrollScheduled = true;
      window.requestAnimationFrame(function () {
        scrollScheduled = false;
        if (isActive) updateBounds();
      });
    };

    var apply = function () {
      currentX += (targetX - currentX) * 0.12;
      currentY += (targetY - currentY) * 0.12;

      // tiny tilt: max 1.5deg
      var rx = currentY * -1.5;
      var ry = currentX * 1.5;
      shotFrame.style.setProperty("--rx", rx.toFixed(3) + "deg");
      shotFrame.style.setProperty("--ry", ry.toFixed(3) + "deg");

      // cursor glow position relative to frame
      var px = ((currentX + 1) / 2) * bounds.width;
      var py = ((currentY + 1) / 2) * bounds.height;
      shotFrame.style.setProperty("--px", px.toFixed(1));
      shotFrame.style.setProperty("--py", py.toFixed(1));

      if (Math.abs(targetX - currentX) > 0.001 || Math.abs(targetY - currentY) > 0.001) {
        raf = window.requestAnimationFrame(apply);
      } else {
        raf = null;
      }
    };

    var onEnter = function () {
      updateBounds();
    };

    var onMove = function (event) {
      if (!isActive || !bounds.width) return;
      var x = (event.clientX - bounds.left) / bounds.width;
      var y = (event.clientY - bounds.top) / bounds.height;
      targetX = Math.max(-1, Math.min(1, x * 2 - 1));
      targetY = Math.max(-1, Math.min(1, y * 2 - 1));
      if (!raf) raf = window.requestAnimationFrame(apply);
    };

    var onLeave = function () {
      targetX = 0;
      targetY = 0;
      if (!raf) raf = window.requestAnimationFrame(apply);
    };

    // pause when not visible to avoid wasted work
    var visObserver = new IntersectionObserver(
      function (entries) {
        isActive = entries[0].isIntersecting;
        if (!isActive) {
          onLeave();
        } else {
          updateBounds();
        }
      },
      { threshold: 0.05 }
    );
    visObserver.observe(heroSection);

    window.addEventListener("resize", updateBounds, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    heroSection.addEventListener("mouseenter", onEnter, { passive: true });
    heroSection.addEventListener("mousemove", onMove, { passive: true });
    heroSection.addEventListener("mouseleave", onLeave, { passive: true });
  }

  /* ---------------------------------------------------------
     5. Resolve the latest release so the download links keep
        working after v0.1.24. Falls back to the pinned URLs.
     --------------------------------------------------------- */
  function parseSemver(version) {
    var match = /^\s*v?(\d+)\.(\d+)\.(\d+)\s*$/i.exec(String(version || ""));
    if (!match) return null;
    return [
      parseInt(match[1], 10),
      parseInt(match[2], 10),
      parseInt(match[3], 10)
    ];
  }

  function compareSemver(a, b) {
    var pa = parseSemver(a);
    var pb = parseSemver(b);
    if (!pa || !pb) return null;
    for (var i = 0; i < 3; i += 1) {
      if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
    }
    return 0;
  }

  function isTrustedReleaseUrl(url) {
    return typeof url === "string" &&
      url.indexOf(RELEASES_REPO + "/releases/download/") === 0;
  }

  function assetMatchesVersion(assetName, expectedVersion) {
    var match = /PrioNudge_(\d+\.\d+\.\d+)_x64/i.exec(assetName || "");
    return !match || match[1] === expectedVersion;
  }

  function setDownload(kind, url) {
    if (!url) return;
    document.querySelectorAll('[data-dl="' + kind + '"]').forEach(function (el) {
      el.setAttribute("href", url);
    });
  }

  function setVersion(version) {
    if (!version) return;
    document.querySelectorAll("[data-version]").forEach(function (el) {
      el.textContent = "v" + version;
    });
  }

  function selectReleaseAssets(release, fallbackVersion) {
    if (!release || release.draft || release.prerelease) return null;

    var remoteVersion = (release.tag_name || "").replace(/^v/i, "").trim();
    var cmp = compareSemver(remoteVersion, fallbackVersion);
    if (cmp === null || cmp < 0) return null;

    var assets = Array.isArray(release.assets) ? release.assets : [];
    var customExe = null;
    var setupExe = null;
    var msi = null;

    assets.forEach(function (asset) {
      var name = (asset && asset.name) || "";
      var url = asset && asset.browser_download_url;
      if (!isTrustedReleaseUrl(url) || !assetMatchesVersion(name, remoteVersion)) return;
      if (!customExe && /_x64-installer\.exe$/i.test(name)) customExe = url;
      else if (!setupExe && /_x64-setup\.exe$/i.test(name)) setupExe = url;
      else if (!msi && /_x64(?:_en-US)?\.msi$/i.test(name)) msi = url;
    });

    var exe = customExe || setupExe;
    var releasePageUrl = (typeof release.html_url === "string" &&
      release.html_url.indexOf(RELEASES_REPO + "/releases/tag/") === 0)
      ? release.html_url
      : RELEASES_REPO + "/releases/latest";

    if (!exe) {
      if (cmp > 0) {
        return {
          exe: releasePageUrl,
          msi: msi || releasePageUrl,
          version: remoteVersion
        };
      }
      return null;
    }

    return {
      exe: exe,
      msi: msi || (cmp > 0 ? releasePageUrl : null),
      version: remoteVersion
    };
  }

  function upgradeDownloadLinks() {
    if (typeof fetch !== "function" || !("AbortController" in window)) return;

    var controller = new AbortController();
    var timer = window.setTimeout(function () { controller.abort(); }, 6000);

    fetch(LATEST_API, {
      headers: { Accept: "application/vnd.github+json" },
      signal: controller.signal
    })
      .then(function (response) {
        if (!response.ok) throw new Error("HTTP " + response.status);
        return response.json();
      })
      .then(function (release) {
        var selected = selectReleaseAssets(release, FALLBACK_VERSION);
        if (!selected) return;
        setDownload("exe", selected.exe);
        setDownload("msi", selected.msi);
        setVersion(selected.version);
      })
      .catch(function () {
        /* Offline, rate-limited or blocked: the pinned v0.1.25 URLs stand. */
      })
      .then(function () { window.clearTimeout(timer); });
  }

  /* ---------------------------------------------------------
     6. Workflow rail active indicator on scroll
     --------------------------------------------------------- */
  var workflowSteps = document.querySelectorAll(".workflow-step");
  if (workflowSteps.length && "IntersectionObserver" in window && !reduceMotion) {
    var stepMap = {};
    workflowSteps.forEach(function (step) {
      var href = step.getAttribute("href");
      if (href && href.charAt(0) === "#") {
        var id = href.slice(1);
        var target = document.getElementById(id);
        if (target) stepMap[id] = step;
      }
    });

    var activeObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            var activeStep = stepMap[entry.target.id];
            if (activeStep) {
              workflowSteps.forEach(function (s) { s.classList.remove("is-active"); });
              activeStep.classList.add("is-active");
            }
          }
        });
      },
      { rootMargin: "-25% 0px -55% 0px", threshold: 0 }
    );

    Object.keys(stepMap).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) activeObserver.observe(el);
    });
  }

  /* ---------------------------------------------------------
     7. Lightweight scroll-snap carousel dot sync & keyboard nav
        Progressive enhancement only; native swipe works without JS.
     --------------------------------------------------------- */
  var carousels = document.querySelectorAll("[data-carousel]");
  carousels.forEach(function (wrap) {
    var track = wrap.querySelector(".carousel-track");
    var dotsWrap = wrap.querySelector(".carousel-dots");
    if (!track || !dotsWrap) return;

    var slides = Array.prototype.slice.call(track.children);
    var dots = Array.prototype.slice.call(dotsWrap.querySelectorAll(".carousel-dot"));
    if (slides.length < 2 || dots.length !== slides.length) return;

    function setActive(index) {
      dots.forEach(function (dot, i) {
        var isActive = i === index;
        dot.classList.toggle("is-active", isActive);
        dot.setAttribute("aria-selected", isActive ? "true" : "false");
        dot.setAttribute("tabindex", isActive ? "0" : "-1");
      });
    }

    function goTo(index) {
      var clamped = Math.max(0, Math.min(slides.length - 1, index));
      var target = slides[clamped];
      if (!target) return;
      var padLeft = parseFloat(window.getComputedStyle(track).paddingLeft) || 0;
      track.scrollTo({
        left: Math.max(0, target.offsetLeft - padLeft),
        behavior: reduceMotion ? "auto" : "smooth"
      });
      setActive(clamped);
    }

    function getCurrentIndex() {
      var scrollLeft = track.scrollLeft;
      var padLeft = parseFloat(window.getComputedStyle(track).paddingLeft) || 0;
      var bestIdx = 0;
      var bestDist = Infinity;
      slides.forEach(function (slide, i) {
        var dist = Math.abs((slide.offsetLeft - padLeft) - scrollLeft);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      });
      return bestIdx;
    }

    var scrollRaf = null;
    track.addEventListener("scroll", function () {
      if (scrollRaf) return;
      scrollRaf = window.requestAnimationFrame(function () {
        scrollRaf = null;
        setActive(getCurrentIndex());
      });
    }, { passive: true });

    track.addEventListener("keydown", function (event) {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        goTo(getCurrentIndex() + 1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        goTo(getCurrentIndex() - 1);
      }
    });

    dots.forEach(function (dot, i) {
      dot.addEventListener("click", function () { goTo(i); });
      dot.addEventListener("keydown", function (event) {
        if (event.key === "ArrowRight") {
          event.preventDefault();
          var next = (i + 1) % dots.length;
          dots[next].focus();
          goTo(next);
        } else if (event.key === "ArrowLeft") {
          event.preventDefault();
          var prev = (i - 1 + dots.length) % dots.length;
          dots[prev].focus();
          goTo(prev);
        }
      });
    });

    setActive(0);
  });

  upgradeDownloadLinks();
})();
