//! Pages: an HTML artifact served to a sandboxed frame (plans/ARTIFACTS.md §4). Each page is
//! registered under an unguessable token for one (session, artifact, version, allowed hosts);
//! the response carries the page's own CSP, which is its only network barrier, and a script in
//! front that reports errors, blocked loads and link clicks to the app. The app serves them on
//! `artifact://localhost/<token>`, the e2e host over plain HTTP.
//!
//! What keeps a page from the app's commands is the frame's sandbox, not this module: Tauri
//! counts a registered scheme as the app's own origin, and only the invoke key, which a frame
//! without `allow-same-origin` can't read, stands between the page and every command.

use crate::artifacts;
use parking_lot::Mutex;
use std::collections::VecDeque;
use std::hash::{BuildHasher, Hasher};

/// Pages a frame may still ask for; older tokens are forgotten.
const KEEP: usize = 32;

struct Page {
    agent: String,
    file: String,
    name: String,
    index: usize,
    hosts: Vec<String>,
    /// The frame's one load is still to come (`admit`).
    unloaded: bool,
}

#[derive(Default)]
pub struct Pages {
    pages: Mutex<VecDeque<(String, Page)>>,
    /// The last page served, as `name (session file)`: logged if the web view's process dies.
    last: Mutex<Option<String>>,
}

/// A served page: status, headers and body.
pub struct Served {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

impl Pages {
    /// Register version `index` of HTML artifact `name`, allowed to load from `hosts` (bare host
    /// names, over https), and return its token.
    pub fn register(&self, agent: &str, file: &str, name: &str, index: usize, hosts: Vec<String>) -> Result<String, String> {
        let lower = name.to_ascii_lowercase();
        if !lower.ends_with(".html") && !lower.ends_with(".htm") {
            return Err(format!("{name} is not a page"));
        }
        if let Some(bad) = hosts.iter().find(|h| !valid_host(h)) {
            return Err(format!("{bad:?} is not a host name"));
        }
        let token = token();
        let mut pages = self.pages.lock();
        if pages.len() >= KEEP {
            pages.pop_front();
        }
        pages.push_back((token.clone(), Page { agent: agent.into(), file: file.into(), name: name.into(), index, hosts, unloaded: true }));
        Ok(token)
    }

    /// Whether a navigation to page `token` may go ahead: once per registration, for the frame
    /// the app made it for. The navigation guard can't tell a frame from the window, and the
    /// window must never load a page: as the top document it would get the app's invoke key.
    pub fn admit(&self, token: &str) -> bool {
        let mut pages = self.pages.lock();
        let Some((_, p)) = pages.iter_mut().find(|(t, p)| t == token && p.unloaded) else { return false };
        p.unloaded = false;
        true
    }

    /// The response for a request to `token` (the URL's path without its `/`).
    pub fn serve(&self, token: &str) -> Served {
        let found = self.pages.lock().iter().find(|(t, _)| t == token).map(|(_, p)| (p.agent.clone(), p.file.clone(), p.name.clone(), p.index, p.hosts.clone()));
        let Some((agent, file, name, index, hosts)) = found else {
            return Served { status: 404, headers: base_headers("default-src 'none'".into()), body: b"Not found".to_vec() };
        };
        *self.last.lock() = Some(format!("{name} ({file})"));
        match artifacts::version_text(&agent, &file, &name, index) {
            Ok(html) => Served { status: 200, headers: base_headers(csp(&hosts)), body: with_prelude(&html).into_bytes() },
            Err(e) => Served { status: 404, headers: base_headers("default-src 'none'".into()), body: e.into_bytes() },
        }
    }

    pub fn last(&self) -> Option<String> {
        self.last.lock().clone()
    }
}

fn base_headers(csp: String) -> Vec<(&'static str, String)> {
    vec![
        ("Content-Type", "text/html; charset=utf-8".into()),
        ("Content-Security-Policy", csp),
        ("Cache-Control", "no-store".into()),
        ("X-Content-Type-Options", "nosniff".into()),
        ("Referrer-Policy", "no-referrer".into()),
    ]
}

/// 128 bits from two hashers std seeds from the system's random source; no dependency needed.
fn token() -> String {
    let half = || std::collections::hash_map::RandomState::new().build_hasher().finish();
    format!("{:016x}{:016x}", half(), half())
}

/// A bare host name, optionally with a port: nothing that could end or extend a CSP directive.
fn valid_host(h: &str) -> bool {
    let (name, port) = h.split_once(':').unwrap_or((h, "1"));
    !name.is_empty()
        && name.len() <= 253
        && name.split('.').all(|l| !l.is_empty() && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'))
        && port.parse::<u16>().is_ok_and(|p| p > 0)
}

/// No network at all, inline script and style (with `eval`, which libraries carried inline
/// use), images, fonts and media from `data:`/`blob:`; `hosts` the user allowed join every
/// fetching directive, over https only.
fn csp(hosts: &[String]) -> String {
    let allowed: String = hosts.iter().map(|h| format!(" https://{h}")).collect();
    let connect = if hosts.is_empty() { " 'none'".to_string() } else { allowed.clone() };
    format!(
        "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'{allowed}; style-src 'unsafe-inline'{allowed}; \
         img-src data: blob:{allowed}; font-src data:{allowed}; media-src data: blob:{allowed}; connect-src{connect}; worker-src blob:; \
         form-action 'none'; base-uri 'none'"
    )
}

/// The script in front of every page. It reports uncaught errors, unhandled rejections, what
/// the page writes to its console and loads the CSP blocked, turns clicks on web links into a
/// request the app confirms, and gives pages an in-memory `localStorage`/`sessionStorage`,
/// since the sandbox makes the real ones throw. It runs before the page, so the page can't
/// remove its listeners first.
///
/// Point at… (plans/W14-artifacts.md §3.5): the app posts `pick`, and until the next click or
/// Escape the pointer's events stop at the window, before any listener of the page's; the
/// element under the click is reported as its path, text and HTML, and the page never sees it.
///
/// WebKit hides an uncaught error's text from a sandboxed page's own `error` event ("Script
/// error."), so callbacks handed to timers, frames and event listeners are wrapped to report
/// what they throw, then rethrow it; the `error` event that follows is then skipped. An error in
/// a page's top-level script still arrives as "Script error.".
const PRELUDE: &str = r#"<script>(() => {
const post = m => { try { parent.postMessage(Object.assign({ ompi: 'artifact' }, m), '*') } catch {} }
const cut = s => String(s).slice(0, 2000)
const show = v => {
  if (typeof v === 'string') return v
  if (v instanceof Error) return v.stack || v.name + ': ' + v.message
  try { const s = JSON.stringify(v); return s === undefined ? String(v) : s } catch { return String(v) }
}
for (const level of ['log', 'info', 'debug', 'warn', 'error']) {
  const o = console[level]
  console[level] = function (...a) { post({ kind: 'log', level, text: cut(a.map(show).join(' ')) }); return o.apply(console, a) }
}
let caught = 0
const guard = f => typeof f !== 'function' ? f : function (...a) {
  try { return f.apply(this, a) } catch (err) { caught++; post({ kind: 'error', text: cut(err && err.stack ? err.name + ': ' + err.message + '\n' + err.stack : err) }); throw err }
}
for (const n of ['setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask']) {
  const o = window[n]
  window[n] = function (f, ...a) { return o.call(window, guard(f), ...a) }
}
const wrapped = new WeakMap()
const add = EventTarget.prototype.addEventListener
const remove = EventTarget.prototype.removeEventListener
EventTarget.prototype.addEventListener = function (t, f, o) {
  if (typeof f === 'function') { if (!wrapped.has(f)) wrapped.set(f, guard(f)); f = wrapped.get(f) }
  return add.call(this, t, f, o)
}
EventTarget.prototype.removeEventListener = function (t, f, o) { return remove.call(this, t, typeof f === 'function' && wrapped.get(f) || f, o) }
add.call(window, 'error', e => {
  if (caught && e.message === 'Script error.') { caught--; return }
  post({ kind: 'error', text: cut(e.message + (e.lineno ? ' (line ' + e.lineno + ')' : '')) })
})
add.call(window, 'unhandledrejection', e => post({ kind: 'error', text: cut(e.reason && e.reason.stack || e.reason) }))
add.call(document, 'securitypolicyviolation', e => post({ kind: 'blocked', url: cut(e.blockedURI), directive: cut(e.effectiveDirective) }))
add.call(document, 'click', e => {
  const a = e.target && e.target.closest && e.target.closest('a[href]')
  if (!a || !/^https?:/i.test(a.href)) return
  e.preventDefault()
  post({ kind: 'link', url: cut(a.href) })
}, true)
let picking = false
let lit = null
let litOutline = ''
const light = el => {
  if (lit) { lit.style.outline = litOutline; if (!lit.getAttribute('style')) lit.removeAttribute('style') }
  lit = el
  if (el) { litOutline = el.style.outline; el.style.outline = '2px solid #f97316' }
}
const plain = s => /^[\w-]+$/.test(s)
const nameOf = el => {
  if (el.id && plain(el.id)) return el.localName + '#' + el.id
  const cls = [...el.classList].filter(plain).slice(0, 3)
  const same = el.parentElement ? [...el.parentElement.children].filter(c => c.localName === el.localName) : []
  return el.localName + (cls.length ? '.' + cls.join('.') : '') + (same.length > 1 ? ':nth-of-type(' + (same.indexOf(el) + 1) + ')' : '')
}
const pathOf = el => {
  const parts = []
  for (let e = el; e && e !== document.documentElement && parts.length < 6; e = e.parentElement) {
    parts.unshift(nameOf(e))
    if (e.id && plain(e.id)) break
  }
  return parts.join(' > ')
}
const endPick = () => { picking = false; light(null); document.documentElement.style.cursor = '' }
add.call(window, 'message', e => {
  if (e.source !== parent || !e.data || e.data.ompi !== 'artifact' || e.data.kind !== 'pick') return
  if (e.data.on) { picking = true; document.documentElement.style.cursor = 'crosshair' } else endPick()
})
for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'mouseover', 'keydown']) add.call(window, t, e => {
  if (!picking) return
  if (t === 'keydown') { if (e.key === 'Escape') { endPick(); post({ kind: 'picked' }) } return }
  e.preventDefault()
  e.stopImmediatePropagation()
  const el = e.target && e.target.nodeType === 1 ? e.target : null
  if (t === 'mouseover') light(el)
  else if (t === 'click' && el) {
    endPick()
    const html = el.outerHTML
    post({ kind: 'picked', path: pathOf(el), text: cut((el.innerText || '').trim()), html: html.length > 1500 ? html.slice(0, 1500) + '…' : html })
  }
}, true)
const memory = () => {
  const d = new Map()
  return { getItem: k => d.has(String(k)) ? d.get(String(k)) : null, setItem: (k, v) => { d.set(String(k), String(v)) }, removeItem: k => { d.delete(String(k)) }, clear: () => d.clear(), key: i => [...d.keys()][i] ?? null, get length() { return d.size } }
}
for (const n of ['localStorage', 'sessionStorage']) {
  try { window[n].length } catch { try { Object.defineProperty(window, n, { value: memory(), configurable: true }) } catch {} }
}
})()</script>"#;

/// `html` with the prelude first in its head: after `<head …>`, else after `<html …>`, else
/// after the doctype, else at the start. Never before the doctype, which would put the page in
/// quirks mode.
fn with_prelude(html: &str) -> String {
    // Byte offsets in `lower` are offsets in `html`: ASCII lowercasing keeps every length.
    let lower = html.to_ascii_lowercase();
    let at = tag_end(&lower, "<head")
        .or_else(|| tag_end(&lower, "<html"))
        .or_else(|| lower.trim_start().starts_with("<!doctype").then(|| tag_end(&lower, "<!doctype")).flatten())
        .unwrap_or(0);
    format!("{}{PRELUDE}{}", &html[..at], &html[at..])
}

/// Just past the first `tag` that is the whole tag name (`<head`, not `<header`).
fn tag_end(lower: &str, tag: &str) -> Option<usize> {
    let mut from = 0;
    while let Some(i) = lower[from..].find(tag).map(|i| i + from) {
        if matches!(lower.as_bytes().get(i + tag.len()), Some(b'>' | b' ' | b'\t' | b'\n' | b'\r')) {
            return lower[i..].find('>').map(|j| i + j + 1);
        }
        from = i + tag.len();
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_prelude_goes_first_in_the_head_and_never_before_the_doctype() {
        let p = |h: &str| with_prelude(h).replace(PRELUDE, "|P|");
        assert_eq!(p("<!doctype html><html lang=en><head><title>x</title></head>"), "<!doctype html><html lang=en><head>|P|<title>x</title></head>");
        assert_eq!(p("<!DOCTYPE html>\n<HTML><body>x"), "<!DOCTYPE html>\n<HTML>|P|<body>x");
        assert_eq!(p("<!doctype html><p>x"), "<!doctype html>|P|<p>x");
        assert_eq!(p("<p>bare</p>"), "|P|<p>bare</p>");
        // A `<header>` element is not the head.
        assert_eq!(p("<!doctype html><header>h</header>"), "<!doctype html>|P|<header>h</header>");
    }

    #[test]
    fn the_csp_allows_no_network_but_the_hosts_given() {
        let none = csp(&[]);
        assert!(none.starts_with("default-src 'none';"));
        assert!(none.contains("connect-src 'none';"));
        assert!(!none.contains("https:"));
        let some = csp(&["cdn.jsdelivr.net".into(), "localhost:8443".into()]);
        assert!(some.contains("script-src 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net https://localhost:8443;"));
        assert!(some.contains("connect-src https://cdn.jsdelivr.net https://localhost:8443;"));
    }

    #[test]
    fn hosts_cannot_inject_into_the_csp() {
        for bad in ["", "a b", "a;script-src *", "*", "*.cdn.com", "https://x.com", "x.com/", "X.com", "x..com", "x.com:0", "x.com:99999", "'self'"] {
            assert!(!valid_host(bad), "{bad:?} passed");
        }
        for good in ["cdn.jsdelivr.net", "esm.sh", "localhost:8443", "a-b.c0.io"] {
            assert!(valid_host(good), "{good:?} failed");
        }
        assert!(Pages::default().register("/a", "/f.jsonl", "p.html", 0, vec!["x.com;".into()]).is_err());
    }

    #[test]
    fn only_registered_pages_are_served() {
        let pages = Pages::default();
        assert!(pages.register("/a", "/f.jsonl", "notes.md", 0, vec![]).is_err(), "only HTML is a page");
        let t = pages.register("/a", "/f.jsonl", "p.html", 0, vec![]).unwrap();
        assert_eq!(t.len(), 32);
        assert_ne!(t, pages.register("/a", "/f.jsonl", "p.html", 0, vec![]).unwrap());
        assert_eq!(pages.serve("nope").status, 404);
        // Registered, but the session file isn't in a store: still not served.
        assert_eq!(pages.serve(&t).status, 404);
        // One navigation per registration: the frame's load, never a second (the window's).
        assert!(pages.admit(&t));
        assert!(!pages.admit(&t));
        assert!(!pages.admit("nope"));
        for _ in 0..KEEP {
            pages.register("/a", "/f.jsonl", "p.html", 0, vec![]).unwrap();
        }
        assert!(pages.pages.lock().iter().all(|(k, _)| *k != t), "old tokens are forgotten");
    }

    #[test]
    fn a_registered_page_is_served_with_its_csp_and_prelude() {
        let base = std::env::temp_dir().join(format!("ompi-pages-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let project = base.join("sessions/-proj");
        std::fs::create_dir_all(project.join("s1/local/artifacts")).unwrap();
        std::fs::write(project.join("s1.jsonl"), "{}\n").unwrap();
        std::fs::write(project.join("s1/local/artifacts/chart.html"), "<!doctype html><head></head><body>chart").unwrap();
        let agent = base.to_string_lossy().into_owned();
        let file = project.join("s1.jsonl").to_string_lossy().into_owned();
        let pages = Pages::default();
        let t = pages.register(&agent, &file, "chart.html", 0, vec!["esm.sh".into()]).unwrap();
        let s = pages.serve(&t);
        assert_eq!(s.status, 200);
        let header = |k: &str| s.headers.iter().find(|(h, _)| *h == k).map(|(_, v)| v.as_str());
        assert!(header("Content-Security-Policy").unwrap().contains("https://esm.sh"));
        assert_eq!(header("Cache-Control"), Some("no-store"));
        assert!(String::from_utf8(s.body).unwrap().starts_with(&format!("<!doctype html><head>{PRELUDE}</head><body>chart")));
        assert_eq!(pages.last().as_deref(), Some(format!("chart.html ({file})").as_str()));
        std::fs::remove_dir_all(&base).unwrap();
    }
}
