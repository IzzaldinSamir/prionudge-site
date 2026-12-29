#!/usr/bin/env python3
"""Automated production-readiness verifier for prionudge-site.

Catches:
- Stale current-release versions across EN/RO homepages, legal pages, JSON-LD, and script.js
- Mismatched installer URLs (tag vs filename vs expected version)
- Retired screenshots, version numbers in screenshot alt text, and missing EN/RO image pairs
- Marketing claims the license terms or the current release do not support
- Broken internal links, fragment anchors, local assets, and sitemap entries
- Canonical, hreflang and internal links that point at a redirect
- Structured data that disagrees between languages or with the page
- Cached CSS/JS that would outlive a release, and support addresses Cloudflare would hide
- Missing Romanian translations, hreflang reciprocity, structural parity, and privacy disclosures
- Unqualified local-first / offline network claims contradicting opt-in Google Calendar Bridge

Usage:
  python .github/scripts/verify_site.py
  python .github/scripts/verify_site.py --expected-version 0.1.34
  python .github/scripts/verify_site.py --check-github-latest --check-remote-endpoints
"""

from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from typing import Dict, List, Optional, Set, Tuple

ROOT = pathlib.Path(__file__).resolve().parents[2]
RELEASES_REPO = "https://github.com/IzzaldinSamir/prionudge-releases"
LATEST_API = "https://api.github.com/repos/IzzaldinSamir/prionudge-releases/releases/latest"

HTML_PAGES = [
    "index.html",
    "privacy.html",
    "terms.html",
    "ro/index.html",
    "ro/privacy.html",
    "ro/terms.html",
    "ar/index.html",
    "ar/privacy.html",
    "ar/terms.html",
]

ERROR_PAGES = [
    ("404.html", "en", "/"),
    ("ro/404.html", "ro", "/ro/"),
    ("ar/404.html", "ar", "/ar/"),
]

HOMEPAGES = ["index.html", "ro/index.html", "ar/index.html"]
LEGAL_PAGES = [
    "privacy.html",
    "terms.html",
    "ro/privacy.html",
    "ro/terms.html",
    "ar/privacy.html",
    "ar/terms.html",
]
PRIVACY_PAGES = ["privacy.html", "ro/privacy.html", "ar/privacy.html"]

RETIRED_IMAGES = ("hero-today.webp", "detail-", "og.jpg")

# The portfolio at ezzulddin.com uses the same #person and #app identifiers.
ENTITY_IDS = {
    "https://prionudge.com/#website",
    "https://prionudge.com/#app",
    "https://prionudge.com/#web-app",
    "https://ezzulddin.com/#person",
}

# Claims that contradict the Terms, or that described a release that has shipped.
STALE_CLAIMS = (
    "coming to next Windows release",
    "urmează pe Windows",
    "Dead-Time Optimizer",
    "Regular desktop updates",
    "regular updates",
    "free updates",
    "lifetime updates included",
    "actualizări regulate",
    "actualizări gratuite",
)


class SiteHTMLParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.html_lang: Optional[str] = None
        self.html_dir: Optional[str] = None
        self.ids: Set[str] = set()
        self.links: List[Tuple[str, str]] = []  # (tag, href/src)
        self.dl_links: List[Tuple[str, str]] = []  # (kind, href)
        self.data_version_texts: List[str] = []
        self.eyebrow_texts: List[str] = []
        self.eyebrow_has_data_version: bool = False
        self.json_ld_blocks: List[str] = []
        self.h2_texts: List[str] = []
        self.hreflangs: Dict[str, str] = {}
        self.og_locale: Optional[str] = None
        self.canonical: Optional[str] = None
        self.class_counts: Dict[str, int] = {}
        self.img_alts: List[Tuple[str, str]] = []
        self.figcaptions: List[str] = []
        self.body_text_chunks: List[str] = []
        self.lang_switchers: List[List[Dict[str, Optional[str]]]] = []

        self._stack: List[Tuple[str, Dict[str, Optional[str]]]] = []
        self._in_lang_switcher = False
        self._current_switcher: List[Dict[str, Optional[str]]] = []
        self._in_json_ld = False
        self._json_ld_buf: List[str] = []
        self._in_data_version = False
        self._data_version_buf: List[str] = []
        self._in_eyebrow = False
        self._eyebrow_buf: List[str] = []
        self._in_h2 = False
        self._h2_buf: List[str] = []
        self._in_figcaption = False
        self._figcaption_buf: List[str] = []
        self._in_script_or_style = False

    def handle_starttag(self, tag: str, attrs_list: List[Tuple[str, Optional[str]]]) -> None:
        attrs = dict(attrs_list)
        self._stack.append((tag, attrs))

        if tag == "html":
            self.html_lang = attrs.get("lang")
            self.html_dir = attrs.get("dir")

        el_id = attrs.get("id")
        if el_id:
            self.ids.add(el_id)

        classes = (attrs.get("class") or "").split()
        for cls in classes:
            self.class_counts[cls] = self.class_counts.get(cls, 0) + 1

        if tag == "div" and "lang-switcher" in classes:
            self._in_lang_switcher = True
            self._current_switcher = []

        if self._in_lang_switcher and tag == "a":
            self._current_switcher.append({
                "href": attrs.get("href"),
                "lang": attrs.get("lang"),
                "hreflang": attrs.get("hreflang"),
                "aria_current": attrs.get("aria-current"),
                "aria_label": attrs.get("aria-label"),
            })

        if tag in ("a", "link") and attrs.get("href"):
            self.links.append((tag, attrs["href"] or ""))
        if tag in ("img", "script") and attrs.get("src"):
            self.links.append((tag, attrs["src"] or ""))
        if tag in ("img", "source") and attrs.get("srcset"):
            for candidate in (attrs["srcset"] or "").split(","):
                self.links.append((tag, candidate.strip().split(" ")[0]))

        if tag == "img":
            self.img_alts.append((attrs.get("src") or "", attrs.get("alt") or ""))

        if tag == "link":
            rel = (attrs.get("rel") or "").lower()
            href = attrs.get("href") or ""
            if rel == "canonical":
                self.canonical = href
            elif rel == "alternate" and attrs.get("hreflang"):
                self.hreflangs[attrs["hreflang"] or ""] = href

        if tag == "meta":
            if attrs.get("property") == "og:locale":
                self.og_locale = attrs.get("content")

        if tag == "a" and attrs.get("data-dl"):
            self.dl_links.append((attrs["data-dl"] or "", attrs.get("href") or ""))

        if "data-version" in attrs:
            self._in_data_version = True
            self._data_version_buf = []
            if self._in_eyebrow:
                self.eyebrow_has_data_version = True

        if tag == "p" and "eyebrow" in classes:
            self._in_eyebrow = True
            self._eyebrow_buf = []

        if tag == "script":
            self._in_script_or_style = True
            if (attrs.get("type") or "").lower() == "application/ld+json":
                self._in_json_ld = True
                self._json_ld_buf = []

        if tag == "style":
            self._in_script_or_style = True

        if tag == "h2":
            self._in_h2 = True
            self._h2_buf = []

        if tag == "figcaption":
            self._in_figcaption = True
            self._figcaption_buf = []

    def handle_endtag(self, tag: str) -> None:
        if self._stack:
            popped_tag, popped_attrs = self._stack.pop()
            if popped_tag == "div" and self._in_lang_switcher and "lang-switcher" in (popped_attrs.get("class") or "").split():
                self._in_lang_switcher = False
                self.lang_switchers.append(self._current_switcher)
                self._current_switcher = []

        if tag == "script":
            self._in_script_or_style = False
            if self._in_json_ld:
                self._in_json_ld = False
                self.json_ld_blocks.append("".join(self._json_ld_buf).strip())
        elif tag == "style":
            self._in_script_or_style = False

        if self._in_data_version and tag == "span":
            self._in_data_version = False
            self.data_version_texts.append("".join(self._data_version_buf).strip())

        if self._in_eyebrow and tag == "p":
            self._in_eyebrow = False
            self.eyebrow_texts.append(" ".join("".join(self._eyebrow_buf).split()))

        if self._in_h2 and tag == "h2":
            self._in_h2 = False
            self.h2_texts.append(" ".join("".join(self._h2_buf).split()))

        if self._in_figcaption and tag == "figcaption":
            self._in_figcaption = False
            self.figcaptions.append(" ".join("".join(self._figcaption_buf).split()))

    def handle_data(self, data: str) -> None:
        if self._in_json_ld:
            self._json_ld_buf.append(data)
        if self._in_data_version:
            self._data_version_buf.append(data)
        if self._in_eyebrow:
            self._eyebrow_buf.append(data)
        if self._in_h2:
            self._h2_buf.append(data)
        if self._in_figcaption:
            self._figcaption_buf.append(data)
        if not self._in_script_or_style:
            self.body_text_chunks.append(data)


def parse_page(rel_path: str) -> SiteHTMLParser:
    p = SiteHTMLParser()
    p.feed((ROOT / rel_path).read_text(encoding="utf-8"))
    return p


def resolve_page(path: pathlib.Path) -> pathlib.Path:
    """Map an address to its file the way Cloudflare Pages does: /ro/ and /privacy."""
    if path.is_dir():
        return path / "index.html"
    if not path.exists() and not path.suffix:
        return path.with_suffix(".html")
    return path


def clean_url(rel: str) -> str:
    return "https://prionudge.com/" + re.sub(r"(?:index)?\.html$", "", rel)


def read_script_fallback_version() -> str:
    text = (ROOT / "script.js").read_text(encoding="utf-8")
    m = re.search(r'var\s+FALLBACK_VERSION\s*=\s*"(\d+\.\d+\.\d+)"\s*;', text)
    if not m:
        raise ValueError("Could not find FALLBACK_VERSION in script.js")
    return m.group(1)


def fetch_github_latest_version() -> Tuple[str, Set[str]]:
    req = urllib.request.Request(
        LATEST_API,
        headers={"Accept": "application/vnd.github+json", "User-Agent": "prionudge-site-verifier"},
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    tag = str(data.get("tag_name") or "").lstrip("vV")
    assets = {str(a.get("name") or "") for a in (data.get("assets") or [])}
    return tag, assets


def head_status(url: str) -> int:
    req = urllib.request.Request(
        url,
        method="HEAD",
        headers={"User-Agent": "prionudge-site-verifier"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return int(resp.status)


def verify_all(expected_version: Optional[str], check_github_latest: bool, check_remote: bool) -> List[str]:
    errors: List[str] = []

    script_version = read_script_fallback_version()
    target_version = expected_version or script_version

    if check_github_latest:
        try:
            gh_version, gh_assets = fetch_github_latest_version()
            if expected_version and gh_version != expected_version:
                errors.append(
                    f"Expected version {expected_version} does not match GitHub latest release {gh_version}"
                )
            target_version = gh_version
            expected_exe_name = f"PrioNudge_{target_version}_x64-installer.exe"
            expected_setup_name = f"PrioNudge_{target_version}_x64-installer.exe"
            expected_msi_name = f"PrioNudge_{target_version}_x64_en-US.msi"
            if expected_exe_name not in gh_assets:
                errors.append(f"GitHub release v{target_version} missing expected asset {expected_exe_name}")
            if expected_setup_name not in gh_assets:
                errors.append(f"GitHub release v{target_version} missing expected updater asset {expected_setup_name}")
            if expected_msi_name not in gh_assets:
                errors.append(f"GitHub release v{target_version} missing expected asset {expected_msi_name}")
        except Exception as exc:
            errors.append(f"Failed to query GitHub latest release API: {exc}")

    if script_version != target_version:
        errors.append(f"script.js FALLBACK_VERSION is {script_version}, expected {target_version}")

    expected_exe = f"{RELEASES_REPO}/releases/download/v{target_version}/PrioNudge_{target_version}_x64-installer.exe"
    expected_msi = f"{RELEASES_REPO}/releases/download/v{target_version}/PrioNudge_{target_version}_x64_en-US.msi"

    parsed: Dict[str, SiteHTMLParser] = {}
    for rel in HTML_PAGES:
        full = ROOT / rel
        if not full.exists():
            errors.append(f"Missing required page: {rel}")
            continue
        parsed[rel] = parse_page(rel)

    # 1. Version, download fallback, JSON-LD, and hero eyebrow checks
    for rel in HOMEPAGES:
        p = parsed[rel]
        if not p.eyebrow_texts:
            errors.append(f"{rel}: missing hero .eyebrow element")
        else:
            if not p.eyebrow_has_data_version:
                errors.append(f"{rel}: hero .eyebrow must wrap version in [data-version]")
            if f"v{target_version}" not in p.eyebrow_texts[0]:
                errors.append(f"{rel}: hero .eyebrow '{p.eyebrow_texts[0]}' does not show v{target_version}")

        if len(p.data_version_texts) < 2:
            errors.append(f"{rel}: expected >= 2 [data-version] elements, found {len(p.data_version_texts)}")
        for dv in p.data_version_texts:
            if dv != f"v{target_version}":
                errors.append(f"{rel}: stale [data-version] text '{dv}', expected 'v{target_version}'")

        if not p.json_ld_blocks:
            errors.append(f"{rel}: missing JSON-LD SoftwareApplication block")
        else:
            try:
                nodes = {n.get("@id"): n for n in json.loads(p.json_ld_blocks[0])["@graph"]}
                missing_ids = ENTITY_IDS - set(nodes)
                if missing_ids:
                    errors.append(f"{rel}: JSON-LD is missing {sorted(missing_ids)}")
                    continue
                refs = set(re.findall(r'\{\s*"@id": "([^"]+)"\s*\}', p.json_ld_blocks[0]))
                if refs - set(nodes):
                    errors.append(f"{rel}: JSON-LD points at undefined {sorted(refs - set(nodes))}")
                ld = nodes["https://prionudge.com/#app"]
                price = (ld.get("offers") or {}).get("price")
                shown = f"{price} €".replace(".", ",") if rel.startswith("ro/") else f"€{price}"
                if shown not in " ".join(" ".join(p.body_text_chunks).split()):
                    errors.append(f"{rel}: JSON-LD price {price!r} is not the price shown on the page")
                if ld.get("softwareVersion") != target_version:
                    errors.append(
                        f"{rel}: JSON-LD softwareVersion is {ld.get('softwareVersion')!r}, expected {target_version!r}"
                    )
                if ld.get("downloadUrl") != expected_exe:
                    errors.append(
                        f"{rel}: JSON-LD downloadUrl is {ld.get('downloadUrl')!r}, expected {expected_exe!r}"
                    )
            except (json.JSONDecodeError, KeyError) as exc:
                errors.append(f"{rel}: invalid JSON-LD: {exc!r}")

        exe_links = [href for kind, href in p.dl_links if kind == "exe"]
        msi_links = [href for kind, href in p.dl_links if kind == "msi"]
        if len(exe_links) < 4:
            errors.append(f"{rel}: expected >= 4 EXE download links, found {len(exe_links)}")
        if len(msi_links) < 1:
            errors.append(f"{rel}: expected >= 1 MSI download link, found {len(msi_links)}")
        for href in exe_links:
            if href != expected_exe:
                errors.append(f"{rel}: EXE fallback mismatch '{href}', expected '{expected_exe}'")
        for href in msi_links:
            if href != expected_msi:
                errors.append(f"{rel}: MSI fallback mismatch '{href}', expected '{expected_msi}'")

        # Screenshots are localized and never name a version, so they cannot go stale silently
        raw_home = (ROOT / rel).read_text(encoding="utf-8")
        if rel.startswith("ro/"):
            img_dir = "assets/img/ro/"
        elif rel.startswith("ar/"):
            img_dir = "assets/img/ar/"
        else:
            img_dir = "assets/img/en/"
        for src, alt in p.img_alts:
            if img_dir not in src:
                errors.append(f"{rel}: screenshot {src} is not from {img_dir}")
            if not alt and "next-card.webp" not in src:  # repeats part of the hero image
                errors.append(f"{rel}: screenshot {src} has no alt text")
            if re.search(r"v?\d+\.\d+\.\d+", alt):
                errors.append(f"{rel}: screenshot {src} alt text names a version")
        for retired in RETIRED_IMAGES:
            if f"/{retired}" in raw_home:
                errors.append(f"{rel}: references retired image '{retired}'")
        for claim in STALE_CLAIMS:
            if claim.lower() in raw_home.lower():
                errors.append(f"{rel}: contains unsupported claim '{claim}'")

    for rel in LEGAL_PAGES:
        p = parsed[rel]
        exe_links = [href for kind, href in p.dl_links if kind == "exe"]
        if not exe_links:
            errors.append(f"{rel}: missing header EXE download link")
        for href in exe_links:
            if href != expected_exe:
                errors.append(f"{rel}: legal page download link mismatch '{href}', expected '{expected_exe}'")

    # 2. Mismatched installer URL check across all HTML files
    dl_pattern = re.compile(
        r"prionudge-releases/releases/download/v(\d+\.\d+\.\d+)/PrioNudge_(\d+\.\d+\.\d+)_x64(?:-(?:installer|setup)\.exe|_en-US\.msi)"
    )
    for rel in HTML_PAGES:
        raw = (ROOT / rel).read_text(encoding="utf-8")
        for m in dl_pattern.finditer(raw):
            tag_ver, file_ver = m.group(1), m.group(2)
            if tag_ver != file_ver:
                errors.append(f"{rel}: mismatched installer URL tag v{tag_ver} vs filename {file_ver}")
            if tag_ver != target_version:
                errors.append(f"{rel}: stale installer URL version v{tag_ver}, expected v{target_version}")

    # 3. Internal links, fragment anchors, and local assets
    for rel, p in parsed.items():
        base_dir = (ROOT / rel).parent
        for tag, target in p.links:
            if target.startswith(("http://", "https://", "mailto:", "tel:", "javascript:")):
                continue
            if target.startswith("#"):
                frag = target[1:]
                if frag and frag not in p.ids:
                    errors.append(f"{rel}: broken same-page anchor '#{frag}'")
                continue

            parts = urllib.parse.urlsplit(target)
            path_part = parts.path
            frag = parts.fragment

            resolved = resolve_page((base_dir / path_part).resolve())
            if not resolved.exists():
                errors.append(f"{rel}: broken internal {tag} link '{target}' -> {resolved}")
                continue

            if frag and resolved.suffix == ".html":
                target_rel = resolved.relative_to(ROOT).as_posix()
                target_parsed = parsed.get(target_rel)
                if target_parsed and frag not in target_parsed.ids:
                    errors.append(f"{rel}: broken cross-page anchor '{target}'")

    # Check sitemap.xml local file correspondence
    sitemap_tree = ET.parse(ROOT / "sitemap.xml")
    ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    sitemap_locs = [el.text or "" for el in sitemap_tree.findall("sm:url/sm:loc", ns)]
    expected_locs = {
        "https://prionudge.com/",
        "https://prionudge.com/ro/",
        "https://prionudge.com/ar/",
        "https://prionudge.com/privacy",
        "https://prionudge.com/ro/privacy",
        "https://prionudge.com/ar/privacy",
        "https://prionudge.com/terms",
        "https://prionudge.com/ro/terms",
        "https://prionudge.com/ar/terms",
    }
    if set(sitemap_locs) != expected_locs:
        errors.append(f"sitemap.xml locs mismatch: got {sorted(sitemap_locs)}")

    # 3b. One address per page: Cloudflare Pages redirects /x.html to /x
    if ".html" in (ROOT / "sitemap.xml").read_text(encoding="utf-8"):
        errors.append("sitemap.xml: lists a .html address that redirects")
    for rel, p in parsed.items():
        raw = (ROOT / rel).read_text(encoding="utf-8")
        clean = clean_url(rel)
        if p.canonical != clean:
            errors.append(f"{rel}: canonical is {p.canonical!r}, expected {clean!r}")
        if p.hreflangs.get(p.html_lang or "") != clean:
            errors.append(f"{rel}: hreflang for its own language is not {clean!r}")
        if f'property="og:url" content="{clean}"' not in raw:
            errors.append(f"{rel}: og:url is not {clean!r}")
        for tag, target in p.links:
            if tag == "a" and re.search(r"^(?!https?:).*\.html(?:$|[?#])", target):
                errors.append(f"{rel}: link '{target}' redirects, drop .html")

    # 3c. CSS and JS stay in browsers for hours, so their address must change with their content
    for rel in HTML_PAGES + [e[0] for e in ERROR_PAGES]:
        raw = (ROOT / rel).read_text(encoding="utf-8")
        for name, tag_hash in re.findall(r'(?:href|src)="(?:\.\./|/)?(styles\.css|script\.js)(?:\?v=(\w+))?"', raw):
            want = hashlib.sha256((ROOT / name).read_text(encoding="utf-8").encode("utf-8")).hexdigest()[:8]
            if tag_hash != want:
                errors.append(f"{rel}: {name} must be linked as {name}?v={want}")
        # Without these comments Cloudflare replaces the address with "[email protected]" for readers without JavaScript
        bare = re.sub(r"<!--email_off-->.*?<!--/email_off-->|<script\b.*?</script>", "", raw, flags=re.S)
        if "support@prionudge.com" in bare:
            errors.append(f"{rel}: support address outside <!--email_off--> comments")

    # 3d. llms.txt repeats page facts and must not go stale
    llms = (ROOT / "llms.txt").read_text(encoding="utf-8")
    if "€14.99 once" not in llms or re.search(r"\bv?0\.\d+\.\d+\b", llms):
        errors.append("llms.txt: must state the current price and must not name an app version")

    # 4. Translation completeness, hreflang reciprocity, and EN/RO/AR structural parity
    page_groups = [
        ("index.html", "ro/index.html", "ar/index.html"),
        ("privacy.html", "ro/privacy.html", "ar/privacy.html"),
        ("terms.html", "ro/terms.html", "ar/terms.html"),
    ]
    for en_rel, ro_rel, ar_rel in page_groups:
        en_p, ro_p, ar_p = parsed[en_rel], parsed[ro_rel], parsed[ar_rel]
        if en_p.html_lang != "en":
            errors.append(f"{en_rel}: expected lang='en', got {en_p.html_lang!r}")
        if ro_p.html_lang != "ro":
            errors.append(f"{ro_rel}: expected lang='ro', got {ro_p.html_lang!r}")
        if ar_p.html_lang != "ar":
            errors.append(f"{ar_rel}: expected lang='ar', got {ar_p.html_lang!r}")
        if ar_p.html_dir != "rtl":
            errors.append(f"{ar_rel}: expected dir='rtl', got {ar_p.html_dir!r}")
        if en_p.og_locale != "en_US":
            errors.append(f"{en_rel}: expected og:locale='en_US', got {en_p.og_locale!r}")
        if ro_p.og_locale != "ro_RO":
            errors.append(f"{ro_rel}: expected og:locale='ro_RO', got {ro_p.og_locale!r}")
        if ar_p.og_locale != "ar_AR":
            errors.append(f"{ar_rel}: expected og:locale='ar_AR', got {ar_p.og_locale!r}")

        for code in ("en", "ro", "ar", "x-default"):
            for rel_p, page_p in ((en_rel, en_p), (ro_rel, ro_p), (ar_rel, ar_p)):
                if code not in page_p.hreflangs:
                    errors.append(f"{rel_p}: missing hreflang='{code}'")
            if not (en_p.hreflangs.get(code) == ro_p.hreflangs.get(code) == ar_p.hreflangs.get(code)):
                errors.append(
                    f"hreflang '{code}' mismatch across {en_rel} ({en_p.hreflangs.get(code)}), {ro_rel} ({ro_p.hreflangs.get(code)}), {ar_rel} ({ar_p.hreflangs.get(code)})"
                )

        for other_rel, other_p in ((ro_rel, ro_p), (ar_rel, ar_p)):
            if len(en_p.h2_texts) != len(other_p.h2_texts):
                errors.append(
                    f"Heading count mismatch: {en_rel} has {len(en_p.h2_texts)} <h2> headings vs {other_rel} has {len(other_p.h2_texts)}"
                )
            if len(en_p.dl_links) != len(other_p.dl_links):
                errors.append(
                    f"Download link count mismatch: {en_rel} ({len(en_p.dl_links)}) vs {other_rel} ({len(other_p.dl_links)})"
                )

    en_home, ro_home, ar_home = parsed["index.html"], parsed["ro/index.html"], parsed["ar/index.html"]
    for label, other_home in (("RO", ro_home), ("AR", ar_home)):
        if en_home.ids != other_home.ids:
            errors.append(f"Section/element ID parity mismatch between EN and {label} homepages: {en_home.ids ^ other_home.ids}")
        for cls in ("faq__item", "principle", "feature", "fact", "theme", "editions"):
            if en_home.class_counts.get(cls) != other_home.class_counts.get(cls):
                errors.append(
                    f"Homepage structural parity mismatch for .{cls}: EN={en_home.class_counts.get(cls)} vs {label}={other_home.class_counts.get(cls)}"
                )

    en_imgs = {f.name for f in (ROOT / "assets/img/en").iterdir()}
    ro_imgs = {f.name for f in (ROOT / "assets/img/ro").iterdir()}
    ar_imgs = {f.name for f in (ROOT / "assets/img/ar").iterdir()} if (ROOT / "assets/img/ar").exists() else set()
    if en_imgs != ro_imgs:
        errors.append(f"EN and RO screenshots differ: {sorted(en_imgs ^ ro_imgs)}")
    if en_imgs != ar_imgs:
        errors.append(f"EN and AR screenshots differ: {sorted(en_imgs ^ ar_imgs)}")

    # 4b. Screenshot uniqueness & non-empty integrity safeguard per language
    for lang_code in ("en", "ro", "ar"):
        lang_dir = ROOT / "assets" / "img" / lang_code
        if not lang_dir.exists():
            continue
        seen_hashes: Dict[str, str] = {}
        for img_path in sorted(lang_dir.iterdir()):
            if not img_path.is_file():
                continue
            raw_bytes = img_path.read_bytes()
            if len(raw_bytes) < 3000:
                errors.append(f"assets/img/{lang_code}/{img_path.name}: suspiciously small screenshot ({len(raw_bytes)} bytes)")
            digest = hashlib.sha256(raw_bytes).hexdigest()[:12]
            if digest in seen_hashes:
                errors.append(
                    f"assets/img/{lang_code}/{img_path.name}: byte-identical duplicate of {seen_hashes[digest]} (sha256:{digest})"
                )
            else:
                seen_hashes[digest] = img_path.name

    # Check both homepages link to the live Beta web app origin
    for rel in HOMEPAGES:
        raw = (ROOT / rel).read_text(encoding="utf-8")
        if "https://app.prionudge.com/" not in raw:
            errors.append(f"{rel}: missing link to Beta web app https://app.prionudge.com/")
        if "v0.1.21" in raw:
            errors.append(f"{rel}: contains historical feature version string 'v0.1.21'")
        for dev_stage in ("Stage 01", "Stage 02", "Stage 03", "Stage 04", "Stage 05", "Stage 06", "Etapa 01", "Etapa 02", "Etapa 03", "Etapa 04", "Etapa 05", "Etapa 06"):
            if dev_stage in raw:
                errors.append(f"{rel}: contains development-stage numbering '{dev_stage}'")

    # Check Romanian homepage and legal pages for terminology consistency
    ro_home_text = " ".join(ro_home.body_text_chunks)
    for forbidden_ro in (
        "Licență perpetuă",
        "perpetuă",
        "perpetuu",
        "Sesiune Focus",
        "Sesiunile Focus",
        "Sesiunea de focus",
        "Modul Focus",
        "Windows desktop app",
        "Download free trial",
        "Buy Founder license",
        "Frequently Asked Questions",
        "Spend less time deciding.",
    ):
        if forbidden_ro in ro_home_text:
            errors.append(f"ro/index.html contains forbidden/unnatural phrase: {forbidden_ro!r}")
    if "Licență permanentă" not in ro_home_text:
        errors.append("ro/index.html must use 'Licență permanentă'")
    ro_terms_text = (ROOT / "ro/terms.html").read_text(encoding="utf-8")
    if "perpetu" in ro_terms_text.lower():
        errors.append("ro/terms.html must replace 'perpetuă' with 'permanentă'")

    # 5. Customer-facing claims & Privacy Policy Google Calendar Bridge disclosures
    for rel in HOMEPAGES:
        text = " ".join(parsed[rel].body_text_chunks)
        for bad_claim in (
            "PrioNudge never sends your productivity data to the cloud",
            "PrioNudge nu trimite niciodată datele tale de productivitate în cloud",
            "uses the network only for signature-verified update checks and license validation.",
            "utilizează rețeaua exclusiv pentru validarea semnăturii la actualizări și verificarea licenței.",
        ):
            if bad_claim in text:
                errors.append(
                    f"{rel}: unqualified claim contradicts opt-in Google Calendar Bridge: {bad_claim!r}"
                )

    required_privacy_tokens = [
        "calendar.app.created",
        "calendar.calendarlist.readonly",
        "calendar.events.readonly",
        "DPAPI",
        "CryptProtectData",
        "policies.google.com/privacy",
        "myaccount.google.com/permissions",
        "127.0.0.1",
        "PKCE",
    ]
    for rel in PRIVACY_PAGES:
        raw = (ROOT / rel).read_text(encoding="utf-8")
        for token in required_privacy_tokens:
            if token not in raw:
                errors.append(f"{rel}: missing required Google Calendar Bridge disclosure token {token!r}")

    # 5b. Branded 404 error pages (EN, RO & AR)
    for rel, expected_lang, expected_home in ERROR_PAGES:
        full = ROOT / rel
        if not full.exists():
            errors.append(f"Missing required error page: {rel}")
            continue
        raw = full.read_text(encoding="utf-8")
        ep = parse_page(rel)
        if ep.html_lang != expected_lang:
            errors.append(f"{rel}: expected lang={expected_lang!r}, got {ep.html_lang!r}")
        if expected_lang == "ar" and ep.html_dir != "rtl":
            errors.append(f"{rel}: expected dir='rtl', got {ep.html_dir!r}")
        if not re.search(r'<meta\s+name="robots"\s+content="noindex,\s*nofollow"\s*>', raw, re.IGNORECASE):
            errors.append(f"{rel}: missing <meta name=\"robots\" content=\"noindex, nofollow\">")
        if re.search(r'http-equiv\s*=\s*["\']?refresh', raw, re.IGNORECASE):
            errors.append(f"{rel}: must not contain meta refresh redirect")
        if re.search(r"<script\b", raw, re.IGNORECASE):
            errors.append(f"{rel}: should not load JavaScript runtime dependencies")
        if ep.canonical is not None:
            errors.append(f"{rel}: 404 page should not declare a canonical link")
        if "https://app.prionudge.com/" not in raw:
            errors.append(f"{rel}: missing link to https://app.prionudge.com/")
        home_targets = {href for tag, href in ep.links if tag == "a"}
        if expected_home not in home_targets:
            errors.append(f"{rel}: missing link back to homepage {expected_home!r}")
        for tag, target in ep.links:
            if target.startswith(("http://", "https://", "mailto:", "tel:", "javascript:", "#")):
                continue
            if not target.startswith("/"):
                errors.append(f"{rel}: {tag} path {target!r} must be root-relative (start with '/')")
                continue
            path_part = urllib.parse.urlsplit(target).path.lstrip("/")
            resolved = resolve_page((ROOT / path_part).resolve())
            if not resolved.exists():
                errors.append(f"{rel}: broken root-relative {tag} path {target!r} -> {resolved}")

    # 5c. Header & footer language switcher completeness across all 12 pages (EN, RO, AR)
    all_pages_for_switchers = [(r, "ar" if r.startswith("ar/") else "ro" if r.startswith("ro/") else "en") for r in HTML_PAGES] + [
        (r, lang) for r, lang, _ in ERROR_PAGES
    ]
    for rel, page_lang in all_pages_for_switchers:
        sp = parsed.get(rel) or parse_page(rel)
        if len(sp.lang_switchers) < 2:
            errors.append(f"{rel}: expected >= 2 .lang-switcher blocks (header & footer), found {len(sp.lang_switchers)}")
            continue
        base_name = pathlib.Path(rel).name  # index.html | privacy.html | terms.html | 404.html
        expected_targets = {
            "en": (ROOT / base_name).resolve(),
            "ro": (ROOT / "ro" / base_name).resolve(),
            "ar": (ROOT / "ar" / base_name).resolve(),
        }
        page_dir = (ROOT / rel).parent
        for idx, switcher in enumerate(sp.lang_switchers, 1):
            by_lang = {item.get("lang"): item for item in switcher}
            if set(by_lang.keys()) != {"en", "ro", "ar"}:
                errors.append(f"{rel}: .lang-switcher #{idx} must offer EN, RO and AR; got {sorted(k or '' for k in by_lang)}")
                continue
            for code in ("en", "ro", "ar"):
                item = by_lang[code]
                if item.get("hreflang") != code:
                    errors.append(f"{rel}: .lang-switcher #{idx} '{code}' has mismatched hreflang={item.get('hreflang')!r}")
                if not item.get("aria_label"):
                    errors.append(f"{rel}: .lang-switcher #{idx} '{code}' missing aria-label")
                want_current = "page" if code == page_lang else None
                if item.get("aria_current") != want_current:
                    errors.append(f"{rel}: .lang-switcher #{idx} '{code}' aria-current={item.get('aria_current')!r}, expected {want_current!r}")
                href = item.get("href") or ""
                target_path = (ROOT / href.lstrip("/")) if href.startswith("/") else (page_dir / href)
                resolved = resolve_page(target_path.resolve())
                if resolved != expected_targets[code]:
                    errors.append(
                        f"{rel}: .lang-switcher #{idx} '{code}' points to {resolved.name} ({href!r}), expected equivalent {expected_targets[code]}"
                    )

    # 6. Optional live download endpoint checks
    if check_remote:
        for url in (expected_exe, expected_msi, f"{RELEASES_REPO}/releases/latest/download/latest.json"):
            try:
                status = head_status(url)
                if status != 200:
                    errors.append(f"Remote endpoint {url} returned HTTP {status}, expected 200")
            except Exception as exc:
                errors.append(f"Remote endpoint check failed for {url}: {exc}")

    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify prionudge-site release readiness.")
    parser.add_argument("--expected-version", help="Expected semver (e.g. 0.1.34). Defaults to script.js FALLBACK_VERSION.")
    parser.add_argument("--check-github-latest", action="store_true", help="Compare against live GitHub latest release API.")
    parser.add_argument("--check-remote-endpoints", action="store_true", help="Perform HTTP HEAD checks on release installers.")
    args = parser.parse_args()

    errors = verify_all(args.expected_version, args.check_github_latest, args.check_remote_endpoints)
    if errors:
        print(f"FAILED ({len(errors)} issue(s)):")
        for err in errors:
            print(f"  - {err}")
        return 1

    ver = args.expected_version or read_script_fallback_version()
    print(f"PASS: All site verification checks passed for v{ver}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
