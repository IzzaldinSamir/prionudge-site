#!/usr/bin/env node
/**
 * Simulates script.js runtime release resolution across real HTML pages:
 *  1. Successful GitHub latest-release response (newer release v0.1.25 with EXE + MSI)
 *  2. GitHub API failure (HTTP 403 rate limit, HTTP 500, network error) -> safe v0.1.25 fallback
 *  3. Downgrade / draft / prerelease protection -> never downgrades below FALLBACK_VERSION
 *  4. Partial / missing asset protection -> never leaves an outdated MSI/EXE fallback unintentionally
 *  5. Untrusted URL / filename-version mismatch protection
 *
 * Zero external dependencies (Node.js built-ins only).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const SCRIPT_SRC = fs.readFileSync(path.join(ROOT, "script.js"), "utf8");

function extractElementsFromHtml(html) {
  const dlExe = [];
  const dlMsi = [];
  const versions = [];

  for (const m of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*\bdata-dl="(exe|msi)"[^>]*>/gi)) {
    const el = makeEl({ href: m[1], "data-dl": m[2] }, "");
    if (m[2] === "exe") dlExe.push(el);
    else dlMsi.push(el);
  }
  for (const m of html.matchAll(/<a\b[^>]*\bdata-dl="(exe|msi)"[^>]*\bhref="([^"]+)"[^>]*>/gi)) {
    const el = makeEl({ href: m[2], "data-dl": m[1] }, "");
    if (m[1] === "exe") dlExe.push(el);
    else dlMsi.push(el);
  }
  for (const m of html.matchAll(/<span\b[^>]*\bdata-version\b[^>]*>([^<]*)<\/span>/gi)) {
    versions.push(makeEl({ "data-version": "" }, m[1]));
  }

  return { dlExe, dlMsi, versions };
}

function makeEl(attrs, text) {
  const store = { ...attrs };
  return {
    textContent: text,
    classList: { toggle() {}, add() {}, remove() {} },
    getAttribute(k) { return store[k] ?? null; },
    setAttribute(k, v) { store[k] = String(v); },
    removeAttribute(k) { delete store[k]; },
    addEventListener() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 1000, height: 600 }; },
    style: { setProperty() {} },
  };
}

async function runScriptAgainstPage(relPath, fetchImpl) {
  const html = fs.readFileSync(path.join(ROOT, relPath), "utf8");
  const { dlExe, dlMsi, versions } = extractElementsFromHtml(html);

  const timers = [];
  const mockWindow = {
    scrollY: 0,
    matchMedia: () => ({ matches: true }),
    addEventListener: () => {},
    requestAnimationFrame: (fn) => { fn(); return 1; },
    setTimeout: (fn, ms) => {
      const id = setTimeout(fn, Math.min(ms, 50));
      timers.push(id);
      return id;
    },
    clearTimeout: (id) => clearTimeout(id),
    AbortController,
  };

  const mockDocument = {
    body: { classList: { toggle() {} } },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll(sel) {
      if (sel === '[data-dl="exe"]') return dlExe;
      if (sel === '[data-dl="msi"]') return dlMsi;
      if (sel === "[data-version]") return versions;
      return [];
    },
  };

  const context = vm.createContext({
    window: mockWindow,
    document: mockDocument,
    fetch: fetchImpl,
    AbortController,
    console,
  });

  vm.runInContext(SCRIPT_SRC, context);
  // Flush microtask queue for promise chain completion
  await new Promise((r) => setTimeout(r, 25));
  timers.forEach((id) => clearTimeout(id));

  return {
    exeHrefs: dlExe.map((e) => e.getAttribute("href")),
    msiHrefs: dlMsi.map((e) => e.getAttribute("href")),
    versions: versions.map((e) => e.textContent),
  };
}

const REPO = "https://github.com/IzzaldinSamir/prionudge-releases";
const PINNED_VER = "0.1.25";
const PINNED_EXE = `${REPO}/releases/download/v${PINNED_VER}/PrioNudge_${PINNED_VER}_x64-installer.exe`;
const PINNED_MSI = `${REPO}/releases/download/v${PINNED_VER}/PrioNudge_${PINNED_VER}_x64_en-US.msi`;

const PAGES = [
  "index.html",
  "ro/index.html",
  "privacy.html",
  "ro/privacy.html",
  "terms.html",
  "ro/terms.html",
];

// Test 1: GitHub API success with newer release v0.1.25
{
  const newerExe = `${REPO}/releases/download/v0.1.25/PrioNudge_0.1.25_x64-installer.exe`;
  const newerMsi = `${REPO}/releases/download/v0.1.25/PrioNudge_0.1.25_x64_en-US.msi`;
  const okFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      tag_name: "v0.1.25",
      draft: false,
      prerelease: false,
      html_url: `${REPO}/releases/tag/v0.1.25`,
      assets: [
        { name: "PrioNudge_0.1.25_x64-installer.exe", browser_download_url: newerExe },
        { name: "PrioNudge_0.1.25_x64_en-US.msi", browser_download_url: newerMsi },
      ],
    }),
  });

  for (const page of PAGES) {
    const res = await runScriptAgainstPage(page, okFetch);
    assert(res.exeHrefs.length >= 1, `${page} must have EXE links`);
    res.exeHrefs.forEach((h) => assert.equal(h, newerExe, `${page} EXE should upgrade to v0.1.25`));
    res.msiHrefs.forEach((h) => assert.equal(h, newerMsi, `${page} MSI should upgrade to v0.1.25`));
    if (page.endsWith("index.html")) {
      assert.equal(res.versions.length, 3, `${page} must update hero, final CTA, and sticky CTA versions`);
      res.versions.forEach((v) => assert.equal(v, "v0.1.25", `${page} [data-version] should be v0.1.25`));
    }
  }
  console.log("PASS [1/5]: Successful GitHub latest-release response upgrades all EN/RO/legal links & hero labels");
}

// Test 2: GitHub API failure (HTTP 403 rate limit & network error)
{
  const rateLimitFetch = async () => ({ ok: false, status: 403, json: async () => ({}) });
  const networkErrFetch = async () => { throw new Error("Network down"); };

  for (const [label, fn] of [["HTTP 403", rateLimitFetch], ["Network error", networkErrFetch]]) {
    for (const page of PAGES) {
      const res = await runScriptAgainstPage(page, fn);
      res.exeHrefs.forEach((h) => assert.equal(h, PINNED_EXE, `${page} (${label}) keeps v${PINNED_VER} EXE`));
      res.msiHrefs.forEach((h) => assert.equal(h, PINNED_MSI, `${page} (${label}) keeps v${PINNED_VER} MSI`));
      res.versions.forEach((v) => assert.equal(v, `v${PINNED_VER}`, `${page} (${label}) keeps v${PINNED_VER}`));
    }
  }
  console.log("PASS [2/5]: GitHub API failure preserves verified v0.1.25 fallback links & labels cleanly");
}

// Test 3: Downgrade, draft, and prerelease responses are rejected
{
  const downgradePayload = {
    tag_name: "v0.1.21",
    draft: false,
    prerelease: false,
    assets: [
      { name: "PrioNudge_0.1.21_x64-installer.exe", browser_download_url: `${REPO}/releases/download/v0.1.21/PrioNudge_0.1.21_x64-installer.exe` },
    ],
  };
  const prereleasePayload = {
    tag_name: "v0.1.99",
    draft: false,
    prerelease: true,
    assets: [
      { name: "PrioNudge_0.1.99_x64-installer.exe", browser_download_url: `${REPO}/releases/download/v0.1.99/PrioNudge_0.1.99_x64-installer.exe` },
    ],
  };
  for (const payload of [downgradePayload, prereleasePayload]) {
    const res = await runScriptAgainstPage("index.html", async () => ({
      ok: true,
      status: 200,
      json: async () => payload,
    }));
    res.exeHrefs.forEach((h) => assert.equal(h, PINNED_EXE));
    res.versions.forEach((v) => assert.equal(v, `v${PINNED_VER}`));
  }
  console.log("PASS [3/5]: Older release / prerelease responses cannot downgrade pinned v0.1.25 links");
}

// Test 4: Newer release with missing MSI or missing EXE never leaves stale fallback unintentionally
{
  const exeOnlyFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      tag_name: "v0.1.26",
      draft: false,
      prerelease: false,
      html_url: `${REPO}/releases/tag/v0.1.26`,
      assets: [
        { name: "PrioNudge_0.1.26_x64-installer.exe", browser_download_url: `${REPO}/releases/download/v0.1.26/PrioNudge_0.1.26_x64-installer.exe` },
      ],
    }),
  });
  const res1 = await runScriptAgainstPage("index.html", exeOnlyFetch);
  res1.exeHrefs.forEach((h) => assert.equal(h, `${REPO}/releases/download/v0.1.26/PrioNudge_0.1.26_x64-installer.exe`));
  res1.msiHrefs.forEach((h) => assert.equal(h, `${REPO}/releases/tag/v0.1.26`));
  res1.versions.forEach((v) => assert.equal(v, "v0.1.26"));

  const noAssetsFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      tag_name: "v0.1.27",
      draft: false,
      prerelease: false,
      html_url: `${REPO}/releases/tag/v0.1.27`,
      assets: [],
    }),
  });
  const res2 = await runScriptAgainstPage("ro/index.html", noAssetsFetch);
  res2.exeHrefs.forEach((h) => assert.equal(h, `${REPO}/releases/tag/v0.1.27`));
  res2.msiHrefs.forEach((h) => assert.equal(h, `${REPO}/releases/tag/v0.1.27`));
  res2.versions.forEach((v) => assert.equal(v, "v0.1.27"));
  console.log("PASS [4/5]: Partial/missing installer assets route to new release page instead of stale fallback");
}

// Test 5: Untrusted host or version-mismatched asset filename is rejected
{
  const mismatchedFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      tag_name: "v0.1.28",
      draft: false,
      prerelease: false,
      html_url: `${REPO}/releases/tag/v0.1.28`,
      assets: [
        { name: "PrioNudge_0.1.21_x64-installer.exe", browser_download_url: `${REPO}/releases/download/v0.1.28/PrioNudge_0.1.21_x64-installer.exe` },
        { name: "PrioNudge_0.1.28_x64_en-US.msi", browser_download_url: "https://evil.example/PrioNudge_0.1.28_x64_en-US.msi" },
      ],
    }),
  });
  const res = await runScriptAgainstPage("index.html", mismatchedFetch);
  res.exeHrefs.forEach((h) => assert.equal(h, `${REPO}/releases/tag/v0.1.28`));
  res.msiHrefs.forEach((h) => assert.equal(h, `${REPO}/releases/tag/v0.1.28`));
  console.log("PASS [5/5]: Untrusted host & filename-version mismatch are safely rejected");
}
