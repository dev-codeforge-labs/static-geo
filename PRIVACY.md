# Privacy Policy — StaticGEO

**Effective Date:** December 25, 2026  
**Applies to:** StaticGEO Browser Extension (Chrome and Firefox, Manifest V3)

---

## 1. Summary

**StaticGEO does not collect, store externally, sell, or transmit any user data.**

All webpage analysis performed by StaticGEO executes **100% locally** inside your browser. StaticGEO is a zero-AI, zero-backend static auditor: no webpage HTML, DOM content, URLs, browsing history, personal information, or telemetry ever leaves your device.

---

## 2. Data We Do Not Collect

StaticGEO does **not** collect, transmit, or share any of the following:

- Personally identifiable information (name, email address, IP address, etc.)
- Web browsing history or visited URLs
- Website content, DOM snapshots, screenshots, or audit reports
- Authentication credentials, cookies, or session tokens
- Financial, health, location, or personal communication data
- Usage analytics, crash reports, or third-party tracking telemetry

---

## 3. How StaticGEO Processes Data Locally

### Local DOM Inspection
When you run an audit on an active tab, StaticGEO inspects the page's live DOM locally in memory to evaluate HTML semantics, heading hierarchy, Schema.org JSON-LD, clarity/answerability patterns, and interactive control accessibility. The resulting audit report exists only in temporary memory in your browser panel and is discarded when closed unless you manually export it.

### Optional Same-Origin Network Checks
StaticGEO requests optional per-origin host permissions (`http://*/*`, `https://*/*`) only when you explicitly grant access. When authorized for a given origin, your browser sends read-only HTTP `GET` requests directly to that **same origin** solely to inspect:
- `/robots.txt`
- `/llms.txt` and `/llms-full.txt`
- `/sitemap.xml` (or the sitemap URL declared in `robots.txt`, only when it is on that same origin)
- The audited page's raw initial HTML and HTTP response headers

Without that permission none of these requests are made, and redirects are never followed. These requests are sent directly from your browser to the website you are auditing with `credentials: "omit"` (no cookies or authentication headers attached) and are never proxied through or logged by any developer-owned or third-party server.

### Local Preferences Storage
StaticGEO uses the browser's `storage.local` API exclusively to save your local interface settings:
- Default panel placement (Side Panel/Sidebar, Right Panel, or Bottom Panel)
- Docked panel default width and height
- Interface scale (`Compact`, `Normal`, `Large`)
- Interface language (`English`, `Spanish`, `French`, `German`, `Italian`, `Portuguese`, or `Auto`)
- Color theme (`Auto`, `Light`, `Dark`)

In Firefox, a copy is also kept in the extension's own `localStorage` so the toolbar button can respond immediately. These preferences remain stored locally on your device.

### Manual Exports & Optional LLM Prompt Bridge
- Exporting audit results to **JSON**, **Markdown**, or **CSV** generates files locally in your browser via `Blob` URLs and saves them directly to your device.
- Clicking **Copy LLM Prompt** copies a text summary to your local clipboard only when you explicitly click the button. StaticGEO never sends anything to any AI model or external API on its own.

---

## 4. Browser Permissions Explained

| Permission | Purpose |
| --- | --- |
| `activeTab` | Grants temporary local access to the currently active webpage when you invoke StaticGEO. |
| `scripting` | Injects the bundled local content script on demand to read the live DOM, highlight selected CSS selectors, and render the optional docked panel. No remote code is loaded or executed. |
| `tabs` | Identifies the active tab's ID and URL from the Side Panel, Sidebar, DevTools (F12) panel, or Full-Tab view so audits target the right page. |
| `storage` | Saves local UI preferences in `storage.local`. |
| `sidePanel` *(Chrome)* | Displays StaticGEO inside Chrome's native Side Panel. |
| `optional_host_permissions` | Requested only upon explicit user action to audit pages from the sidebar or inspect same-origin discovery files and HTTP headers. |

---

## 5. Third-Party Services & Remote Code

StaticGEO contains **zero** third-party analytics SDKs, advertising trackers, remote scripts, or external backend dependencies.

---

## 6. Changes to This Policy

If future versions of StaticGEO change how permissions or data are handled, this Privacy Policy will be updated in this repository alongside the release notes.

---

## 7. Contact

If you have any questions regarding this Privacy Policy or StaticGEO's local-only architecture, please open an issue in the project's GitHub repository.
