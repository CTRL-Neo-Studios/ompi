//! omp's pointer moves (plans/W81-faults-from-use.md §3). WebKit no longer hears a move sent to the
//! web view: it listens through the owner of the view's tracking area, and drops a move when
//! another view is on top at that point, or when the window isn't the one in front. ompi's pages
//! are often small, cropped or out of sight, with another app in front, so both questions are
//! answered for omp: which view is hit for the length of one call, and that the window is in
//! front until the page has noticed the move.
//!
//! Two more answers keep what omp does from being undone: where the pointer is, just after ompi
//! moved a page omp points in, and who has the keyboard while omp's keys go in.

use super::*;
use objc2::runtime::{AnyClass, Imp, Sel};
use objc2::{ffi, sel, Message};
use std::cell::Cell;
use std::sync::OnceLock;

/// How long a page that listens takes at most; a page seen as behind hears nothing.
const HEARD: Duration = Duration::from_millis(150);
/// The same for a page just told it is in front, and how often it is told: the user changing apps
/// at that moment can undo it.
const HEARD_AWAKE: Duration = Duration::from_millis(400);
const WAKES: usize = 3;
/// How long after a page is moved WebKit may still ask where the pointer is.
const MOVED: Duration = Duration::from_millis(250);
/// The longest a page keeps the keyboard for omp's keys, whatever happens to them.
const HOLD: Duration = Duration::from_secs(3);

thread_local! {
    /// The view every hit test in ompi's window finds, for the length of one move.
    static HIT: RefCell<Option<Retained<NSView>>> = const { RefCell::new(None) };
    /// The window that says it is in front.
    static FRONT: Cell<*const AnyObject> = const { Cell::new(std::ptr::null()) };
    /// Where omp points in a page that was just moved, from the page's top left.
    static POINTS: RefCell<Option<Points>> = const { RefCell::new(None) };
    /// The page that has the keyboard for omp's keys, and who asked for it since.
    static HOLDS: RefCell<Option<Hold>> = const { RefCell::new(None) };
}

struct Points {
    since: Instant,
    at: NSPoint,
    /// Who hears the page's pointer.
    hears: Option<Retained<AnyObject>>,
}

struct Hold {
    since: Instant,
    page: Retained<NSResponder>,
    next: Option<Retained<NSResponder>>,
}

type HitTest = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, NSPoint) -> *mut NSView;
type IsKey = unsafe extern "C-unwind" fn(*mut AnyObject, Sel) -> Bool;
type MouseAt = unsafe extern "C-unwind" fn(*mut AnyObject, Sel) -> NSPoint;
type Hear = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut NSEvent);
type MakeFirst = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut NSResponder) -> Bool;
static HIT_TEST: OnceLock<Imp> = OnceLock::new();
static IS_KEY: OnceLock<Imp> = OnceLock::new();
static MOUSE_AT: OnceLock<Imp> = OnceLock::new();
static MAKE_FIRST: OnceLock<Imp> = OnceLock::new();
/// `mouseEntered:`, `mouseExited:` and `mouseMoved:`.
static HEAR: [OnceLock<Imp>; 3] = [OnceLock::new(), OnceLock::new(), OnceLock::new()];

unsafe extern "C-unwind" fn hit_test(this: *mut AnyObject, cmd: Sel, at: NSPoint) -> *mut NSView {
    if let Some(view) = HIT.with(|h| h.borrow().as_ref().map(|v| Retained::as_ptr(v) as *mut NSView)) {
        return view;
    }
    let original: HitTest = unsafe { std::mem::transmute(*HIT_TEST.get().expect("set before this is")) };
    unsafe { original(this, cmd, at) }
}

unsafe extern "C-unwind" fn is_key(this: *mut AnyObject, cmd: Sel) -> Bool {
    if std::ptr::eq(FRONT.get(), this) {
        return Bool::YES;
    }
    let original: IsKey = unsafe { std::mem::transmute(*IS_KEY.get().expect("set before this is")) };
    unsafe { original(this, cmd) }
}

/// WebKit asks this each time a page's view has moved, and gives the page the answer as if it were
/// a place in the page: the user's pointer, wherever it was, ended omp's hover.
unsafe extern "C-unwind" fn mouse_at(this: *mut AnyObject, cmd: Sel) -> NSPoint {
    let points = POINTS.with(|p| p.borrow().as_ref().filter(|p| p.since.elapsed() < MOVED).map(|p| p.at));
    if let Some(at) = points.filter(|_| asked_by_webkit()) {
        // WebKit counts from the top of the window; the window, from its bottom.
        let frame: NSRect = unsafe { msg_send![this, frame] };
        return NSPoint::new(at.x, frame.size.height - at.y);
    }
    let original: MouseAt = unsafe { std::mem::transmute(*MOUSE_AT.get().expect("set before this is")) };
    unsafe { original(this, cmd) }
}

/// A page that slides under the user's pointer, or away from it, hears it come and go. While omp
/// points there and the user's hand is still, that isn't theirs.
unsafe extern "C-unwind" fn hear<const N: usize>(this: *mut AnyObject, cmd: Sel, event: *mut NSEvent) {
    let slid = !moving() && POINTS.with(|p| p.borrow().as_ref().is_some_and(|p| p.since.elapsed() < MOVED && p.hears.as_ref().is_some_and(|h| std::ptr::eq(Retained::as_ptr(h), this))));
    if slid && unsafe { event.as_ref() }.is_some_and(|e| e.deltaX() == 0.0 && e.deltaY() == 0.0) {
        return;
    }
    let original: Hear = unsafe { std::mem::transmute(*HEAR[N].get().expect("set before this is")) };
    unsafe { original(this, cmd, event) }
}

/// AppKit asks the same, for its own tracking: it gets the truth.
fn asked_by_webkit() -> bool {
    use std::ffi::{c_char, c_int, c_void, CStr};
    #[repr(C)]
    struct Image {
        path: *const c_char,
        base: *mut c_void,
        symbol: *const c_char,
        at: *mut c_void,
    }
    unsafe extern "C" {
        fn backtrace(frames: *mut *mut c_void, size: c_int) -> c_int;
        fn dladdr(address: *const c_void, image: *mut Image) -> c_int;
    }
    let image = |a: *const c_void| {
        let mut i = std::mem::MaybeUninit::<Image>::zeroed();
        (unsafe { dladdr(a, i.as_mut_ptr()) } != 0).then(|| unsafe { i.assume_init() })
    };
    let mut frames = [std::ptr::null_mut(); 8];
    let n = unsafe { backtrace(frames.as_mut_ptr(), frames.len() as c_int) } as usize;
    let own = image(mouse_at as *const c_void).map(|i| i.base);
    let caller = frames[..n].iter().filter_map(|f| image(*f)).find(|i| Some(i.base) != own);
    caller.is_some_and(|i| unsafe { CStr::from_ptr(i.path) }.to_bytes().ends_with(b"/WebKit"))
}

/// ompi's own page moves its focus as things happen, and takes the keyboard with it: a card that
/// closed while omp typed cut "hello" to "h". It gets it when omp's keys are in.
unsafe extern "C-unwind" fn make_first(this: *mut AnyObject, cmd: Sel, who: *mut NSResponder) -> Bool {
    let held = HOLDS.with(|h| {
        let mut h = h.borrow_mut();
        let Some(hold) = h.as_mut().filter(|h| h.since.elapsed() < HOLD) else { return false };
        if std::ptr::eq(Retained::as_ptr(&hold.page), who) || clicked() {
            return false;
        }
        hold.next = unsafe { Retained::retain(who) };
        true
    });
    if held {
        return Bool::YES;
    }
    let original: MakeFirst = unsafe { std::mem::transmute(*MAKE_FIRST.get().expect("set before this is")) };
    unsafe { original(this, cmd, who) }
}

/// The user is pressing the mouse button.
pub(super) fn clicked() -> bool {
    MainThreadMarker::new().and_then(|m| NSApplication::sharedApplication(m).currentEvent()).is_some_and(|e| e.r#type() == NSEventType::LeftMouseDown)
}

/// Keep the keyboard with `web` until `release`.
pub(super) fn hold(window: &NSWindow, web: &WKWebView) {
    if wrap(window, sel!(makeFirstResponder:), unsafe { std::mem::transmute::<MakeFirst, Imp>(make_first) }, &MAKE_FIRST).is_ok() {
        HOLDS.set(Some(Hold { since: Instant::now(), page: Retained::into_super(Retained::into_super(web.retain())), next: None }));
    }
}

/// omp's keys are in: who asked for the keyboard meanwhile.
pub(super) fn release() -> Option<Retained<NSResponder>> {
    HOLDS.take().and_then(|h| h.next)
}

/// A page omp points at `at` in is being moved.
pub(super) fn moving_page(window: &NSWindow, web: &WKWebView, at: (f64, f64)) {
    if wrap(window, sel!(mouseLocationOutsideOfEventStream), unsafe { std::mem::transmute::<MouseAt, Imp>(mouse_at) }, &MOUSE_AT).is_err() {
        return;
    }
    let hears = hearer(web);
    if let Some(h) = &hears {
        let to: [(Sel, Hear); 3] = [(sel!(mouseEntered:), hear::<0>), (sel!(mouseExited:), hear::<1>), (sel!(mouseMoved:), hear::<2>)];
        for (original, (sel, imp)) in HEAR.iter().zip(to) {
            let _ = wrap(h, sel, unsafe { std::mem::transmute::<Hear, Imp>(imp) }, original);
        }
    }
    POINTS.set(Some(Points { since: Instant::now(), at: NSPoint::new(at.0, at.1), hears }));
}

/// Who hears the page's pointer: the owner of its view's tracking area.
fn hearer(web: &WKWebView) -> Option<Retained<AnyObject>> {
    web.trackingAreas().iter().filter_map(|a| a.owner()).find(|o| {
        let hears: Bool = unsafe { msg_send![&**o, respondsToSelector: sel!(mouseMoved:)] };
        hears.as_bool() && !std::ptr::eq(Retained::as_ptr(o), web as *const _ as *const AnyObject)
    })
}

/// A move is being sent.
pub(super) fn moving() -> bool {
    HIT.with(|h| h.borrow().is_some())
}

/// Put `imp` in front of `object`'s own method, once. Only on a class of the window library's own:
/// on AppKit's it would reach every window and view.
fn wrap(object: &AnyObject, sel: Sel, imp: Imp, original: &OnceLock<Imp>) -> Result<(), Fail> {
    if original.get().is_some() {
        return Ok(());
    }
    let class: &AnyClass = unsafe { msg_send![object, class] };
    let name = class.name().to_string_lossy();
    let method = class.instance_method(sel).filter(|_| !name.starts_with("NS")).ok_or_else(|| Fail::new("failed", format!("ompi can't move the pointer in a {name}")))?;
    let _ = original.set(method.implementation());
    unsafe { ffi::class_replaceMethod(class as *const AnyClass as *mut AnyClass, sel, imp, ffi::method_getTypeEncoding(method)) };
    Ok(())
}

/// Send one move to whoever hears the page's pointer.
pub(super) fn send(window: &NSWindow, web: &WKWebView, event: &NSEvent) -> Result<(), Fail> {
    let Some(owner) = hearer(web) else {
        let _: () = unsafe { msg_send![web, mouseMoved: event] };
        return Ok(());
    };
    let content = window.contentView().ok_or_else(|| Fail::new("no_window", "ompi's window has no content view"))?;
    wrap(&content, sel!(hitTest:), unsafe { std::mem::transmute::<HitTest, Imp>(hit_test) }, &HIT_TEST)?;
    HIT.set(Some(Retained::into_super(web.retain())));
    let _: () = unsafe { msg_send![&*owner, mouseMoved: event] };
    HIT.set(None);
    Ok(())
}

/// Have WebKit look again at whether the page's window is in front, and find that it is.
fn wake(app: &AppHandle, block: u64) -> Result<(), Fail> {
    let (window, web) = (main_window(app)?, web_of(block)?);
    wrap(&window, sel!(isKeyWindow), unsafe { std::mem::transmute::<IsKey, Imp>(is_key) }, &IS_KEY)?;
    FRONT.set(Retained::as_ptr(&window) as *const AnyObject);
    web.viewDidMoveToWindow();
    Ok(())
}

impl MacHost {
    pub(super) async fn ask(&self, block: u64, function: String) -> Answer {
        let rx = on_main(&self.app, move |mtm| eval(mtm, block, &json!({ "function": function, "args": [], "world": "isolated" }))).await??;
        rx.await.map_err(|_| Fail::new("failed", "the page went away"))?
    }

    /// How many `event`s the page has had so far; `None` for the keys of a frame in it.
    pub(super) async fn got(&self, block: u64, event: &str) -> Result<Option<u64>, Fail> {
        Ok(self.ask(block, format!("function () {{ return '{event}' === 'keydown' && /^I?FRAME$/.test(document.activeElement?.tagName) ? null : globalThis.ompiGot?.{event}; }}")).await?["value"].as_u64())
    }

    /// Wait until the page has had `event` `until` times, for `within` at most: whether it has.
    /// With no count to wait for, until it has answered once.
    pub(super) async fn noticed(&self, block: u64, event: &str, until: Option<u64>, within: Duration) -> Result<bool, Fail> {
        let start = Instant::now();
        loop {
            // A page that went elsewhere on the key counts from nothing again.
            let got = self.got(block, event).await.unwrap_or(None);
            if until.is_none() || got.is_none() || got >= until {
                return Ok(got.is_some());
            }
            if start.elapsed() > within {
                return Ok(false);
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    /// Send `moves` and wait until the page has noticed: whether it did.
    async fn heard(&self, block: u64, moves: &[Value], within: Duration) -> Result<bool, Fail> {
        let before = self.got(block, "mousemove").await?;
        let (app, req) = (self.app.clone(), json!({ "events": moves }));
        on_main(&self.app, move |mtm| input(mtm, &app, block, &req)).await??;
        if self.noticed(block, "mousemove", before.map(|n| n + 1), within).await? {
            return Ok(true);
        }
        let last = moves.last().unwrap_or(&Value::Null);
        // A move over a frame is the frame's own event: the page only shows it as hovered.
        let (x, y) = (last["x"].as_f64().unwrap_or(0.0), last["y"].as_f64().unwrap_or(0.0));
        let look = format!("function () {{ const e = document.elementFromPoint({x}, {y}); return !!e && /^I?FRAME$/.test(e.tagName) && e.matches(':hover'); }}");
        Ok(self.ask(block, look).await?["value"] == json!(true))
    }

    /// Move the pointer in the page, waking the page when it doesn't notice: whether it did.
    ///
    /// The page then stays awake until ompi's window next comes to the front or leaves it. Telling
    /// WebKit any sooner ends the hover, and with it the menu omp opened.
    pub(super) async fn point(&self, block: u64, moves: &[Value]) -> Result<bool, Fail> {
        if self.heard(block, moves, HEARD).await? {
            return Ok(true);
        }
        let mut heard = Ok(false);
        for _ in 0..WAKES {
            let app = self.app.clone();
            on_main(&self.app, move |_| wake(&app, block)).await??;
            heard = self.heard(block, moves, HEARD_AWAKE).await;
            if !matches!(heard, Ok(false)) {
                break;
            }
        }
        on_main(&self.app, |_| FRONT.set(std::ptr::null())).await?;
        heard
    }
}
