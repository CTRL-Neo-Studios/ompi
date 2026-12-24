//! omp's pages as WKWebViews in ompi's window (plans/W34-browser-pip.md §3.3). Each `open`
//! makes a web view inside a container view over the main page; the container is placed where
//! the page shows (the picture-in-picture, the sidebar) or out of sight, and scales the web view,
//! which keeps the viewport omp asked for. AppKit lives on the main thread: every op hops there
//! (`on_main`), and the views live in a thread-local map; the event logs are shared.

use super::{Answer, AnswerFuture, Fail, Host, Logs, Place};
use base64::Engine;
use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSAppearance, NSAppearanceCustomization, NSApplication, NSAppearanceNameAqua, NSAppearanceNameDarkAqua, NSBitmapImageFileType, NSBitmapImageRep, NSEvent,
    NSEventModifierFlags, NSEventType, NSGraphicsContext, NSImage, NSImageCompressionFactor, NSPasteboard, NSPasteboardTypeString, NSResponder, NSView,
    NSWindow, NSWindowOrderingMode,
};
use objc2_foundation::{
    NSArray, NSData, NSDictionary, NSError, NSKeyValueObservingOptions, NSNumber, NSObjectNSKeyValueObserverRegistration,
    NSPoint, NSProcessInfo, NSRange, NSRect, NSSize, NSString, NSURLAuthenticationChallenge,
    NSURLCredential, NSURLRequest, NSURLResponse, NSURLSessionAuthChallengeDisposition, NSURL,
};
use objc2_web_kit::{
    WKContentWorld, WKFrameInfo, WKNavigation, WKNavigationAction, WKNavigationActionPolicy, WKNavigationDelegate,
    WKNavigationResponse, WKNavigationResponsePolicy, WKScriptMessage, WKScriptMessageHandler, WKSnapshotConfiguration,
    WKUIDelegate, WKUserContentController, WKUserScript, WKUserScriptInjectionTime, WKWebView, WKWebViewConfiguration,
    WKWebsiteDataStore, WKWindowFeatures, WKDownload, WKDownloadDelegate, WKOpenPanelParameters,
};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

mod engine;
mod more;
mod pointer;

/// The isolated world omp's page kit runs in, named so every call and script share it.
const ISOLATED: &str = "omp";
/// How long an `events` read waits for an event when asked to.
const EVENTS_WAIT: Duration = Duration::from_secs(25);

/// The message ompi's own script posts when a click or key reaches the page.
const USER: &str = "ompiUser";
/// How long after omp's input the page's report of a click or key is taken as omp's: the page
/// reports its events after they are sent. shortcut: a user click within this of omp's own input
/// isn't told apart; a flag passed with omp's events would be exact.
const OMP_ECHO: Duration = Duration::from_millis(700);

/// ompi's script in each page: it tells ompi of the user's clicks and keys (see `USER`), and
/// counts the keys and moves the page got, for `noticed`, and holds the last key, to know if the
/// page took it. First in the page, so no handler of its own can stop an event before it. Added
/// again whenever omp's `scripts` replace the page's scripts.
fn own_script(mtm: MainThreadMarker, ucc: &WKUserContentController) {
    let source = format!("for (const t of ['pointerdown', 'keydown']) addEventListener(t, e => {{ if (e.isTrusted) webkit.messageHandlers.{USER}.postMessage('1') }}, true); globalThis.ompiGot = {{ keydown: 0, mousemove: 0 }}; for (const t in ompiGot) addEventListener(t, e => {{ if (e.isTrusted) {{ ompiGot[t]++; if (t === 'keydown') globalThis.ompiKey = e }} }}, true)");
    let script = unsafe {
        WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(WKUserScript::alloc(mtm), &ns(&source), WKUserScriptInjectionTime::AtDocumentStart, true, &world(mtm, "isolated"))
    };
    unsafe { ucc.addUserScript(&script) };
}

/// What a page's view holds for omp on the main thread.
struct Slot {
    /// Its frame is the visible portion of the page; its bounds are that slice in viewport units.
    container: Retained<NSView>,
    web: Retained<WKWebView>,
    delegate: Retained<Delegate>,
    viewport: (f64, f64),
    place: Option<Place>,
    /// Dialogs: `default` accepts alerts and holds confirms and prompts; `accept`, `dismiss`.
    policy: String,
    held: Option<Held>,
    /// Child frames by the index path they announce (`stencilFrame`), for `eval` in a frame.
    frames: HashMap<String, Retained<WKFrameInfo>>,
    /// Hosts navigation may reach (`allow`); empty allows every host.
    allow: Vec<String>,
    /// When omp last sent input: the page's own report of a click or key soon after is omp's.
    driven: Option<Instant>,
    /// The mouse button omp holds down, from one `input` to the next.
    button: Option<&'static str>,
    /// Where omp left the pointer, until the user takes over.
    pointer: Option<(f64, f64)>,
    /// Who had the keyboard before omp's keys took it: it goes back once the page has answered.
    restore: Option<Retained<NSResponder>>,
    /// Downloads, file choosers, sign-in and certificates (`more.rs`).
    more: more::More,
    /// Crashes and a hung process (`engine.rs`).
    engine: engine::Engine,
    url: String,
    title: String,
}

enum Held {
    Confirm(RcBlock<dyn Fn(Bool)>),
    Prompt(RcBlock<dyn Fn(*mut NSString)>, String),
}

thread_local! {
    static VIEWS: RefCell<HashMap<u64, Slot>> = RefCell::new(HashMap::new());
    /// Timestamps of the key events omp's `input` made, newest last, to know them when WebKit
    /// hands one back.
    static DRIVEN: RefCell<std::collections::VecDeque<u64>> = const { RefCell::new(std::collections::VecDeque::new()) };
    /// `input` is handing a key to the web view itself, not WebKit handing one back.
    static DELIVERING: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    /// When the keyboard last went back from a page, and to whom (`give_back`).
    static GIVEN_BACK: RefCell<Option<(Instant, Retained<NSResponder>)>> = const { RefCell::new(None) };
    /// `take_keyboard` is giving it to a page.
    static TAKING: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

fn is(a: &NSResponder, web: &WKWebView) -> bool {
    std::ptr::eq(a as *const _ as *const AnyObject, web as *const _ as *const AnyObject)
}

/// Who a page took the keyboard from after it had gone back to them.
fn robbed() -> Option<Retained<NSResponder>> {
    GIVEN_BACK.with(|g| g.borrow().as_ref().filter(|(at, _)| at.elapsed() < OMP_ECHO).map(|(_, r)| r.clone()))
}

/// The keyboard to the page for omp's keys: who had it before.
fn take_keyboard(window: &NSWindow, web: &WKWebView) -> Option<Retained<NSResponder>> {
    let previous = window.firstResponder().and_then(|r| if is(&r, web) { robbed().or(Some(r)) } else { Some(r) });
    TAKING.set(true);
    window.makeFirstResponder(Some(web));
    TAKING.set(false);
    pointer::hold(window, web);
    previous
}

/// Hand `event` to the web view as omp's key.
fn deliver(web: &WKWebView, event: &NSEvent, down: bool) {
    DELIVERING.set(true);
    unsafe {
        if down {
            let _: () = msg_send![web, keyDown: event];
        } else {
            let _: () = msg_send![web, keyUp: event];
        }
    }
    DELIVERING.set(false);
}

fn driven(event: &NSEvent) -> bool {
    let at = event.timestamp().to_bits();
    DRIVEN.with(|d| d.borrow().contains(&at))
}

/// The edit a key omp pressed means in the page, as the Edit menu would do it for the user.
fn edit_action(step: &Value) -> Option<objc2::runtime::Sel> {
    if step["type"] != "key" || step["action"] == "up" {
        return None;
    }
    let mods = flags(&step["mods"]);
    let key = step["key"].as_str()?.to_lowercase();
    Some(match (key.as_str(), mods == NSEventModifierFlags::Command, mods == NSEventModifierFlags::Command | NSEventModifierFlags::Shift) {
        ("a", true, _) => objc2::sel!(selectAll:),
        ("c", true, _) => objc2::sel!(copy:),
        ("x", true, _) => objc2::sel!(cut:),
        ("v", true, _) => objc2::sel!(paste:),
        ("z", true, _) => objc2::sel!(undo:),
        ("z", _, true) => objc2::sel!(redo:),
        _ => return None,
    })
}

define_class!(
    // A page's view. WebKit sends a key the page didn't handle back through the app, to the menu
    // and whoever has the keyboard: omp's keys opened About ompi (a press with no characters) and
    // Emoji & Symbols (a plain "e" matched fn-E), would have quit on ⌘Q, and typed into ompi's
    // composer. The page keeps the keyboard until it has answered (`input`), so WebKit hands omp's
    // keys back to this view, where they stop; ompi does what an edit key means itself.
    #[unsafe(super(WKWebView, NSView, NSResponder, NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "OmpiTernWebView"]
    struct TernWebView;

    unsafe impl NSObjectProtocol for TernWebView {}

    impl TernWebView {
        // WebKit drops a move outside this when the page has the keyboard.
        #[unsafe(method(visibleRect))]
        fn visible_rect(&self) -> NSRect {
            if pointer::moving() { self.bounds() } else { unsafe { msg_send![super(self), visibleRect] } }
        }

        // A page asks for the keyboard when it is clicked, omp's clicks included, and that can come
        // after the keyboard has gone back: it would get what the user types next. It goes back
        // again, unless the user clicked the page.
        #[unsafe(method(becomeFirstResponder))]
        fn become_first_responder(&self) -> Bool {
            let took: Bool = unsafe { msg_send![super(self), becomeFirstResponder] };
            if TAKING.get() {
                return took;
            }
            if pointer::clicked() {
                GIVEN_BACK.set(None);
            }
            if robbed().is_some() {
                let slot = VIEWS.with(|v| v.borrow().iter().find(|(_, s)| is(&s.web, self)).map(|(b, s)| (*b, s.delegate.ivars().app.clone())));
                if let Some((block, app)) = slot {
                    // Once AppKit is done with this change. omp's next keys may have come by then:
                    // they give it back themselves, when the page has had them.
                    tauri::async_runtime::spawn(async move {
                        on_main(&app.clone(), move |_| {
                            if with_slot(block, |s| Ok(s.restore.is_none())).unwrap_or(false) {
                                give_back(&app, block);
                            }
                        })
                        .await
                    });
                }
            }
            took
        }

        #[unsafe(method(performKeyEquivalent:))]
        fn perform_key_equivalent(&self, event: &NSEvent) -> Bool {
            if !driven(event) {
                return unsafe { msg_send![super(self), performKeyEquivalent: event] };
            }
            Bool::YES
        }

        #[unsafe(method(keyDown:))]
        fn key_down(&self, event: &NSEvent) {
            if DELIVERING.get() || !driven(event) {
                unsafe { msg_send![super(self), keyDown: event] }
            }
        }

        #[unsafe(method(keyUp:))]
        fn key_up(&self, event: &NSEvent) {
            if DELIVERING.get() || !driven(event) {
                unsafe { msg_send![super(self), keyUp: event] }
            }
        }
    }
);

struct Meta {
    conn: u64,
    owner: u64,
}

pub struct MacHost {
    app: AppHandle,
    logs: Arc<Logs>,
    meta: Mutex<HashMap<u64, Meta>>,
    next: AtomicU64,
}

/// Run `f` on the main thread and hand back what it returns.
async fn on_main<T: Send + 'static>(app: &AppHandle, f: impl FnOnce(MainThreadMarker) -> T + Send + 'static) -> Result<T, Fail> {
    let (tx, rx) = oneshot::channel();
    app.run_on_main_thread(move || {
        let mtm = MainThreadMarker::new().expect("on the main thread");
        let _ = tx.send(f(mtm));
    })
    .map_err(|e| Fail::new("failed", format!("ompi's window isn't there: {e}")))?;
    rx.await.map_err(|_| Fail::new("failed", "ompi's window went away"))
}

fn ns(s: &str) -> Retained<NSString> {
    NSString::from_str(s)
}

fn with_slot<T>(block: u64, f: impl FnOnce(&mut Slot) -> Result<T, Fail>) -> Result<T, Fail> {
    VIEWS.with(|v| {
        let mut views = v.borrow_mut();
        let slot = views.get_mut(&block).ok_or_else(|| Fail::new("not_found", format!("no browser block {block}")))?;
        f(slot)
    })
}

/// The web view of `block`, out of the map so calls into WebKit don't hold its borrow.
fn web_of(block: u64) -> Result<Retained<WKWebView>, Fail> {
    with_slot(block, |s| Ok(s.web.clone()))
}

fn main_window(app: &AppHandle) -> Result<Retained<NSWindow>, Fail> {
    let w = app.get_webview_window("main").ok_or_else(|| Fail::new("no_window", "ompi's main window is closed"))?;
    let ptr = w.ns_window().map_err(|e| Fail::new("no_window", e.to_string()))? as *mut NSWindow;
    unsafe { Retained::retain(ptr) }.ok_or_else(|| Fail::new("no_window", "ompi's main window has no NSWindow"))
}

impl MacHost {
    pub fn new(app: AppHandle) -> Arc<Self> {
        Arc::new(MacHost { app, logs: Arc::new(Logs::default()), meta: Mutex::new(HashMap::new()), next: AtomicU64::new(0) })
    }

    fn owner(&self, block: u64) -> Option<u64> {
        self.meta.lock().get(&block).map(|m| m.owner)
    }

    /// Tell the page what changed about a block: `open` false when it is gone.
    fn announce(&self, block: u64, open: bool, url: &str, title: &str) {
        let pane = self.owner(block).unwrap_or(0);
        let _ = self.app.emit("tern:block", json!({ "block": block, "handle": super::handle_of(pane), "open": open, "url": url, "title": title }));
    }

    async fn run(self: Arc<Self>, conn: u64, mut req: Value) -> Answer {
        let op = req["op"].as_str().unwrap_or_default().to_owned();
        if op == "open" {
            return self.open(conn, &req).await;
        }
        if op == "blocks" {
            return self.blocks(conn).await;
        }
        let block = req["block"].as_u64().ok_or_else(|| Fail::new("invalid", format!("{op} needs a block")))?;
        if self.meta.lock().get(&block).is_none_or(|m| m.conn != conn) {
            return Err(Fail::new("not_found", format!("no browser block {block}")));
        }
        // omp acts in the page: the picture-in-picture says so.
        if matches!(op.as_str(), "goto" | "nav" | "input" | "eval" | "edit") {
            let _ = self.app.emit("tern:acting", json!({ "block": block }));
        }
        // A page that crashed twice, or doesn't answer while omp asked to fail fast (W55).
        let (o, fast) = (op.clone(), req["failUnresponsive"].as_bool() == Some(true));
        if let Some(f) = on_main(&self.app, move |_| engine::refusal(block, &o, fast)).await? {
            return Err(f);
        }
        // A script omp runs can click too (a file input's `click()`): what the page does next is
        // omp's, as after its input.
        if op == "eval" {
            on_main(&self.app, move |_| {
                let _ = with_slot(block, |s| {
                    s.driven = Some(Instant::now());
                    Ok(())
                });
            })
            .await?;
        }
        match op.as_str() {
            "close" => self.close(block).await,
            "release" => Err(Fail::new("invalid", "ompi's pages are omp's own: close them")),
            "events" => {
                on_main(&self.app, move |_| refresh(block)).await?;
                let wait = req["wait"].as_bool().unwrap_or(false).then_some(EVENTS_WAIT);
                self.logs.since(block, req["after"].as_u64().unwrap_or(0), wait).await
            }
            "eval" => {
                let rx = on_main(&self.app, move |mtm| eval(mtm, block, &req)).await??;
                rx.await.map_err(|_| Fail::new("failed", "the page went away"))?
            }
            "capture" if req["full"].as_bool() == Some(true) => {
                // The whole document, or a part of it in document coordinates (an element taller
                // than the view): its size first, then WebKit draws it.
                let size = "function () { const d = document.documentElement, b = document.body; return [Math.max(d.scrollWidth, b ? b.scrollWidth : 0), Math.max(d.scrollHeight, b ? b.scrollHeight : 0)]; }";
                let rx = on_main(&self.app, move |mtm| eval(mtm, block, &json!({ "function": size, "args": [], "world": "isolated" }))).await??;
                let got = rx.await.map_err(|_| Fail::new("failed", "the page went away"))??;
                let doc = (got["value"][0].as_f64().unwrap_or(0.0), got["value"][1].as_f64().unwrap_or(0.0));
                let rx = on_main(&self.app, move |mtm| more::full_capture(mtm, block, doc, &req)).await??;
                rx.await.map_err(|_| Fail::new("failed", "the page went away"))?
            }
            "capture" => {
                let rx = on_main(&self.app, move |mtm| capture(mtm, block, &req)).await??;
                rx.await.map_err(|_| Fail::new("failed", "the page went away"))?
            }
            "cookies" | "setCookie" | "deleteCookie" => {
                let rx = on_main(&self.app, move |_| match op.as_str() {
                    "cookies" => more::cookies(block),
                    "setCookie" => more::set_cookie(block, &req),
                    _ => more::delete_cookie(block, &req),
                })
                .await??;
                rx.await.map_err(|_| Fail::new("failed", "the page went away"))?
            }
            "pdf" => {
                // The document's whole size, so the PDF holds all of it, not what shows.
                let size = "function () { const d = document.documentElement, b = document.body; return [Math.max(d.scrollWidth, b ? b.scrollWidth : 0), Math.max(d.scrollHeight, b ? b.scrollHeight : 0)]; }";
                let rx = on_main(&self.app, move |mtm| eval(mtm, block, &json!({ "function": size, "args": [], "world": "isolated" }))).await??;
                let got = rx.await.map_err(|_| Fail::new("failed", "the page went away"))??;
                let (vw, vh) = (got["value"][0].as_f64().unwrap_or(0.0), got["value"][1].as_f64().unwrap_or(0.0));
                let rx = on_main(&self.app, move |mtm| {
                    let (w, h) = with_slot(block, |s| Ok(s.viewport))?;
                    more::pdf(mtm, block, vw.max(w), vh.max(h))
                })
                .await??;
                rx.await.map_err(|_| Fail::new("failed", "the page went away"))?
            }
            "input" => {
                // Where the pointer goes before anything is pressed: a hover, or the way to a click.
                let held = on_main(&self.app, move |_| with_slot(block, |s| Ok(s.button.is_some()))).await??;
                let mut moves = req["events"].as_array_mut().map(std::mem::take).unwrap_or_default();
                let rest = moves.split_off(if held { 0 } else { moves.iter().take_while(|e| e["type"] == "mouse" && e["action"] == "move").count() });
                if !moves.is_empty() {
                    let heard = self.point(block, &moves).await?;
                    if rest.is_empty() {
                        // Said, not left out: omp would go on as if a menu had opened.
                        return if heard { Ok(json!({})) } else { Err(Fail::new("failed", "the page didn't notice the pointer move; click it, or run a script in the page, instead")) };
                    }
                }
                let presses = rest.iter().filter(|e| e["type"] == "key" && e["action"] != "up" && key_of(e["key"].as_str().unwrap_or_default(), None).is_some()).count() as u64;
                let before = if presses > 0 { self.got(block, "keydown").await? } else { None };
                let edit = rest.iter().rev().find_map(edit_action);
                req["events"] = Value::Array(rest);
                let app = self.app.clone();
                let wheel = on_main(&self.app, move |mtm| input(mtm, &app, block, &req)).await??;
                // WebKit hands keys on one by one, each only while the page has the keyboard: given
                // back sooner, "hello" was "hel".
                if presses > 0 && before.is_none() {
                    // shortcut: keys in a frame are given a fixed time, as only the frame gets them;
                    // count them there if some are ever lost.
                    tokio::time::sleep(Duration::from_millis(60 + 15 * presses)).await;
                }
                self.noticed(block, "keydown", before.map(|n| n + presses), Duration::from_millis(1500 + 15 * presses)).await?;
                if let Some(action) = edit {
                    // WebKit leaves ⌘ keys to the menu, which is the user's. A page that took the
                    // key (an editor's own undo) has done its own.
                    if self.ask(block, "function () { return !!globalThis.ompiKey?.defaultPrevented; }".into()).await?["value"] != json!(true) {
                        on_main(&self.app, move |_| {
                            if let Ok(web) = web_of(block) {
                                let _: Bool = unsafe { msg_send![&*web, tryToPerform: action, with: None::<&AnyObject>] };
                            }
                        })
                        .await?;
                        self.got(block, "keydown").await?;
                    }
                }
                let app = self.app.clone();
                on_main(&self.app, move |_| give_back(&app, block)).await?;
                // Wheel steps scroll through the page's own script: it has no trusted wheel here.
                for (x, y, dx, dy) in wheel {
                    let src = format!("function () {{ let t = document.elementFromPoint({x}, {y}); while (t && !(t.scrollHeight > t.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(t).overflowY)) && !(t.scrollWidth > t.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(t).overflowX))) t = t.parentElement; (t || document.scrollingElement || document.documentElement).scrollBy({dx}, {dy}); return true; }}");
                    let rx = on_main(&self.app, move |mtm| eval(mtm, block, &json!({ "function": src, "args": [], "world": "isolated" }))).await??;
                    rx.await.map_err(|_| Fail::new("failed", "the page went away"))??;
                }
                Ok(json!({}))
            }
            _ => on_main(&self.app, move |mtm| sync_op(mtm, block, &op, &req)).await?,
        }
    }

    async fn open(self: &Arc<Self>, conn: u64, req: &Value) -> Answer {
        let owner = req["owner"].as_u64().unwrap_or(0);
        let url = req["url"].as_str().unwrap_or("about:blank").to_owned();
        let w = req["width"].as_f64().filter(|w| *w > 0.0).unwrap_or(1280.0);
        let h = req["height"].as_f64().filter(|h| *h > 0.0).unwrap_or(800.0);
        let block = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        self.meta.lock().insert(block, Meta { conn, owner });
        self.logs.open(block);
        let (logs, app) = (self.logs.clone(), self.app.clone());
        let made = on_main(&self.app, move |mtm| make_view(mtm, &app, block, &url, (w, h), logs)).await;
        match made.and_then(|r| r) {
            Ok(()) => {
                self.announce(block, true, "about:blank", "");
                Ok(json!({ "block": block }))
            }
            Err(e) => {
                self.meta.lock().remove(&block);
                self.logs.close(block);
                Err(e)
            }
        }
    }

    async fn close(self: &Arc<Self>, block: u64) -> Answer {
        on_main(&self.app, move |_| drop_view(block)).await?;
        self.logs.close(block);
        self.meta.lock().remove(&block);
        self.announce(block, false, "", "");
        Ok(json!({}))
    }

    async fn blocks(&self, conn: u64) -> Answer {
        let mine: Vec<(u64, u64)> = self.meta.lock().iter().filter(|(_, m)| m.conn == conn).map(|(b, m)| (*b, m.owner)).collect();
        let list = on_main(&self.app, move |_| {
            VIEWS.with(|v| {
                let v = v.borrow();
                mine.iter()
                    .filter_map(|(b, owner)| v.get(b).map(|s| json!({ "block": b, "url": s.url, "title": s.title, "owner": owner, "shown": true, "driven": true })))
                    .collect::<Vec<_>>()
            })
        })
        .await?;
        Ok(json!({ "blocks": list }))
    }

    /// Show `block` at `place`, or keep it out of sight.
    pub async fn place(&self, block: u64, place: Option<Place>) -> Result<(), String> {
        let app = self.app.clone();
        on_main(&self.app, move |_| put(&app, block, place)).await.and_then(|r| r).map_err(|f| f.message)
    }

    /// A still of `block` for a menu or the sidebar reveal.
    pub async fn picture(&self, block: u64) -> Result<String, String> {
        let req = json!({ "format": "jpeg", "quality": 70 });
        let rx = on_main(&self.app, move |mtm| capture(mtm, block, &req)).await.and_then(|r| r).map_err(|f| f.message)?;
        let a = rx.await.map_err(|_| "the page went away".to_owned())?.map_err(|f| f.message)?;
        Ok(format!("data:image/jpeg;base64,{}", a["data"].as_str().unwrap_or_default()))
    }

    /// The pages open now, for a page that just loaded.
    pub fn list(&self) -> Vec<Value> {
        self.meta.lock().iter().map(|(b, m)| json!({ "block": b, "handle": super::handle_of(m.owner) })).collect()
    }
}

impl Host for MacHost {
    fn op(&self, conn: u64, req: Value) -> AnswerFuture {
        // `run` takes `Arc<Self>`: the state is behind the app's managed Arc.
        let me = self.app.state::<Arc<MacHost>>().inner().clone();
        let app = self.app.clone();
        let op = req["op"].as_str().unwrap_or_default().to_owned();
        let block = req["block"].as_u64();
        Box::pin(async move {
            // An op on the page still waiting after a while has ompi check that the page answers (W55 §3.3).
            let done = Arc::new(std::sync::atomic::AtomicBool::new(false));
            if let Some(b) = block.filter(|_| matches!(op.as_str(), "eval" | "capture" | "input" | "pdf" | "edit" | "cookies" | "setCookie" | "deleteCookie")) {
                tauri::async_runtime::spawn(engine::watch(app.clone(), b, done.clone()));
            }
            let answer = me.run(conn, req).await;
            done.store(true, Ordering::Relaxed);
            // What ompi's browser can't do yet goes to the reports itself (W54): a model doesn't
            // always say so.
            if let (Err(f), Ok(data)) = (&answer, app.path().app_data_dir()) {
                if f.kind == "unsupported" {
                    crate::commands::append_report(&data, json!({ "kind": "missing", "title": format!("ompi's browser refused `{op}`"), "details": f.message, "feature": format!("browser {op}"), "source": "ompi" }));
                }
            }
            answer
        })
    }
    fn ops(&self) -> Vec<&'static str> {
        [vec!["browser"], engine::capabilities()].concat()
    }
    fn gone(&self, conn: u64) {
        let blocks: Vec<u64> = self.meta.lock().iter().filter(|(_, m)| m.conn == conn).map(|(b, _)| *b).collect();
        let me = self.app.state::<Arc<MacHost>>().inner().clone();
        tauri::async_runtime::spawn(async move {
            for b in blocks {
                let _ = me.close(b).await;
            }
        });
    }
}

struct Ivars {
    block: u64,
    logs: Arc<Logs>,
    app: AppHandle,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "OmpiTernDelegate"]
    #[ivars = Ivars]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    impl Delegate {
        // A title can arrive after didFinishNavigation, including while the page is offscreen.
        #[unsafe(method(observeValueForKeyPath:ofObject:change:context:))]
        fn page_changed(&self, _key: &NSString, _object: &AnyObject, _change: &NSDictionary, _context: *mut std::ffi::c_void) {
            refresh(self.ivars().block);
        }
    }

    unsafe impl WKNavigationDelegate for Delegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn decide_action(&self, web: &WKWebView, action: &WKNavigationAction, handler: &block2::DynBlock<dyn Fn(WKNavigationActionPolicy)>) {
            let url = unsafe { action.request().URL() }.and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default();
            let block = self.ivars().block;
            let allowed = with_slot(block, |s| Ok(host_allowed(&s.allow, &url))).unwrap_or(true);
            if !allowed {
                self.ivars().logs.push(block, "blocked", json!({ "url": url }));
                handler.call((WKNavigationActionPolicy::Cancel,));
                return;
            }
            if unsafe { action.shouldPerformDownload() } && more::downloads_on(block) {
                handler.call((WKNavigationActionPolicy::Download,));
                return;
            }
            // A link that opens a new window opens here: a page has one view.
            if unsafe { action.targetFrame() }.is_none() {
                unsafe { web.loadRequest(&action.request()) };
                handler.call((WKNavigationActionPolicy::Cancel,));
                return;
            }
            handler.call((WKNavigationActionPolicy::Allow,));
        }

        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn decide_response(&self, _web: &WKWebView, response: &WKNavigationResponse, handler: &block2::DynBlock<dyn Fn(WKNavigationResponsePolicy)>) {
            let r = unsafe { response.response() };
            let url = r.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default();
            let mime = r.MIMEType().map(|s| s.to_string());
            // Only HTTP responses have a status; `statusCode` answers on them alone.
            let status: Option<isize> = if r.isKindOfClass(objc2::class!(NSHTTPURLResponse)) { Some(unsafe { msg_send![&*r, statusCode] }) } else { None };
            let main = unsafe { response.isForMainFrame() };
            // With the native network log, the page's own load is reported there with its id.
            if !engine::network_on() {
                self.ivars().logs.push(self.ivars().block, "response", json!({ "url": url, "status": status, "mime": mime, "main": main }));
            }
            let save = more::downloads_on(self.ivars().block) && more::is_download(response);
            handler.call((if save { WKNavigationResponsePolicy::Download } else { WKNavigationResponsePolicy::Allow },));
        }

        #[unsafe(method(webView:navigationAction:didBecomeDownload:))]
        fn action_download(&self, _web: &WKWebView, _action: &WKNavigationAction, download: &WKDownload) {
            unsafe { download.setDelegate(Some(ProtocolObject::from_ref(self))) };
            more::started(self.ivars().block, &self.ivars().logs, download);
        }

        #[unsafe(method(webView:navigationResponse:didBecomeDownload:))]
        fn response_download(&self, _web: &WKWebView, _response: &WKNavigationResponse, download: &WKDownload) {
            unsafe { download.setDelegate(Some(ProtocolObject::from_ref(self))) };
            more::started(self.ivars().block, &self.ivars().logs, download);
        }

        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn terminated(&self, web: &WKWebView) {
            engine::terminated(self.ivars().block, &self.ivars().logs, web);
        }

        #[unsafe(method(webView:didReceiveAuthenticationChallenge:completionHandler:))]
        fn challenge(&self, _web: &WKWebView, challenge: &NSURLAuthenticationChallenge, done: &block2::DynBlock<dyn Fn(NSURLSessionAuthChallengeDisposition, *mut NSURLCredential)>) {
            more::challenge(self.ivars().block, challenge, done);
        }

        #[unsafe(method(webView:didCommitNavigation:))]
        fn did_commit(&self, web: &WKWebView, _n: Option<&WKNavigation>) {
            let block = self.ivars().block;
            let _ = with_slot(block, |s| {
                s.frames.clear();
                Ok(())
            });
            self.ivars().logs.push(block, "committed", json!({ "url": url_of(web) }));
            refresh(block);
        }

        #[unsafe(method(webView:didFinishNavigation:))]
        fn did_finish(&self, web: &WKWebView, _n: Option<&WKNavigation>) {
            let block = self.ivars().block;
            self.ivars().logs.push(block, "loaded", json!({ "url": url_of(web) }));
            refresh(block);
        }

        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn did_fail_early(&self, web: &WKWebView, _n: Option<&WKNavigation>, error: &NSError) {
            self.failed(web, error);
        }

        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn did_fail(&self, web: &WKWebView, _n: Option<&WKNavigation>, error: &NSError) {
            self.failed(web, error);
        }
    }

    unsafe impl WKUIDelegate for Delegate {
        #[unsafe(method(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn create_web_view(&self, web: &WKWebView, _c: &WKWebViewConfiguration, action: &WKNavigationAction, _f: &WKWindowFeatures) -> *mut WKWebView {
            unsafe { web.loadRequest(&action.request()) };
            std::ptr::null_mut()
        }

        #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn alert(&self, _web: &WKWebView, message: &NSString, _frame: &WKFrameInfo, done: &block2::DynBlock<dyn Fn()>) {
            self.ivars().logs.push(self.ivars().block, "dialog", json!({ "kind": "alert", "message": message.to_string(), "handled": "accepted" }));
            done.call(());
        }

        #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn confirm(&self, _web: &WKWebView, message: &NSString, _frame: &WKFrameInfo, done: &block2::DynBlock<dyn Fn(Bool)>) {
            let block = self.ivars().block;
            let policy = with_slot(block, |s| Ok(s.policy.clone())).unwrap_or_default();
            if policy == "accept" || policy == "dismiss" {
                let yes = policy == "accept";
                self.ivars().logs.push(block, "dialog", json!({ "kind": "confirm", "message": message.to_string(), "handled": if yes { "accepted" } else { "dismissed" } }));
                done.call((Bool::new(yes),));
                return;
            }
            let held = done.copy();
            let _ = with_slot(block, |s| {
                s.held = Some(Held::Confirm(held));
                Ok(())
            });
            self.ivars().logs.push(block, "dialog", json!({ "kind": "confirm", "message": message.to_string(), "handled": null }));
        }

        #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
        fn prompt(&self, _web: &WKWebView, prompt: &NSString, default: Option<&NSString>, _frame: &WKFrameInfo, done: &block2::DynBlock<dyn Fn(*mut NSString)>) {
            let block = self.ivars().block;
            let default = default.map(|d| d.to_string()).unwrap_or_default();
            let policy = with_slot(block, |s| Ok(s.policy.clone())).unwrap_or_default();
            if policy == "accept" || policy == "dismiss" {
                self.ivars().logs.push(block, "dialog", json!({ "kind": "prompt", "message": prompt.to_string(), "default": default, "handled": if policy == "accept" { "accepted" } else { "dismissed" } }));
                if policy == "accept" {
                    let text = ns(&default);
                    done.call((Retained::as_ptr(&text) as *mut NSString,));
                } else {
                    done.call((std::ptr::null_mut(),));
                }
                return;
            }
            let held = done.copy();
            let d = default.clone();
            let _ = with_slot(block, |s| {
                s.held = Some(Held::Prompt(held, d));
                Ok(())
            });
            self.ivars().logs.push(block, "dialog", json!({ "kind": "prompt", "message": prompt.to_string(), "default": default, "handled": null }));
        }

        #[unsafe(method(webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:))]
        fn open_panel(&self, web: &WKWebView, params: &WKOpenPanelParameters, _frame: &WKFrameInfo, done: &block2::DynBlock<dyn Fn(*mut NSArray<NSURL>)>) {
            more::open_panel(MainThreadMarker::from(self), web, self.ivars().block, &self.ivars().logs, params, done);
        }
    }

    unsafe impl WKDownloadDelegate for Delegate {
        #[unsafe(method(download:decideDestinationUsingResponse:suggestedFilename:completionHandler:))]
        fn destination(&self, download: &WKDownload, _response: &NSURLResponse, suggested: &NSString, done: &block2::DynBlock<dyn Fn(*mut NSURL)>) {
            match more::destination(download, &suggested.to_string()) {
                Some(path) => {
                    let url = NSURL::fileURLWithPath(&ns(&path.to_string_lossy()));
                    done.call((Retained::as_ptr(&url) as *mut NSURL,));
                }
                None => done.call((std::ptr::null_mut(),)),
            }
        }

        #[unsafe(method(downloadDidFinish:))]
        fn download_finished(&self, download: &WKDownload) {
            more::ended(&self.ivars().logs, download, None);
        }

        #[unsafe(method(download:didFailWithError:resumeData:))]
        fn download_failed(&self, download: &WKDownload, error: &NSError, _resume: Option<&NSData>) {
            more::ended(&self.ivars().logs, download, Some(error.localizedDescription().to_string()));
        }
    }

    // WebKit's private navigation and resource-load callbacks (plans/W55 §3.2–3.3).
    impl Delegate {
        #[unsafe(method(_webViewWebProcessDidBecomeUnresponsive:))]
        fn unresponsive(&self, _web: &WKWebView) {
            engine::set_responsive(self.ivars().block, false);
        }

        #[unsafe(method(_webViewWebProcessDidBecomeResponsive:))]
        fn responsive_again(&self, _web: &WKWebView) {
            engine::set_responsive(self.ivars().block, true);
        }

        #[unsafe(method(webView:resourceLoad:didSendRequest:))]
        fn load_sent(&self, _web: &WKWebView, info: &AnyObject, request: &NSURLRequest) {
            engine::sent(self.ivars().block, &self.ivars().logs, info, request);
        }

        #[unsafe(method(webView:resourceLoad:didReceiveResponse:))]
        fn load_received(&self, _web: &WKWebView, info: &AnyObject, response: &NSURLResponse) {
            engine::received(self.ivars().block, &self.ivars().logs, info, response);
        }

        #[unsafe(method(webView:resourceLoad:didCompleteWithError:response:))]
        fn load_completed(&self, _web: &WKWebView, info: &AnyObject, error: Option<&NSError>, response: Option<&NSURLResponse>) {
            engine::completed(self.ivars().block, &self.ivars().logs, info, error, response);
        }
    }

    unsafe impl WKScriptMessageHandler for Delegate {
        #[unsafe(method(userContentController:didReceiveScriptMessage:))]
        fn message(&self, _ucc: &WKUserContentController, message: &WKScriptMessage) {
            let block = self.ivars().block;
            let name = unsafe { message.name() }.to_string();
            let body = unsafe { message.body() };
            let Some(text) = body.downcast_ref::<NSString>().map(|s| s.to_string()) else { return };
            if name == USER {
                // The user clicked or typed in the page, not omp (W34.D4: the PiP says so).
                let omp = with_slot(block, |s| Ok(s.driven.is_some_and(|t| t.elapsed() < OMP_ECHO))).unwrap_or(true);
                if !omp {
                    let _ = with_slot(block, |s| {
                        s.pointer = None;
                        Ok(())
                    });
                    let _ = self.ivars().app.emit("tern:user", json!({ "block": block }));
                }
                return;
            }
            if name == "stencilFrame" {
                // A child frame says its index path: keep its frame for `eval`, and tell omp its address.
                let frame = unsafe { message.frameInfo() };
                let url = unsafe { frame.request().URL() }.and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default();
                let _ = with_slot(block, |s| {
                    s.frames.insert(text.clone(), frame.clone());
                    Ok(())
                });
                self.ivars().logs.push(block, "frame", json!({ "name": text, "url": url }));
                return;
            }
            let world = unsafe { message.world().name() }.map(|n| n.to_string());
            let world = if world.as_deref() == Some(ISOLATED) { "isolated" } else { "page" };
            self.ivars().logs.push(block, "message", json!({ "world": world, "body": text }));
        }
    }
);

impl Delegate {
    fn new(mtm: MainThreadMarker, ivars: Ivars) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(ivars);
        unsafe { msg_send![super(this), init] }
    }

    fn failed(&self, web: &WKWebView, error: &NSError) {
        // A navigation another one replaced (NSURLErrorCancelled) didn't fail.
        if error.code() == -999 {
            return;
        }
        self.ivars().logs.push(self.ivars().block, "failed", json!({ "url": url_of(web), "message": error.localizedDescription().to_string() }));
    }
}

fn url_of(web: &WKWebView) -> String {
    unsafe { web.URL() }.and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_else(|| "about:blank".into())
}

/// Whether `url`'s host is one of `allow` or under one; every host when the list is empty.
fn host_allowed(allow: &[String], url: &str) -> bool {
    if allow.is_empty() || !url.starts_with("http") {
        return true;
    }
    let host = url.split("://").nth(1).and_then(|r| r.split(['/', ':', '?', '#']).next()).unwrap_or_default().to_ascii_lowercase();
    allow.iter().any(|a| {
        let a = a.trim_start_matches("*.").to_ascii_lowercase();
        host == a || host.ends_with(&format!(".{a}"))
    })
}

/// Address and title changes as events (a same-page navigation reports neither elsewhere).
fn refresh(block: u64) {
    let Ok(web) = web_of(block) else { return };
    let url = url_of(&web);
    let title = unsafe { web.title() }.map(|t| t.to_string()).unwrap_or_default();
    let Ok(Some(app)) = with_slot(block, |s| {
        if s.url == url && s.title == title {
            return Ok(None);
        }
        let ivars = s.delegate.ivars();
        if s.url != url {
            s.url.clone_from(&url);
            ivars.logs.push(block, "url", json!({ "url": url }));
        }
        if s.title != title {
            s.title.clone_from(&title);
            ivars.logs.push(block, "title", json!({ "title": title }));
        }
        Ok(Some(ivars.app.clone()))
    }) else { return };
    let _ = app.emit("tern:page", json!({ "block": block, "url": url, "title": title }));
}

fn world(mtm: MainThreadMarker, name: &str) -> Retained<WKContentWorld> {
    if name == "isolated" {
        unsafe { WKContentWorld::worldWithName(&ns(ISOLATED), mtm) }
    } else {
        unsafe { WKContentWorld::pageWorld(mtm) }
    }
}

fn make_view(mtm: MainThreadMarker, app: &AppHandle, block: u64, url: &str, viewport: (f64, f64), logs: Arc<Logs>) -> Result<(), Fail> {
    let window = main_window(app)?;
    let content = window.contentView().ok_or_else(|| Fail::new("no_window", "ompi's window has no content view"))?;
    let delegate = Delegate::new(mtm, Ivars { block, logs, app: app.clone() });
    let config = unsafe { WKWebViewConfiguration::new(mtm) };
    // ponytail: a store per page that lives as long as it does; sign-ins don't outlast the page (W34.D6 asks per session).
    unsafe { config.setWebsiteDataStore(&WKWebsiteDataStore::nonPersistentDataStore(mtm)) };
    let ucc = unsafe { config.userContentController() };
    let handler = ProtocolObject::from_ref(&*delegate);
    for w in ["page", "isolated"] {
        for name in ["stencil", "stencilFrame"] {
            unsafe { ucc.addScriptMessageHandler_contentWorld_name(handler, &world(mtm, w), &ns(name)) };
        }
    }
    unsafe { ucc.addScriptMessageHandler_contentWorld_name(handler, &world(mtm, "isolated"), &ns(USER)) };
    own_script(mtm, &ucc);
    let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(viewport.0, viewport.1));
    let web: Retained<TernWebView> = unsafe { msg_send![TernWebView::alloc(mtm), initWithFrame: frame, configuration: &*config] };
    let web = Retained::into_super(web);
    unsafe {
        web.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        web.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        web.setInspectable(cfg!(debug_assertions));
        web.addObserver_forKeyPath_options_context(&delegate, &ns("title"), NSKeyValueObservingOptions::empty(), std::ptr::null_mut());
    }
    engine::watch_loads(&web, &delegate);
    let container = NSView::initWithFrame(NSView::alloc(mtm), frame);
    container.setClipsToBounds(true);
    container.addSubview(&web);
    content.addSubview_positioned_relativeTo(&container, NSWindowOrderingMode::Above, None);
    VIEWS.with(|v| {
        v.borrow_mut().insert(
            block,
            Slot { container, web: web.clone(), delegate, viewport, place: None, policy: "default".into(), held: None, frames: HashMap::new(), allow: Vec::new(), driven: None, button: None, pointer: None, restore: None, more: Default::default(), engine: Default::default(), url: String::new(), title: String::new() },
        )
    });
    put(app, block, None)?;
    load(&web, url)
}

fn drop_view(block: u64) {
    let Some(slot) = VIEWS.with(|v| v.borrow_mut().remove(&block)) else { return };
    unsafe {
        slot.web.removeObserver_forKeyPath(&slot.delegate, &ns("title"));
        slot.web.stopLoading();
        slot.web.configuration().userContentController().removeAllScriptMessageHandlers();
        slot.web.setNavigationDelegate(None);
        slot.web.setUIDelegate(None);
    }
    slot.container.removeFromSuperview();
    // A confirm left open answers no, so the page's script isn't stopped forever.
    match slot.held {
        Some(Held::Confirm(b)) => b.call((Bool::NO,)),
        Some(Held::Prompt(b, _)) => b.call((std::ptr::null_mut(),)),
        None => {}
    }
}

fn load(web: &WKWebView, url: &str) -> Result<(), Fail> {
    let u = NSURL::URLWithString(&ns(url)).ok_or_else(|| Fail::new("invalid", format!("not an address: {url}")))?;
    unsafe { web.loadRequest(&NSURLRequest::requestWithURL(&u)) };
    Ok(())
}

/// Fit to the whole box first. Cropping the frame and bounds together leaves page coordinates intact.
fn page_slice(p: Place, (vw, vh): (f64, f64)) -> Option<(NSRect, NSRect, f64)> {
    let k = (p.w / vw).min(p.h / vh);
    let (w, h) = (vw * k, vh * k);
    let (x, y) = (p.x + (p.w - w) / 2.0, p.y + (p.h - h) / 2.0);
    let [l, t, r, b] = p.clip.unwrap_or([x, y, x + w, y + h]);
    let (left, top, right, bottom) = (l.max(x), t.max(y), r.min(x + w), b.min(y + h));
    if right <= left || bottom <= top {
        return None;
    }
    let frame = NSRect::new(NSPoint::new(left, top), NSSize::new(right - left, bottom - top));
    // The container, unlike CSS, has a bottom-left origin.
    let bounds = NSRect::new(NSPoint::new((left - x) / k, (y + h - bottom) / k), NSSize::new(frame.size.width / k, frame.size.height / k));
    Some((frame, bounds, p.radius / k))
}

/// Place `block`'s container: at `place` (CSS px of the main page, top-left origin), scaled from
/// the viewport; or out of the window's sight, still drawn, so omp's pictures keep coming.
fn put(app: &AppHandle, block: u64, place: Option<Place>) -> Result<(), Fail> {
    let window = main_window(app)?;
    let content = window.contentView().ok_or_else(|| Fail::new("no_window", "ompi's window has no content view"))?;
    let height = content.frame().size.height;
    let revealed = with_slot(block, |s| {
        let revealed = place.is_some() && s.place.is_none();
        if let Some(at) = s.pointer {
            pointer::moving_page(&window, &s.web, at);
        }
        let (vw, vh) = s.viewport;
        let viewport = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(vw, vh));
        let (mut frame, bounds, radius) = place.and_then(|p| page_slice(p, s.viewport))
            .unwrap_or((NSRect::new(NSPoint::new(-vw - 200.0, 0.0), viewport.size), viewport, 0.0));
        if !content.isFlipped() {
            frame.origin.y = height - frame.origin.y - frame.size.height;
        }
        s.container.setFrame(frame);
        s.container.setBounds(bounds);
        s.web.setFrame(viewport);
        // Round the page, not the moving cut through its middle.
        if let Some(layer) = s.web.layer() {
            layer.setCornerRadius(radius);
            layer.setMasksToBounds(radius > 0.0);
        }
        s.place = place;
        Ok(revealed)
    })?;
    // A background page can change its title or address without finishing a navigation.
    if revealed {
        refresh(block);
    }
    Ok(())
}

/// The ops that answer at once.
fn sync_op(mtm: MainThreadMarker, block: u64, op: &str, req: &Value) -> Answer {
    match op {
        "state" => {
            refresh(block);
            let web = web_of(block)?;
            with_slot(block, |s| {
                Ok(json!({
                    "url": s.url, "title": s.title, "loading": unsafe { web.isLoading() },
                    "back": unsafe { web.canGoBack() }, "forward": unsafe { web.canGoForward() },
                    // Shown: the picture-in-picture brings a page omp acts in, and its sidebar tab
                    // has it at any time, so omp needn't tell the user where to find it.
                    "width": s.viewport.0, "height": s.viewport.1, "shown": true,
                    "responsive": !s.engine.unresponsive_now(),
                }))
            })
        }
        "goto" => {
            let url = req["url"].as_str().ok_or_else(|| Fail::new("invalid", "goto needs a url"))?;
            let web = web_of(block)?;
            engine::before_load(block, &web);
            load(&web, url)?;
            Ok(json!({}))
        }
        "nav" => {
            let web = web_of(block)?;
            engine::before_load(block, &web);
            match req["go"].as_str() {
                Some("back") => unsafe { web.goBack() },
                Some("forward") => unsafe { web.goForward() },
                Some("reload") => unsafe { web.reload() },
                _ => return Err(Fail::new("invalid", "nav goes back, forward or reload")),
            };
            Ok(json!({}))
        }
        "dialogs" => with_slot(block, |s| {
            s.policy = req["policy"].as_str().unwrap_or("default").to_owned();
            Ok(json!({}))
        }),
        "dialog" => {
            let held = with_slot(block, |s| Ok(s.held.take()))?;
            let accept = req["accept"].as_bool().unwrap_or(false);
            match held {
                Some(Held::Confirm(b)) => b.call((Bool::new(accept),)),
                Some(Held::Prompt(b, default)) => {
                    if accept {
                        let text = ns(req["text"].as_str().unwrap_or(&default));
                        b.call((Retained::as_ptr(&text) as *mut NSString,));
                    } else {
                        b.call((std::ptr::null_mut(),));
                    }
                }
                None => return Err(Fail::new("failed", "no confirm or prompt is open")),
            }
            Ok(json!({}))
        }
        "scripts" => {
            let web = web_of(block)?;
            let ucc = unsafe { web.configuration().userContentController() };
            unsafe { ucc.removeAllUserScripts() };
            own_script(mtm, &ucc);
            for s in req["scripts"].as_array().into_iter().flatten() {
                let at = if s["at"].as_str() == Some("end") { WKUserScriptInjectionTime::AtDocumentEnd } else { WKUserScriptInjectionTime::AtDocumentStart };
                let script = unsafe {
                    WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(
                        WKUserScript::alloc(mtm),
                        &ns(s["source"].as_str().unwrap_or_default()),
                        at,
                        s["frames"].as_str() == Some("main"),
                        &world(mtm, s["world"].as_str().unwrap_or("page")),
                    )
                };
                unsafe { ucc.addUserScript(&script) };
            }
            Ok(json!({}))
        }
        "viewport" => {
            let w = req["width"].as_f64().filter(|w| *w > 0.0).ok_or_else(|| Fail::new("invalid", "viewport needs a width"))?;
            let h = req["height"].as_f64().filter(|h| *h > 0.0).ok_or_else(|| Fail::new("invalid", "viewport needs a height"))?;
            let place = with_slot(block, |s| {
                s.viewport = (w, h);
                Ok(s.place)
            })?;
            let app = with_slot(block, |s| Ok(s.delegate.ivars().app.clone()))?;
            put(&app, block, place)?;
            Ok(json!({}))
        }
        "clipboard" => {
            let pb = NSPasteboard::generalPasteboard();
            match req["text"].as_str() {
                Some(t) => {
                    pb.clearContents();
                    pb.setString_forType(&ns(t), unsafe { NSPasteboardTypeString });
                    Ok(json!({}))
                }
                None => Ok(json!({ "text": pb.stringForType(unsafe { NSPasteboardTypeString }).map(|s| s.to_string()).unwrap_or_default() })),
            }
        }
        "edit" => {
            let web = web_of(block)?;
            let none: Option<&AnyObject> = None;
            match req["action"].as_str() {
                Some("selectAll") => unsafe { msg_send![&*web, selectAll: none] },
                Some("copy") => unsafe { msg_send![&*web, copy: none] },
                Some("paste") => unsafe { msg_send![&*web, paste: none] },
                Some("cut") => unsafe { msg_send![&*web, cut: none] },
                _ => return Err(Fail::new("unsupported", "that edit isn't supported")),
            }
            Ok(json!({}))
        }
        "agent" => {
            let web = web_of(block)?;
            unsafe { web.setCustomUserAgent(req["value"].as_str().map(ns).as_deref()) };
            Ok(json!({}))
        }
        "appearance" => {
            let web = web_of(block)?;
            let name = match req["value"].as_str() {
                Some("dark") => Some(unsafe { NSAppearanceNameDarkAqua }),
                Some("light") => Some(unsafe { NSAppearanceNameAqua }),
                _ => None,
            };
            web.setAppearance(name.and_then(NSAppearance::appearanceNamed).as_deref());
            Ok(json!({}))
        }
        "allow" => with_slot(block, |s| {
            s.allow = req["hosts"].as_array().into_iter().flatten().filter_map(|h| h.as_str().map(str::to_owned)).collect();
            Ok(json!({}))
        }),
        _ => more::sync(block, op, req).unwrap_or_else(|| Err(Fail::new("unsupported", format!("ompi's browser doesn't do `{op}` yet; tell ompi with the ompi_report tool if you need it")))),
    }
}

/// `eval`: a function's source called with `args`, in the page's world or omp's isolated one,
/// in the main frame or a child frame by path. The value comes back through JSON, so it is
/// what `JSON.stringify` makes of it.
fn eval(mtm: MainThreadMarker, block: u64, req: &Value) -> Result<oneshot::Receiver<Answer>, Fail> {
    let web = web_of(block)?;
    let source = req["function"].as_str().ok_or_else(|| Fail::new("invalid", "eval needs a function"))?;
    let frame = match req["frame"].as_str() {
        Some(path) => Some(with_slot(block, |s| s.frames.get(path).cloned().ok_or_else(|| Fail::new("not_found", format!("no frame at {path}"))))?),
        None => None,
    };
    let args = req.get("args").cloned().unwrap_or(json!([])).to_string();
    let body = format!("const __a = JSON.parse(__ompiArgs);\nconst __f = ({source}\n);\nconst __r = await __f.apply(null, __a);\nreturn __r === undefined ? null : JSON.stringify({{ v: __r }});");
    let key = ns("__ompiArgs");
    let value = ns(&args);
    let dict = NSDictionary::<NSString, AnyObject>::from_slices(&[&*key], &[value.as_ref()]);
    let (tx, rx) = oneshot::channel();
    let tx = RefCell::new(Some(tx));
    let done = RcBlock::new(move |result: *mut AnyObject, error: *mut NSError| {
        let Some(tx) = tx.borrow_mut().take() else { return };
        let answer = if let Some(error) = unsafe { error.as_ref() } {
            let message = error
                .userInfo()
                .objectForKey(&ns("WKJavaScriptExceptionMessage"))
                .and_then(|m| m.downcast_ref::<NSString>().map(|s| s.to_string()))
                .unwrap_or_else(|| error.localizedDescription().to_string());
            Err(Fail::new("js", message))
        } else {
            match unsafe { result.as_ref() }.and_then(|r| r.downcast_ref::<NSString>().map(|s| s.to_string())) {
                Some(json_text) => serde_json::from_str::<Value>(&json_text)
                    .map(|v| json!({ "value": v["v"] }))
                    .map_err(|e| Fail::new("js", format!("the page's value isn't JSON: {e}"))),
                None => Ok(json!({})),
            }
        };
        let _ = tx.send(answer);
    });
    unsafe {
        web.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
            &ns(&body),
            Some(&dict),
            frame.as_deref(),
            &world(mtm, req["world"].as_str().unwrap_or("page")),
            Some(&done),
        )
    };
    Ok(rx)
}

/// `capture`: the viewport, or `rect` of it (CSS px), as base64 JPEG or PNG, at `scale` CSS px
/// to a pixel. A full page goes through `more::full_capture`.
fn capture(mtm: MainThreadMarker, block: u64, req: &Value) -> Result<oneshot::Receiver<Answer>, Fail> {
    let web = web_of(block)?;
    let (vw, vh) = with_slot(block, |s| Ok(s.viewport))?;
    let r = &req["rect"];
    let rect = match (r["x"].as_f64(), r["y"].as_f64(), r["width"].as_f64(), r["height"].as_f64()) {
        (Some(x), Some(y), Some(w), Some(h)) => NSRect::new(NSPoint::new(x, y), NSSize::new(w, h)),
        _ => NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(vw, vh)),
    };
    let scale = req["scale"].as_f64().filter(|s| *s > 0.0).unwrap_or(1.0);
    let png = req["format"].as_str() == Some("png");
    let quality = req["quality"].as_f64().unwrap_or(80.0).clamp(1.0, 100.0) / 100.0;
    let config = unsafe { WKSnapshotConfiguration::new(mtm) };
    unsafe {
        config.setRect(rect);
        config.setSnapshotWidth(Some(&NSNumber::new_f64(rect.size.width * scale)));
        config.setAfterScreenUpdates(true);
    }
    let (tx, rx) = oneshot::channel();
    let tx = RefCell::new(Some(tx));
    let done = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
        let Some(tx) = tx.borrow_mut().take() else { return };
        let answer = match (unsafe { image.as_ref() }, unsafe { error.as_ref() }) {
            (Some(image), _) => encode(image, (rect.size.width * scale, rect.size.height * scale), png, quality).ok_or_else(|| Fail::new("failed", "the page drew no frame")),
            (None, Some(e)) => Err(Fail::new("failed", e.localizedDescription().to_string())),
            _ => Err(Fail::new("failed", "the page drew no frame")),
        };
        let _ = tx.send(answer);
    });
    unsafe { web.takeSnapshotWithConfiguration_completionHandler(Some(&config), &done) };
    Ok(rx)
}

/// `image` drawn at `pixels` (width, height) and encoded. Drawn, not taken as it is: WebKit's
/// snapshot comes at the screen's backing scale (twice the asked size on a Retina screen) and its
/// PDF at one pixel per point, and omp reads a picture at the scale it asked for.
fn encode(image: &NSImage, pixels: (f64, f64), png: bool, quality: f64) -> Option<Value> {
    let (w, h) = (pixels.0.round().max(1.0), pixels.1.round().max(1.0));
    let rep = unsafe {
        NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
            <NSBitmapImageRep as objc2::AllocAnyThread>::alloc(),
            std::ptr::null_mut(),
            w as isize,
            h as isize,
            8,
            4,
            true,
            false,
            objc2_app_kit::NSDeviceRGBColorSpace,
            0,
            0,
        )
    }?;
    let ctx = NSGraphicsContext::graphicsContextWithBitmapImageRep(&rep)?;
    NSGraphicsContext::saveGraphicsState_class();
    NSGraphicsContext::setCurrentContext(Some(&ctx));
    image.drawInRect(NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(w, h)));
    ctx.flushGraphics();
    NSGraphicsContext::restoreGraphicsState_class();
    let factor = NSNumber::new_f64(quality);
    let props = NSDictionary::from_slices(&[unsafe { NSImageCompressionFactor }], &[factor.as_ref()]);
    let ty = if png { NSBitmapImageFileType::PNG } else { NSBitmapImageFileType::JPEG };
    let data = unsafe { rep.representationUsingType_properties(ty, &props) }?;
    Some(json!({ "data": base64::engine::general_purpose::STANDARD.encode(data.to_vec()), "width": rep.pixelsWide(), "height": rep.pixelsHigh() }))
}

/// A modifier key's macOS key code and flag.
fn modifier(key: &str) -> Option<(u16, NSEventModifierFlags)> {
    Some(match key {
        "Meta" => (55, NSEventModifierFlags::Command),
        "Shift" => (56, NSEventModifierFlags::Shift),
        "CapsLock" => (57, NSEventModifierFlags::CapsLock),
        "Alt" => (58, NSEventModifierFlags::Option),
        "Control" => (59, NSEventModifierFlags::Control),
        _ => return None,
    })
}

/// A key's macOS key code (from its DOM `code`) and the characters AppKit gives it; `None` for a
/// key with no characters.
fn key_of(key: &str, code: Option<&str>) -> Option<(u16, String)> {
    const F: fn(u32) -> String = |c| char::from_u32(c).map(String::from).unwrap_or_default();
    const FN: [u16; 12] = [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111];
    if let Some(n) = key.strip_prefix('F').and_then(|n| n.parse::<usize>().ok()).filter(|n| (1..=12).contains(n)) {
        return Some((FN[n - 1], F(0xF703 + n as u32)));
    }
    let special = match key {
        "Enter" => Some((36, "\r".to_owned())),
        "Tab" => Some((48, "\t".to_owned())),
        " " => Some((49, " ".to_owned())),
        "Backspace" => Some((51, "\u{7f}".to_owned())),
        "Escape" => Some((53, "\u{1b}".to_owned())),
        "Delete" => Some((117, F(0xF728))),
        "ArrowLeft" => Some((123, F(0xF702))),
        "ArrowRight" => Some((124, F(0xF703))),
        "ArrowDown" => Some((125, F(0xF701))),
        "ArrowUp" => Some((126, F(0xF700))),
        "Home" => Some((115, F(0xF729))),
        "End" => Some((119, F(0xF72B))),
        "PageUp" => Some((116, F(0xF72C))),
        "PageDown" => Some((121, F(0xF72D))),
        _ => None,
    };
    if special.is_some() {
        return special;
    }
    const LETTERS: [u16; 26] = [0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6];
    const DIGITS: [u16; 10] = [29, 18, 19, 20, 21, 23, 22, 26, 28, 25];
    let kc = match code {
        Some(c) if c.len() == 4 && c.starts_with("Key") => LETTERS.get((c.as_bytes()[3].wrapping_sub(b'A')) as usize).copied(),
        Some(c) if c.len() == 6 && c.starts_with("Digit") => DIGITS.get((c.as_bytes()[5].wrapping_sub(b'0')) as usize).copied(),
        _ => None,
    };
    (key.chars().count() == 1).then(|| (kc.unwrap_or(0), key.to_owned()))
}

fn flags(mods: &Value) -> NSEventModifierFlags {
    let mut f = NSEventModifierFlags::empty();
    for m in mods.as_array().into_iter().flatten().filter_map(Value::as_str) {
        f |= match m {
            "shift" => NSEventModifierFlags::Shift,
            "ctrl" => NSEventModifierFlags::Control,
            "alt" => NSEventModifierFlags::Option,
            "meta" => NSEventModifierFlags::Command,
            _ => NSEventModifierFlags::empty(),
        };
    }
    f
}

/// `input`: trusted mouse and key events sent to the web view, text inserted as typed. The view
/// takes the keyboard while keys go in, then hands it back. Wheel steps come back to be
/// scrolled by script: `(x, y, dx, dy)`.
fn input(_mtm: MainThreadMarker, app: &AppHandle, block: u64, req: &Value) -> Result<Vec<(f64, f64, f64, f64)>, Fail> {
    let web = web_of(block)?;
    let (_, vh) = with_slot(block, |s| Ok(s.viewport))?;
    let window = main_window(app)?;
    let number = window.windowNumber();
    let now = NSProcessInfo::processInfo().systemUptime();
    DRIVEN.with(|d| {
        let mut d = d.borrow_mut();
        d.push_back(now.to_bits());
        if d.len() > 32 {
            d.pop_front();
        }
    });
    with_slot(block, |s| {
        s.driven = Some(Instant::now());
        Ok(())
    })?;
    let mut wheel = Vec::new();
    let mut previous = None;
    let mut keys = false;
    let mut held = with_slot(block, |s| Ok(s.button))?;
    let mut points = None;
    for step in req["events"].as_array().into_iter().flatten() {
        let mods = flags(&step["mods"]);
        match step["type"].as_str() {
            Some("mouse") => {
                let (x, y) = (step["x"].as_f64().unwrap_or(0.0), step["y"].as_f64().unwrap_or(0.0));
                points = Some((x, y));
                let at = web.convertPoint_toView(NSPoint::new(x, if web.isFlipped() { y } else { vh - y }), None);
                let button = step["button"].as_str().unwrap_or("left");
                let action = step["action"].as_str().unwrap_or("move");
                let ty = match (action, button) {
                    ("down", "right") => NSEventType::RightMouseDown,
                    ("up", "right") => NSEventType::RightMouseUp,
                    ("down", "middle") => NSEventType::OtherMouseDown,
                    ("up", "middle") => NSEventType::OtherMouseUp,
                    ("down", _) => NSEventType::LeftMouseDown,
                    ("up", _) => NSEventType::LeftMouseUp,
                    _ => match held {
                        Some("right") => NSEventType::RightMouseDragged,
                        Some("middle") => NSEventType::OtherMouseDragged,
                        Some(_) => NSEventType::LeftMouseDragged,
                        None => NSEventType::MouseMoved,
                    },
                };
                held = match action {
                    "down" => Some(match button { "right" => "right", "middle" => "middle", _ => "left" }),
                    "up" => None,
                    _ => held,
                };
                let clicks = step["clicks"].as_i64().unwrap_or(if action == "move" { 0 } else { 1 }) as isize;
                let pressure = if action == "down" || held.is_some() { 1.0 } else { 0.0 };
                let Some(ev) = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(ty, at, mods, now, number, None, 0, clicks, pressure) else { continue };
                // A click takes the keyboard, as it does for the user.
                if action == "down" && !keys {
                    previous = take_keyboard(&window, &web);
                    keys = true;
                }
                unsafe {
                    match ty {
                        NSEventType::LeftMouseDown => msg_send![&*web, mouseDown: &*ev],
                        NSEventType::LeftMouseUp => msg_send![&*web, mouseUp: &*ev],
                        NSEventType::RightMouseDown => msg_send![&*web, rightMouseDown: &*ev],
                        NSEventType::RightMouseUp => msg_send![&*web, rightMouseUp: &*ev],
                        NSEventType::OtherMouseDown => msg_send![&*web, otherMouseDown: &*ev],
                        NSEventType::OtherMouseUp => msg_send![&*web, otherMouseUp: &*ev],
                        NSEventType::LeftMouseDragged => msg_send![&*web, mouseDragged: &*ev],
                        NSEventType::RightMouseDragged => msg_send![&*web, rightMouseDragged: &*ev],
                        NSEventType::OtherMouseDragged => msg_send![&*web, otherMouseDragged: &*ev],
                        _ => pointer::send(&window, &web, &ev)?,
                    }
                }
            }
            Some("wheel") => wheel.push((
                step["x"].as_f64().unwrap_or(0.0),
                step["y"].as_f64().unwrap_or(0.0),
                step["dx"].as_f64().unwrap_or(0.0),
                step["dy"].as_f64().unwrap_or(0.0),
            )),
            Some("key") => {
                if !keys {
                    previous = take_keyboard(&window, &web);
                    keys = true;
                }
                let key = step["key"].as_str().unwrap_or_default();
                let down = step["action"].as_str() != Some("up");
                // A modifier is a flag change to AppKit, not a key press. As a key press it had no
                // characters, and an unhandled press with none matches the first menu item with no
                // shortcut of its own, About ompi, so a page pressing ⌘ opened the About window.
                if let Some((code, flag)) = modifier(key) {
                    let now_flags = if down { mods.union(flag) } else { mods.difference(flag) };
                    let Some(ev) = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(NSEventType::FlagsChanged, NSPoint::new(0.0, 0.0), now_flags, now, number, None, &ns(""), &ns(""), false, code) else { continue };
                    let _: () = unsafe { msg_send![&*web, flagsChanged: &*ev] };
                    continue;
                }
                // shortcut: a key AppKit gives no characters (Insert, F13…) is dropped, for the same
                // reason; map it in `key_of` if a page needs one.
                let Some((code, chars)) = key_of(key, step["code"].as_str()) else { continue };
                let text = step["text"].as_str().map(str::to_owned).unwrap_or(chars);
                let ty = if down { NSEventType::KeyDown } else { NSEventType::KeyUp };
                let Some(ev) = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(ty, NSPoint::new(0.0, 0.0), mods, now, number, None, &ns(&text), &ns(&text), false, code) else { continue };
                deliver(&web, &ev, down);
            }
            Some("text") => {
                if !keys {
                    previous = take_keyboard(&window, &web);
                    keys = true;
                }
                let text = ns(step["text"].as_str().unwrap_or_default());
                let none = NSRange::new(usize::MAX >> 1, 0);
                unsafe { msg_send![&*web, insertText: &*text, replacementRange: none] }
            }
            _ => {}
        }
    }
    with_slot(block, |s| {
        s.button = held;
        s.pointer = points.or(s.pointer);
        Ok(())
    })?;
    // The keyboard goes back where it was once the page has answered (`give_back`), unless the
    // user had it in this page. Kept from the first `input` of a run, so a second doesn't keep
    // the page as where to go back to.
    if keys && !previous.as_deref().is_some_and(|p| is(p, &web)) {
        with_slot(block, |s| {
            s.restore = s.restore.take().or(previous);
            Ok(())
        })?;
    }
    Ok(wheel)
}

/// The keyboard back to who had it before omp's keys, unless someone has taken it from the page
/// since.
fn give_back(app: &AppHandle, block: u64) {
    let next = pointer::release();
    let Some(previous) = with_slot(block, |s| Ok(s.restore.take())).ok().flatten().map(|p| next.unwrap_or(p)).or_else(robbed) else { return };
    let (Ok(window), Ok(web)) = (main_window(app), web_of(block)) else { return };
    if window.firstResponder().is_some_and(|r| is(&r, &web)) {
        window.makeFirstResponder(Some(&previous));
        GIVEN_BACK.set(Some((Instant::now(), previous)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opening_and_scrolling_crop_the_page_without_rescaling_it() {
        let mut p = Place { x: 100.0, y: 50.0, w: 400.0, h: 300.0, radius: 7.0, clip: Some([220.0, 120.0, 500.0, 290.0]) };
        let viewport = (800.0, 400.0);
        let (frame, bounds, radius) = page_slice(p, viewport).unwrap();
        assert_eq!(frame, NSRect::new(NSPoint::new(220.0, 120.0), NSSize::new(280.0, 170.0)));
        assert_eq!(bounds, NSRect::new(NSPoint::new(240.0, 20.0), NSSize::new(560.0, 340.0)));
        assert_eq!(radius, 14.0);
        p.clip = Some([100.0, 50.0, 500.0, 90.0]);
        assert!(page_slice(p, viewport).is_none()); // only the letterbox is visible
        p.clip = None;
        let (frame, bounds, _) = page_slice(p, viewport).unwrap();
        assert_eq!(frame, NSRect::new(NSPoint::new(100.0, 100.0), NSSize::new(400.0, 200.0)));
        assert_eq!(bounds, NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(800.0, 400.0)));
    }

    #[test]
    fn an_allowlist_takes_a_host_and_what_is_under_it() {
        let allow = vec!["example.com".to_owned(), "*.docs.rs".to_owned()];
        assert!(host_allowed(&allow, "https://example.com/a"));
        assert!(host_allowed(&allow, "https://www.example.com:8080/"));
        assert!(host_allowed(&allow, "https://serde.docs.rs/x"));
        assert!(!host_allowed(&allow, "https://evil-example.com/"));
        assert!(host_allowed(&allow, "about:blank"));
        assert!(host_allowed(&[], "https://anything.test/"));
    }

    #[test]
    fn keys_have_their_macos_codes() {
        assert_eq!(key_of("Enter", Some("Enter")), Some((36, "\r".to_owned())));
        assert_eq!(key_of("a", Some("KeyA")), Some((0, "a".to_owned())));
        assert_eq!(key_of("Z", Some("KeyZ")), Some((6, "Z".to_owned())));
        assert_eq!(key_of("7", Some("Digit7")), Some((26, "7".to_owned())));
        assert_eq!(key_of("ArrowUp", None).map(|k| k.0), Some(126));
        assert_eq!(key_of("F1", Some("F1")), Some((122, "\u{F704}".to_owned())));
    }

    #[test]
    fn no_key_press_goes_in_without_characters() {
        // An empty press reached the menu as About ompi; modifiers go in as flag changes.
        for k in ["Meta", "Shift", "Alt", "Control", "CapsLock"] {
            assert!(modifier(k).is_some(), "{k}");
            assert_eq!(key_of(k, None), None, "{k}");
        }
        assert_eq!(key_of("Insert", Some("Insert")), None);
        assert_eq!(key_of("F13", None), None);
    }
}
