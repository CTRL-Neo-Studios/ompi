//! What a page's web process does under omp (plans/W55-browser-engine.md): it crashes (§3.1),
//! loads resources (§3.2, the `network` capability) and hangs (§3.3, `responsive`). The network
//! log and the hang come from WebKit's private calls (W55.D1), each checked before use: without
//! one, its capability isn't in the welcome and omp keeps its own way.

use super::*;
use objc2::runtime::{AnyClass, Sel};
use objc2::ClassType;
use objc2_foundation::{NSHTTPURLResponse, NSURLResponse};

/// A second crash this soon after the first leaves the page blank (W55.D3).
const CRASH_AGAIN: Duration = Duration::from_secs(60);
/// An op still waiting this long has ompi check that the page answers.
pub(super) const CHECK_AFTER: Duration = Duration::from_millis(1500);
/// A check unanswered this long marks the page unresponsive.
const STUCK_AFTER: Duration = Duration::from_millis(1500);
/// `_WKResourceLoadInfoResourceType` for a document (probed in W55.0).
const DOCUMENT: isize = 3;

/// A page's process, as omp should hear of it.
#[derive(Default)]
pub(super) struct Engine {
    crashed_at: Option<Instant>,
    /// Crashed twice within a minute: left blank, with the message ops fail with.
    dead: Option<String>,
    /// WebKit says the page's process doesn't answer.
    unresponsive: bool,
    /// ompi ended the process itself, to load the page in a new one: not a crash.
    killing: bool,
}

const SET_RESOURCE_DELEGATE: &str = "_setResourceLoadDelegate:";
const KILL: &str = "_killWebContentProcessAndResetState";

fn has(sel: &str) -> bool {
    let cls: &AnyClass = WKWebView::class();
    cls.instance_method(Sel::register(&std::ffi::CString::new(sel).unwrap_or_default())).is_some()
}

/// The welcome's optional capabilities this WebKit has.
pub(super) fn capabilities() -> Vec<&'static str> {
    let mut out = Vec::new();
    if has(SET_RESOURCE_DELEGATE) {
        out.push("network");
    }
    if has(KILL) {
        out.push("responsive");
    }
    out
}

/// Every load of the page goes to `delegate`'s resource callbacks, where WebKit has them.
pub(super) fn watch_loads(web: &WKWebView, delegate: &AnyObject) {
    if has(SET_RESOURCE_DELEGATE) {
        let _: () = unsafe { msg_send![web, _setResourceLoadDelegate: delegate] };
    }
}

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_secs_f64() * 1000.0)
}

fn headers(dict: Option<Retained<NSDictionary<NSString, NSString>>>) -> Value {
    let Some(dict) = dict else { return json!({}) };
    let (keys, values) = dict.to_vecs();
    Value::Object(keys.iter().zip(values.iter()).map(|(k, v)| (k.to_string(), Value::String(v.to_string()))).collect())
}

/// The load's id, and whether it is the page's own document (omp's `main`).
fn load_of(info: &AnyObject) -> (u64, bool) {
    let id: u64 = unsafe { msg_send![info, resourceLoadID] };
    let ty: isize = unsafe { msg_send![info, resourceType] };
    let parent: Option<Retained<AnyObject>> = unsafe { msg_send![info, parentFrame] };
    (id, ty == DOCUMENT && parent.is_none())
}

fn response_json(r: &NSURLResponse) -> (Option<isize>, Value) {
    match r.downcast_ref::<NSHTTPURLResponse>() {
        Some(http) => {
            let (keys, values) = http.allHeaderFields().to_vecs();
            let h = keys.iter().zip(values.iter()).filter_map(|(k, v)| Some((k.downcast_ref::<NSString>()?.to_string(), Value::String(v.downcast_ref::<NSString>()?.to_string())))).collect();
            (Some(http.statusCode()), Value::Object(h))
        }
        None => (None, json!({})),
    }
}

pub(super) fn sent(block: u64, logs: &Logs, info: &AnyObject, request: &NSURLRequest) {
    let (id, main) = load_of(info);
    let url = request.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default();
    let method = request.HTTPMethod().map_or_else(|| "GET".into(), |m| m.to_string());
    logs.push(block, "request", json!({ "id": id, "main": main, "url": url, "method": method, "headers": headers(request.allHTTPHeaderFields()), "ts": now_ms() }));
}

pub(super) fn received(block: u64, logs: &Logs, info: &AnyObject, response: &NSURLResponse) {
    let (id, main) = load_of(info);
    let url = response.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default();
    let (status, headers) = response_json(response);
    // A response without HTTP (a data: or file: load) succeeded.
    logs.push(block, "response", json!({ "id": id, "main": main, "url": url, "status": status.unwrap_or(200), "mime": response.MIMEType().map(|m| m.to_string()), "headers": headers }));
}

pub(super) fn completed(block: u64, logs: &Logs, info: &AnyObject, error: Option<&NSError>, response: Option<&NSURLResponse>) {
    let (id, _) = load_of(info);
    match error {
        Some(e) => logs.push(block, "requestFailed", json!({ "id": id, "error": e.localizedDescription().to_string() })),
        None => {
            let length = response.map(|r| r.expectedContentLength()).filter(|n| *n >= 0);
            logs.push(block, "requestFinished", json!({ "id": id, "length": length, "ts": now_ms() }));
        }
    }
}

/// Whether the native network log runs: then the navigation's own `response` would count twice.
pub(super) fn network_on() -> bool {
    has(SET_RESOURCE_DELEGATE)
}

/// The page's web process ended: loaded again once, left blank the second time within a minute.
pub(super) fn terminated(block: u64, logs: &Logs, web: &WKWebView) {
    let Ok((killed, again, url)) = with_slot(block, |s| {
        let e = &mut s.engine;
        e.unresponsive = false;
        if std::mem::take(&mut e.killing) {
            return Ok((true, false, s.url.clone()));
        }
        let again = e.crashed_at.is_some_and(|t| t.elapsed() < CRASH_AGAIN);
        e.crashed_at = Some(Instant::now());
        if again {
            e.dead = Some("The page's web process crashed twice within a minute, so ompi left it blank. tab.reload() or tab.goto() loads it in a new one.".into());
        }
        Ok((false, again, s.url.clone()))
    }) else {
        return;
    };
    if killed {
        return;
    }
    if again {
        logs.push(block, "failed", json!({ "url": url, "message": "The page's web process ended again within a minute; ompi left it blank. tab.reload() or tab.goto() loads it in a new one." }));
        return;
    }
    logs.push(block, "failed", json!({ "url": url, "message": "The page's web process ended (it crashed or was ended); ompi loaded the page again." }));
    if unsafe { web.URL() }.is_some() {
        unsafe { web.reload() };
    } else {
        let _ = load(web, &url);
    }
}

pub(super) fn set_responsive(block: u64, responsive: bool) {
    let _ = with_slot(block, |s| {
        s.engine.unresponsive = !responsive;
        Ok(())
    });
}

impl Engine {
    /// For `state`'s `responsive`.
    pub(super) fn unresponsive_now(&self) -> bool {
        self.unresponsive
    }
}

/// Why `op` can't run on the page now: it crashed twice, or omp asked to fail fast and the page
/// doesn't answer. Loading, closing and reading the page's state always run.
pub(super) fn refusal(block: u64, op: &str, fail_unresponsive: bool) -> Option<Fail> {
    if matches!(op, "goto" | "nav" | "close" | "release" | "state" | "events" | "viewport" | "allow" | "agent" | "appearance" | "dialogs" | "dialog" | "scripts" | "downloads" | "files" | "credentials" | "insecure") {
        return None;
    }
    with_slot(block, |s| {
        Ok(match &s.engine.dead {
            Some(why) => Some(Fail::new("failed", why.clone())),
            None if fail_unresponsive && s.engine.unresponsive => Some(Fail::new("unresponsive", "the page's web process isn't answering: a script keeps it busy")),
            None => None,
        })
    })
    .ok()
    .flatten()
}

/// Before a load: a stuck process is ended so the page loads in a new one (omp's message says
/// `tab.reload()` or `tab.goto()` does that); a crashed-twice page gets its chance again.
pub(super) fn before_load(block: u64, web: &WKWebView) {
    let stuck = with_slot(block, |s| {
        s.engine.dead = None;
        s.engine.crashed_at = None;
        let stuck = s.engine.unresponsive && has(KILL);
        s.engine.killing = stuck;
        Ok(stuck)
    })
    .unwrap_or(false);
    if stuck {
        let _: () = unsafe { msg_send![web, _killWebContentProcessAndResetState] };
    }
}

/// An op on the page has waited `CHECK_AFTER` (and `done` isn't set): a trivial script in omp's
/// isolated world shows whether the page's process answers. Unanswered after `STUCK_AFTER`, the
/// page is unresponsive until it does answer. WebKit's own check runs only when input waits on
/// the page (W55.0), and a key sent to start it reaches the page, so ompi checks by itself.
pub(super) async fn watch(app: AppHandle, block: u64, done: Arc<std::sync::atomic::AtomicBool>) {
    tokio::time::sleep(CHECK_AFTER).await;
    if done.load(Ordering::Relaxed) {
        return;
    }
    let probe = json!({ "function": "function () { return true; }", "args": [], "world": "isolated" });
    let Ok(Ok(mut rx)) = on_main(&app, move |mtm| eval(mtm, block, &probe)).await else { return };
    tokio::select! {
        _ = &mut rx => return,
        () = tokio::time::sleep(STUCK_AFTER) => {}
    }
    let _ = on_main(&app, move |_| set_responsive(block, false)).await;
    let _ = rx.await;
    let _ = on_main(&app, move |_| set_responsive(block, true)).await;
}
