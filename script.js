/* =========================================================
   PrioNudge — landing page behaviour
   No dependencies. Progressive enhancement only: every link
   already works with JavaScript disabled.
   ========================================================= */
(function () {
  "use strict";

  var RELEASES_REPO = "https://github.com/IzzaldinSamir/prionudge-releases";
  var LATEST_API = "https://api.github.com/repos/IzzaldinSamir/prionudge-releases/releases/latest";
  var FALLBACK_VERSION = "0.1.36";

  /* ---------------------------------------------------------
     Centralized Arabic application availability switch.
     Flip `windows` and/or `web` independently to "live" when
     each platform launches public Arabic support.
     --------------------------------------------------------- */
  var ARABIC_APP_STATUS = {
    windows: "coming-soon", // "coming-soon" | "live"
    web: "live"             // "coming-soon" | "live"
  };

  /* ---------------------------------------------------------
     Platform-aware hero CTA priority (Windows desktop keeps
     Windows download primary; Android/iOS and non-Windows
     desktop promote the Web app CTA while keeping both visible).
     --------------------------------------------------------- */
  (function detectPlatform() {
    var root = document.documentElement;
    if (!root || typeof root.setAttribute !== "function") return;
    var ua = (navigator.userAgent || "").toLowerCase();
    var plat = ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "").toLowerCase();
    var isMobile = /android|iphone|ipad|ipod|mobile/.test(ua);
    var isWindows = !isMobile && (/win/.test(plat) || /windows/.test(ua));
    var mode = isMobile ? "mobile" : (isWindows ? "windows" : "non-windows");
    root.setAttribute("data-platform", mode);

    // Keep DOM tab order aligned with visual CTA order when Web app is promoted first
    if (mode !== "windows" && typeof document.querySelectorAll === "function") {
      document.querySelectorAll(".hero__actions").forEach(function (group) {
        var webBtn = group.querySelector(".btn--mobile-primary");
        var winBtn = group.querySelector(".btn--mobile-secondary");
        if (webBtn && winBtn && webBtn.parentNode === group && winBtn.parentNode === group) {
          group.insertBefore(webBtn, winBtn);
        }
      });
    }
  })();

  (function syncArabicAvailability() {
    var root = document.documentElement;
    if (!root || typeof root.getAttribute !== "function") return;
    if ((root.getAttribute("lang") || "").toLowerCase() !== "ar") return;
    var winLive = ARABIC_APP_STATUS.windows === "live";
    var webLive = ARABIC_APP_STATUS.web === "live";
    var state = winLive && webLive ? "live" : (winLive || webLive ? "partial" : "coming-soon");

    root.setAttribute("data-ar-app-status", state);
    root.setAttribute("data-ar-windows", ARABIC_APP_STATUS.windows);
    root.setAttribute("data-ar-web", ARABIC_APP_STATUS.web);

    if (state === "partial") {
      var partialMsg = webLive
        ? "تطبيق الويب متاح بالعربية الآن (تجريبي) · تطبيق Windows متاح بالإنجليزية والرومانية، ودعم العربية قريبًا."
        : "تطبيق Windows متاح بالعربية الآن · دعم العربية لتطبيق الويب قريبًا.";
      document.querySelectorAll("[data-ar-availability-text]").forEach(function (el) {
        el.textContent = partialMsg;
      });
    }
  })();

  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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
     4. Resolve the latest release so the download links keep
        working after a new release. Falls back to the pinned URLs.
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
        /* Offline, rate-limited or blocked: the pinned FALLBACK_VERSION URLs stand. */
      })
      .then(function () { window.clearTimeout(timer); });
  }

  upgradeDownloadLinks();

  /* ---------------------------------------------------------
     5. Lightweight accessible click-to-enlarge screenshot viewer
        Progressive enhancement only; keyboard & touch friendly.
     --------------------------------------------------------- */
  (function initLightbox() {
    if (typeof document.createElement !== "function" || typeof document.querySelectorAll !== "function") return;
    var targets = document.querySelectorAll(
      ".shot__frame picture img, .proof__media img, .feature__media img, .theme img"
    );
    if (!targets || !targets.length) return;

    var lang = ((document.documentElement && document.documentElement.getAttribute("lang")) || "en").toLowerCase();
    var i18n = lang === "ar"
      ? { openPrefix: "تكبير اللقطة: ", close: "إغلاق المعاينة", dialog: "معاينة مكبّرة للقطة الشاشة" }
      : lang === "ro"
        ? { openPrefix: "Mărește captura: ", close: "Închide previzualizarea", dialog: "Previzualizare mărită a capturii de ecran" }
        : { openPrefix: "Enlarge screenshot: ", close: "Close preview", dialog: "Enlarged screenshot preview" };

    var dialog = null;
    var lbImg = null;
    var lbCap = null;
    var lbClose = null;
    var lastTrigger = null;

    function ensureDialog() {
      if (dialog) return dialog;
      dialog = document.createElement("dialog");
      dialog.className = "pn-lightbox";
      dialog.setAttribute("aria-label", i18n.dialog);

      var inner = document.createElement("div");
      inner.className = "pn-lightbox__inner";

      lbClose = document.createElement("button");
      lbClose.type = "button";
      lbClose.className = "pn-lightbox__close";
      lbClose.setAttribute("aria-label", i18n.close);
      lbClose.textContent = "×";

      lbImg = document.createElement("img");
      lbImg.className = "pn-lightbox__img";
      lbImg.alt = "";

      lbCap = document.createElement("p");
      lbCap.className = "pn-lightbox__caption";

      inner.appendChild(lbClose);
      inner.appendChild(lbImg);
      inner.appendChild(lbCap);
      dialog.appendChild(inner);
      document.body.appendChild(dialog);

      var restoreFocus = function () {
        if (lastTrigger && typeof lastTrigger.focus === "function") {
          lastTrigger.focus();
        }
        lastTrigger = null;
      };

      lbClose.addEventListener("click", function () {
        if (dialog.open) dialog.close();
      });

      dialog.addEventListener("click", function (e) {
        if (e.target === dialog && dialog.open) dialog.close();
      });

      dialog.addEventListener("close", restoreFocus);
      return dialog;
    }

    function openLightbox(img) {
      var dlg = ensureDialog();
      if (typeof dlg.showModal !== "function") return;
      lastTrigger = img;
      lbImg.src = img.currentSrc || img.src;
      lbImg.alt = img.alt || "";
      lbCap.textContent = img.alt || "";
      lbCap.style.display = img.alt ? "" : "none";
      dlg.showModal();
      if (lbClose && typeof lbClose.focus === "function") lbClose.focus();
    }

    targets.forEach(function (img) {
      if (img.classList && img.classList.contains("shot__lift")) return;
      img.classList.add("is-zoomable");
      img.setAttribute("tabindex", "0");
      img.setAttribute("role", "button");
      img.setAttribute("aria-label", i18n.openPrefix + (img.alt || ""));
      img.addEventListener("click", function () { openLightbox(img); });
      img.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openLightbox(img);
        }
      });
    });
  })();

  /* ---------------------------------------------------------
     6. Auto-open FAQ <details> when navigated via hash anchor
        (e.g. #faq-activate from pricing activation/recovery link)
     --------------------------------------------------------- */
  (function initFaqHashOpen() {
    if (typeof window.addEventListener !== "function" || typeof document.getElementById !== "function") return;
    function openTargetDetails() {
      var hash = (window.location && window.location.hash) || "";
      if (!hash || hash.length < 2) return;
      var target = document.getElementById(hash.slice(1));
      if (target && target.tagName === "DETAILS") target.open = true;
    }
    window.addEventListener("hashchange", openTargetDetails);
    openTargetDetails();
  })();
})();
