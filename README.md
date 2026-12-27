# PrioNudge — landing site

Marketing site for [PrioNudge](https://github.com/IzzaldinSamir/prionudge-releases),
a task planner for Windows with a web app in Beta. English and Romanian.

Plain HTML, CSS and a small amount of vanilla JavaScript. No build step, no
dependencies, no backend, no analytics, no cookies.

## Files

```
index.html          English landing page
privacy.html        English privacy policy
terms.html          English software terms of service
ro/
  index.html        Romanian landing page
  privacy.html      Romanian privacy policy
  terms.html        Romanian software terms of service
  404.html          Romanian error page
404.html            English error page
styles.css          design system + layout
script.js           nav backdrop, reveal-on-scroll, latest-release lookup
robots.txt
sitemap.xml
llms.txt            short plain-text product facts for AI tools
.github/
  scripts/
    verify_site.py        automated site verification (versions, links, translations, privacy claims)
    test_release_script.mjs  simulated GitHub API success/failure/fallback-guard tests
  workflows/
    verify-site.yml       CI verification gate on PRs and pushes to main
assets/
  favicon.svg       the PrioNudge app mark (icons and inline marks are generated: run `node scripts/generate_icons.cjs --site <this folder>` in the app repository)
  fonts/
    geist-variable.woff2
  img/
    en/  ro/            real app screenshots, same file names in both languages
    og-en.jpg  og-ro.jpg  social preview cards, 1200x630
```

## Preview locally

```bash
cd prionudge-site
python -m http.server 8080
# then open http://localhost:8080
```

Links to the legal pages use the live addresses (`/privacy`, not `/privacy.html`).
Python's server and `file://` do not resolve those, so open `privacy.html`
directly, or use a server with clean URLs such as `npx serve`.

## Automated verification

```bash
python .github/scripts/verify_site.py --expected-version 0.1.34
node .github/scripts/test_release_script.mjs
```

Checks current-release versions, EXE/MSI download fallbacks, JSON-LD metadata,
localized screenshots, claims the Terms do not support, internal links and
assets, EN/RO translation parity, and simulated GitHub latest-release success/failure behavior.

## Deploying

The production site is https://prionudge.com/. The existing Cloudflare Pages
project **prionudge-site** is connected to `IzzaldinSamir/prionudge-site` and
automatically deploys `main`, with no build command and the repository root as
the output directory. Keep using this project for domain and site changes.

`prionudge.com`, `www.prionudge.com`, and `prionudge.ezzulddin.com` are custom
domains on the same project. Cloudflare Single Redirect rules match only
`www.prionudge.com` (in the `prionudge.com` zone) and
`prionudge.ezzulddin.com` (in the `ezzulddin.com` zone). Both return **301** to
`concat("https://prionudge.com", http.request.uri.path)`, with **Preserve query
string** enabled. Attach and verify the apex domain before enabling redirects;
keep the old hostname attached. Do not create a second project or deployment.

Cloudflare Pages redirects `/privacy.html` to `/privacy`, so canonical links,
hreflang, the sitemap and internal links all use the address without `.html`.

Browsers keep `styles.css` and `script.js` for up to four hours. Both are linked
with `?v=<hash>`; after editing either file, run `verify_site.py` and copy the hash
it prints into the pages.

Support addresses sit inside `<!--email_off-->` comments. Without them,
Cloudflare replaces the address with "[email protected]" for anyone, including
search and AI crawlers, that does not run JavaScript.

Structured data on both homepages describes the same entities: the site, the
Windows app (`https://prionudge.com/#app`), the web app and the developer
(`https://ezzulddin.com/#person`). The portfolio uses the same two identifiers.
Keep them stable, and add ratings or reviews only if real ones are on the page. The social images are
`assets/img/og-en.jpg` and `assets/img/og-ro.jpg`. The JSON-LD `downloadUrl` remains the
GitHub release installer URL, and the author's personal URL stays unchanged.

Website DNS coexists with Cloudflare Email Routing for `support@prionudge.com`.
Preserve the existing MX, SPF/TXT, DKIM records, destination address, and support
routing rule when changing website domains. Do not use wildcard DNS changes.

## Support

Public support and privacy questions: `support@prionudge.com`.

## Download links

The buttons ship with pinned `v0.1.34` asset URLs so they work with JavaScript
disabled. On load, `script.js` asks the GitHub API for the latest release in
`IzzaldinSamir/prionudge-releases`, validates that the release is a non-draft,
non-prerelease version equal to or newer than `FALLBACK_VERSION` with trusted
matching `_x64-installer.exe` / `.msi` assets, and rewrites `[data-dl]` links and
`[data-version]` labels (including the EN and RO hero eyebrows). If a newer
release exists without a matching installer asset, download buttons point to the
new release page rather than silently serving an outdated binary. If the API
request fails — offline, rate limited, or blocked — the pinned `v0.1.34` links
stand.

A plain `releases/latest/download/<file>` URL is deliberately *not* used: the
installer filename contains the version, so that path breaks the moment a new
release is published.

To change the version advertised as the fallback, update these places (and run
`python .github/scripts/verify_site.py --expected-version <X.Y.Z>`):

- `index.html` and `ro/index.html` — every `data-dl="exe"` / `data-dl="msi"`
  href, every `<span data-version>` element (hero eyebrow, final CTA), and `softwareVersion` / `downloadUrl` in the JSON-LD block
- `script.js` — `FALLBACK_VERSION`
- `privacy.html`, `terms.html`, `ro/privacy.html`, and `ro/terms.html` — header
  download links
- Alt text and captions never name a version. Replace the screenshots in both
  languages when the views they show change.

## Notes

- The PrioNudge source repository is private; all GitHub links point to the
  public `prionudge-releases` repository. If the source repo is made public
  later, it is a single find-and-replace in `index.html`, `ro/index.html`, and `script.js`.
- The Windows installers are not Authenticode-signed, so the copy says the
  *update* bundle is signature-verified (which it is — Tauri minisign) rather
  than claiming a signed installer.
- Screenshots are captured from the real application UI with synthetic data in
  an isolated profile, not mocked up.
- `geist-variable.woff2` is the font the desktop app itself uses; Geist is
  licensed under the SIL Open Font License 1.1.

- PrioNudge is launched under a paid **Founder Early Access** license at
  **€14.99 one-time** (perpetual license for the purchased version, up to three
  activations, no subscription, no lifetime-updates promise). Every download
  includes a full 14-day local trial with no account required.
- Checkout is powered by Creem as Merchant of Record.
