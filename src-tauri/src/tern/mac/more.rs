//! The browser ops omp sends that ompi didn't answer, done as Tern does them: cookies, PDF,
//! downloads, file choosers, HTTP sign-in and untrusted certificates. omp's WebKit-host-only ops
//! (`identity`, `fileAccess`) and the optional engine features it probes for (`dom`, `console`,
//! `network`, `responsive`) stay out, as they are out of Tern: omp works without them.

use super::*;
use objc2::encode::{Encode, Encoding};
use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
use objc2_foundation::{
    NSArray, NSDate, NSHTTPCookie, NSHTTPCookieDomain, NSHTTPCookieExpires, NSHTTPCookieName, NSHTTPCookiePath,
    NSHTTPCookieSameSiteLax, NSHTTPCookieSameSitePolicy, NSHTTPCookieSameSiteStrict, NSHTTPCookieSecure, NSHTTPCookieValue,
    NSMutableDictionary, NSURLAuthenticationChallenge, NSURLCredential, NSURLCredentialPersistence, NSURLSessionAuthChallengeDisposition,
};
use objc2_web_kit::{WKDownload, WKHTTPCookieStore, WKNavigationResponse, WKOpenPanelParameters, WKPDFConfiguration};
use std::cell::Cell;
use std::path::PathBuf;
use std::ptr::NonNull;
use std::rc::Rc;

/// A page's settings for these ops.
#[derive(Default)]
pub(super) struct More {
    /// Where downloads go (`downloads`); without one a page's download doesn't start.
    downloads: Option<PathBuf>,
    /// The files the page's next chooser gets (`files`), once.
    files: Option<Vec<String>>,
    /// The name and password an HTTP sign-in gets (`credentials`).
    credentials: Option<(String, String)>,
    /// Untrusted certificates are accepted (`insecure`).
    insecure: bool,
}

/// The settings ops; `None` for an op this file doesn't know.
pub(super) fn sync(block: u64, op: &str, req: &Value) -> Option<Answer> {
    let set = |f: &dyn Fn(&mut More) -> Result<(), Fail>| with_slot(block, |s| f(&mut s.more)).map(|()| json!({}));
    Some(match op {
        "downloads" => {
            let dir = req["dir"].as_str().map(PathBuf::from);
            if let Some(d) = &dir {
                if let Err(e) = std::fs::create_dir_all(d) {
                    return Some(Err(Fail::new("failed", format!("{}: {e}", d.display()))));
                }
            }
            set(&|m| {
                m.downloads = dir.clone();
                Ok(())
            })
        }
        "files" => {
            let paths = req["paths"].as_array().map(|a| a.iter().filter_map(|p| p.as_str().map(str::to_owned)).collect());
            set(&|m| {
                m.files = paths.clone();
                Ok(())
            })
        }
        "credentials" => {
            let pair = req["username"].as_str().zip(req["password"].as_str()).map(|(u, p)| (u.to_owned(), p.to_owned()));
            set(&|m| {
                m.credentials = pair.clone();
                Ok(())
            })
        }
        "insecure" => set(&|m| {
            m.insecure = req["value"].as_bool().unwrap_or(false);
            Ok(())
        }),
        _ => return None,
    })
}

fn obj<T: objc2::Message>(o: &T) -> &AnyObject {
    // Every Objective-C object is an AnyObject.
    unsafe { &*(o as *const T as *const AnyObject) }
}

fn store(block: u64) -> Result<Retained<WKHTTPCookieStore>, Fail> {
    let web = web_of(block)?;
    Ok(unsafe { web.configuration().websiteDataStore().httpCookieStore() })
}

/// Where a completion block sends its answer, once.
type Reply = Rc<RefCell<Option<oneshot::Sender<Answer>>>>;
fn once() -> (Reply, oneshot::Receiver<Answer>) {
    let (tx, rx) = oneshot::channel();
    (Rc::new(RefCell::new(Some(tx))), rx)
}
fn answer(tx: &Reply, a: Answer) {
    if let Some(tx) = tx.borrow_mut().take() {
        let _ = tx.send(a);
    }
}

fn cookie_json(c: &NSHTTPCookie) -> Value {
    let same = c.sameSitePolicy().map(|p| p.to_string().to_lowercase());
    json!({
        "name": c.name().to_string(),
        "value": c.value().to_string(),
        "domain": c.domain().to_string(),
        "path": c.path().to_string(),
        "expires": c.expiresDate().map_or(-1.0, |d| d.timeIntervalSince1970()),
        "httpOnly": c.isHTTPOnly(),
        "secure": c.isSecure(),
        // WebKit, unlike Chromium, sends a cookie with no SameSite attribute everywhere: None.
        "sameSite": match same.as_deref() { Some("strict") => "Strict", Some("lax") => "Lax", _ => "None" },
    })
}

/// `cookies`: every cookie the page's store holds; omp filters by URL.
pub(super) fn cookies(block: u64) -> Result<oneshot::Receiver<Answer>, Fail> {
    let store = store(block)?;
    let (tx, rx) = once();
    let done = RcBlock::new(move |list: NonNull<NSArray<NSHTTPCookie>>| {
        let list = unsafe { list.as_ref() };
        answer(&tx, Ok(json!({ "cookies": list.iter().map(|c| cookie_json(&c)).collect::<Vec<_>>() })));
    });
    unsafe { store.getAllCookies(&done) };
    Ok(rx)
}

/// `setCookie`: one cookie, as omp shapes it (`expires` in seconds or null for the session).
pub(super) fn set_cookie(block: u64, req: &Value) -> Result<oneshot::Receiver<Answer>, Fail> {
    let c = &req["cookie"];
    let text = |k: &str| c[k].as_str().ok_or_else(|| Fail::new("invalid", format!("setCookie needs the cookie's {k}")));
    let props = NSMutableDictionary::<NSString, AnyObject>::new();
    let put = |k: &NSString, v: &AnyObject| props.insert(k, v);
    unsafe {
        put(NSHTTPCookieName, obj(&*ns(text("name")?)));
        put(NSHTTPCookieValue, obj(&*ns(c["value"].as_str().unwrap_or_default())));
        put(NSHTTPCookieDomain, obj(&*ns(text("domain")?)));
        put(NSHTTPCookiePath, obj(&*ns(c["path"].as_str().unwrap_or("/"))));
        if let Some(at) = c["expires"].as_f64() {
            put(NSHTTPCookieExpires, obj(&*NSDate::dateWithTimeIntervalSince1970(at)));
        }
        if c["secure"].as_bool() == Some(true) {
            put(NSHTTPCookieSecure, obj(&*ns("TRUE")));
        }
        match c["sameSite"].as_str() {
            Some("Strict") => put(NSHTTPCookieSameSitePolicy, obj(NSHTTPCookieSameSiteStrict)),
            Some("Lax") => put(NSHTTPCookieSameSitePolicy, obj(NSHTTPCookieSameSiteLax)),
            _ => {}
        }
    }
    // Foundation has no constant for it; this is the key NSHTTPCookie reads.
    if c["httpOnly"].as_bool() == Some(true) {
        put(&ns("HttpOnly"), obj(&*ns("TRUE")));
    }
    let cookie = unsafe { NSHTTPCookie::cookieWithProperties(&props) }.ok_or_else(|| Fail::new("invalid", "that cookie isn't one WebKit takes"))?;
    let store = store(block)?;
    let (tx, rx) = once();
    let done = RcBlock::new(move || answer(&tx, Ok(json!({}))));
    unsafe { store.setCookie_completionHandler(&cookie, Some(&done)) };
    Ok(rx)
}

/// `deleteCookie`: the cookies with that name, domain and path.
pub(super) fn delete_cookie(block: u64, req: &Value) -> Result<oneshot::Receiver<Answer>, Fail> {
    let (name, domain, path) = (req["name"].as_str().unwrap_or_default().to_owned(), req["domain"].as_str().map(str::to_owned), req["path"].as_str().map(str::to_owned));
    let store = store(block)?;
    let (tx, rx) = once();
    let held = store.clone();
    let done = RcBlock::new(move |list: NonNull<NSArray<NSHTTPCookie>>| {
        let list = unsafe { list.as_ref() };
        let gone: Vec<_> = list
            .iter()
            .filter(|c| c.name().to_string() == name && domain.as_ref().is_none_or(|d| *d == c.domain().to_string()) && path.as_ref().is_none_or(|p| *p == c.path().to_string()))
            .collect();
        if gone.is_empty() {
            return answer(&tx, Ok(json!({})));
        }
        let left = Rc::new(Cell::new(gone.len()));
        for c in gone {
            let (tx, left) = (tx.clone(), left.clone());
            let each = RcBlock::new(move || {
                left.set(left.get() - 1);
                if left.get() == 0 {
                    answer(&tx, Ok(json!({})));
                }
            });
            unsafe { held.deleteCookie_completionHandler(&c, Some(&each)) };
        }
    });
    unsafe { store.getAllCookies(&done) };
    Ok(rx)
}

/// `pdf`: the whole document, `width` by `height` CSS pixels, as one page.
// shortcut: one tall page, not printed pages; use a print operation if a PDF needs pagination.
pub(super) fn pdf(mtm: MainThreadMarker, block: u64, width: f64, height: f64) -> Result<oneshot::Receiver<Answer>, Fail> {
    let web = web_of(block)?;
    let config = unsafe { WKPDFConfiguration::new(mtm) };
    unsafe { config.setRect(NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(width, height))) };
    let (tx, rx) = once();
    let done = RcBlock::new(move |data: *mut NSData, error: *mut NSError| {
        let a = match (unsafe { data.as_ref() }, unsafe { error.as_ref() }) {
            (Some(d), _) => Ok(json!({ "data": base64::engine::general_purpose::STANDARD.encode(d.to_vec()) })),
            (None, Some(e)) => Err(Fail::new("failed", e.localizedDescription().to_string())),
            _ => Err(Fail::new("failed", "the page made no PDF")),
        };
        answer(&tx, a);
    });
    unsafe { web.createPDFWithConfiguration_completionHandler(Some(&config), &done) };
    Ok(rx)
}

/// The most pixels a full-page picture has on its longest side, as Chromium caps it; a taller
/// page is drawn smaller.
const FULL_MAX: f64 = 16_384.0;

/// `capture` with `full`: the whole document (`doc`, CSS pixels), or `rect` of it in document
/// coordinates. WebKit's PDF of the page (screen styles, not print) is drawn at the asked scale, so
/// nothing is resized or scrolled and the page doesn't reflow.
pub(super) fn full_capture(mtm: MainThreadMarker, block: u64, doc: (f64, f64), req: &Value) -> Result<oneshot::Receiver<Answer>, Fail> {
    let web = web_of(block)?;
    let (vw, vh) = with_slot(block, |s| Ok(s.viewport))?;
    let r = &req["rect"];
    let rect = match (r["x"].as_f64(), r["y"].as_f64(), r["width"].as_f64(), r["height"].as_f64()) {
        (Some(x), Some(y), Some(w), Some(h)) if w > 0.0 && h > 0.0 => NSRect::new(NSPoint::new(x, y), NSSize::new(w, h)),
        // The document's own width: past it is the scroll bar, which the PDF leaves white.
        _ => NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(if doc.0 > 0.0 { doc.0 } else { vw }, doc.1.max(vh))),
    };
    let asked = req["scale"].as_f64().filter(|s| *s > 0.0).unwrap_or(1.0);
    let scale = asked.min(FULL_MAX / rect.size.width.max(rect.size.height));
    let png = req["format"].as_str() == Some("png");
    let quality = req["quality"].as_f64().unwrap_or(80.0).clamp(1.0, 100.0) / 100.0;
    let config = unsafe { WKPDFConfiguration::new(mtm) };
    unsafe { config.setRect(rect) };
    let (tx, rx) = once();
    let done = RcBlock::new(move |data: *mut NSData, error: *mut NSError| {
        let a = match (unsafe { data.as_ref() }, unsafe { error.as_ref() }) {
            (Some(d), _) => NSImage::initWithData(<NSImage as objc2::AllocAnyThread>::alloc(), d)
                .and_then(|image| encode(&image, (rect.size.width * scale, rect.size.height * scale), png, quality))
                .ok_or_else(|| Fail::new("failed", "the page drew no frame")),
            (None, Some(e)) => Err(Fail::new("failed", e.localizedDescription().to_string())),
            _ => Err(Fail::new("failed", "the page drew no frame")),
        };
        answer(&tx, a);
    });
    unsafe { web.createPDFWithConfiguration_completionHandler(Some(&config), &done) };
    Ok(rx)
}

// ── Downloads ─────────────────────────────────────────────────────────────────────────────

struct Download {
    block: u64,
    id: u64,
    url: String,
    path: Option<PathBuf>,
}

thread_local! {
    /// Downloads in progress, by their WKDownload's address.
    static DOWNLOADS: RefCell<HashMap<usize, Download>> = RefCell::new(HashMap::new());
    static NEXT: Cell<u64> = const { Cell::new(0) };
}

fn key(d: &WKDownload) -> usize {
    d as *const WKDownload as usize
}

/// Whether a page's download starts: only once omp has said where downloads go.
pub(super) fn downloads_on(block: u64) -> bool {
    with_slot(block, |s| Ok(s.more.downloads.is_some())).unwrap_or(false)
}

/// A response the page should save rather than show: one the view can't show, or one the server
/// sends as an attachment.
pub(super) fn is_download(response: &WKNavigationResponse) -> bool {
    if !unsafe { response.canShowMIMEType() } {
        return true;
    }
    let r = unsafe { response.response() };
    if !r.isKindOfClass(objc2::class!(NSHTTPURLResponse)) {
        return false;
    }
    let disposition: Option<Retained<NSString>> = unsafe { msg_send![&*r, valueForHTTPHeaderField: &*ns("Content-Disposition")] };
    disposition.is_some_and(|d| d.to_string().trim_start().to_lowercase().starts_with("attachment"))
}

/// A navigation became `download`: it is told to the page's events as it goes.
pub(super) fn started(block: u64, logs: &Logs, download: &WKDownload) {
    let url = unsafe { download.originalRequest() }.and_then(|r| r.URL()).and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default();
    let id = NEXT.with(|n| {
        n.set(n.get() + 1);
        n.get()
    });
    logs.push(block, "download", json!({ "id": id, "url": url, "state": "started" }));
    DOWNLOADS.with(|d| d.borrow_mut().insert(key(download), Download { block, id, url, path: None }));
}

/// Where a download goes: omp's folder, under the name the server suggests, made unique.
pub(super) fn destination(download: &WKDownload, suggested: &str) -> Option<PathBuf> {
    DOWNLOADS.with(|d| {
        let mut d = d.borrow_mut();
        let entry = d.get_mut(&key(download))?;
        let dir = with_slot(entry.block, |s| Ok(s.more.downloads.clone())).ok().flatten()?;
        let name = std::path::Path::new(suggested).file_name().map(|n| n.to_string_lossy().into_owned()).filter(|n| !n.is_empty()).unwrap_or_else(|| "download".into());
        let (stem, ext) = match name.rsplit_once('.') {
            Some((s, e)) if !s.is_empty() => (s.to_owned(), format!(".{e}")),
            _ => (name.clone(), String::new()),
        };
        let mut path = dir.join(&name);
        let mut n = 1;
        while path.exists() {
            path = dir.join(format!("{stem} ({n}){ext}"));
            n += 1;
        }
        entry.path = Some(path.clone());
        Some(path)
    })
}

/// A download ended: `error` when it failed.
pub(super) fn ended(logs: &Logs, download: &WKDownload, error: Option<String>) {
    let Some(entry) = DOWNLOADS.with(|d| d.borrow_mut().remove(&key(download))) else { return };
    let path = entry.path.map(|p| p.to_string_lossy().into_owned());
    let event = match error {
        None => json!({ "id": entry.id, "url": entry.url, "path": path, "state": "finished" }),
        Some(e) => json!({ "id": entry.id, "url": entry.url, "path": path, "state": "failed", "error": e }),
    };
    logs.push(entry.block, "download", event);
}

// ── Choosers, sign-in, certificates ───────────────────────────────────────────────────────

/// A page asks for files: the ones omp set (`files`), once. A chooser omp's own click opened with
/// none set is dismissed: a dialog would wait on the user for omp's sake, and omp gives files
/// through `uploadFile`. The user's own click gets a sheet over ompi's window, which keeps the
/// rest of ompi going while it is open.
pub(super) fn open_panel(mtm: MainThreadMarker, web: &WKWebView, block: u64, logs: &Logs, params: &WKOpenPanelParameters, done: &block2::DynBlock<dyn Fn(*mut NSArray<NSURL>)>) {
    let (preset, omp) = with_slot(block, |s| Ok((s.more.files.take(), s.driven.is_some_and(|t| t.elapsed() < OMP_ECHO)))).unwrap_or((None, true));
    if let Some(paths) = preset {
        let urls: Vec<_> = paths.iter().map(|p| NSURL::fileURLWithPath(&ns(p))).collect();
        let list = NSArray::from_retained_slice(&urls);
        logs.push(block, "chooser", json!({ "files": paths.len() }));
        done.call((Retained::as_ptr(&list) as *mut _,));
        return;
    }
    let Some(window) = web.window().filter(|_| !omp) else {
        logs.push(block, "chooser", json!({ "files": 0, "dismissed": true }));
        return done.call((std::ptr::null_mut(),));
    };
    let panel = NSOpenPanel::openPanel(mtm);
    panel.setCanChooseFiles(true);
    panel.setCanChooseDirectories(unsafe { params.allowsDirectories() });
    panel.setAllowsMultipleSelection(unsafe { params.allowsMultipleSelection() });
    let (held, picked) = (done.copy(), panel.clone());
    let answer = RcBlock::new(move |r: objc2_app_kit::NSModalResponse| {
        if r == NSModalResponseOK {
            let list = picked.URLs();
            held.call((Retained::as_ptr(&list) as *mut _,));
        } else {
            held.call((std::ptr::null_mut(),));
        }
    });
    panel.beginSheetModalForWindow_completionHandler(&window, &answer);
}

/// `SecTrustRef`, for the one message that takes it, without the Security bindings.
#[repr(transparent)]
#[derive(Clone, Copy)]
struct Trust(*mut std::ffi::c_void);
unsafe impl Encode for Trust {
    const ENCODING: Encoding = Encoding::Pointer(&Encoding::Struct("__SecTrust", &[]));
}

/// A server asks who the page is (HTTP sign-in) or shows a certificate to check.
pub(super) fn challenge(block: u64, ch: &NSURLAuthenticationChallenge, done: &block2::DynBlock<dyn Fn(NSURLSessionAuthChallengeDisposition, *mut NSURLCredential)>) {
    let space = ch.protectionSpace();
    let method = space.authenticationMethod().to_string();
    let (credentials, insecure) = with_slot(block, |s| Ok((s.more.credentials.clone(), s.more.insecure))).unwrap_or_default();
    let fallback = || done.call((NSURLSessionAuthChallengeDisposition::PerformDefaultHandling, std::ptr::null_mut()));
    match method.as_str() {
        "NSURLAuthenticationMethodServerTrust" if insecure => {
            let trust: Trust = unsafe { msg_send![&*space, serverTrust] };
            if trust.0.is_null() {
                return fallback();
            }
            let cred: Retained<NSURLCredential> = unsafe { msg_send![objc2::class!(NSURLCredential), credentialForTrust: trust] };
            done.call((NSURLSessionAuthChallengeDisposition::UseCredential, Retained::as_ptr(&cred) as *mut _));
        }
        "NSURLAuthenticationMethodHTTPBasic" | "NSURLAuthenticationMethodHTTPDigest" | "NSURLAuthenticationMethodNTLM" | "NSURLAuthenticationMethodDefault" => match credentials {
            // A second ask means the name or password was wrong: the page gets the server's refusal.
            Some((user, password)) if ch.previousFailureCount() == 0 => {
                let cred = NSURLCredential::credentialWithUser_password_persistence(&ns(&user), &ns(&password), NSURLCredentialPersistence::ForSession);
                done.call((NSURLSessionAuthChallengeDisposition::UseCredential, Retained::as_ptr(&cred) as *mut _));
            }
            _ => fallback(),
        },
        _ => fallback(),
    }
}
