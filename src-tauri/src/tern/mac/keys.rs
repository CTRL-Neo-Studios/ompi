//! omp's keys (plans/W82-keys-and-context.md): what each is to macOS, which macOS keeps for itself,
//! and that none leaves the page. A key a page doesn't take goes back to the app, whose menu holds
//! Quit and Log Out: one of omp's asked to log the user out.

use super::pointer::wrap;
use super::*;
use objc2::runtime::{Imp, Sel};
use std::sync::OnceLock;

/// The frame that got the last key, among `Slot::frames`: omp's own are index paths.
const KEYED: &str = "ompi:key";

type SendEvent = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut NSEvent);
static SEND_EVENT: OnceLock<Imp> = OnceLock::new();

/// The app's entrance, before any window or menu: a key of omp's that WebKit hands back stops here.
unsafe extern "C-unwind" fn send_event(this: *mut AnyObject, cmd: Sel, event: *mut NSEvent) {
    let returned = unsafe { event.as_ref() }.is_some_and(|e| matches!(e.r#type(), NSEventType::KeyDown | NSEventType::KeyUp | NSEventType::FlagsChanged) && driven(e));
    if returned {
        return;
    }
    let original: SendEvent = unsafe { std::mem::transmute(*SEND_EVENT.get().expect("set before this is")) };
    unsafe { original(this, cmd, event) }
}

/// Close the app's entrance to omp's keys. Without it none is sent.
pub(super) fn guard(mtm: MainThreadMarker) -> Result<(), Fail> {
    wrap(&NSApplication::sharedApplication(mtm), objc2::sel!(sendEvent:), unsafe { std::mem::transmute::<SendEvent, Imp>(send_event) }, &SEND_EVENT)
}

/// Why `events` can't be sent: a shortcut macOS keeps for itself, or a key there is no event for.
/// Asked before any event exists.
pub(super) fn refusal(events: &Value) -> Option<Fail> {
    events.as_array()?.iter().filter(|e| e["type"] == "key").find_map(|step| {
        let key = step["key"].as_str().unwrap_or_default();
        if modifier(key).is_some() {
            return None;
        }
        if let Some(chord) = kept_by_macos(step) {
            return Some(Fail::new("invalid", format!("macOS keeps {chord} for itself, so ompi doesn't press it: no page gets it in another browser either")));
        }
        key_of(key, step["code"].as_str()).is_none().then(|| Fail::new("invalid", format!("ompi can't press {key:?}: macOS has no such key")))
    })
}

/// `step` as a shortcut that macOS or every app answers: quitting, logging out, locking, hiding,
/// switching, full screen, Spotlight, screenshots, Mission Control.
fn kept_by_macos(step: &Value) -> Option<String> {
    let mods = flags(&step["mods"]);
    let has = |m| mods.contains(m);
    let (cmd, shift, ctrl, alt) = (has(NSEventModifierFlags::Command), has(NSEventModifierFlags::Shift), has(NSEventModifierFlags::Control), has(NSEventModifierFlags::Option));
    // By its name, its text and its place: a menu goes by the place on a layout without the letter.
    let key = step["key"].as_str().unwrap_or_default();
    let code = step["code"].as_str().unwrap_or_default();
    let place = code.strip_prefix("Key").or(code.strip_prefix("Digit")).unwrap_or(code);
    let names = [key, step["text"].as_str().unwrap_or_default(), place].map(str::to_lowercase);
    let is = |k: &[&str]| names.iter().any(|n| k.contains(&n.as_str()));
    let kept = cmd && is(&["q", "tab", "\t", " ", "space", "escape", "\u{1b}"])
        || cmd && !shift && is(&["h", "m"])
        || cmd && ctrl && is(&["f"])
        || cmd && shift && is(&["3", "4", "5", "6", "#", "$", "%", "^"])
        || ctrl && !cmd && !alt && !shift && is(&["arrowleft", "arrowright", "arrowup", "arrowdown"]);
    let signs = [(ctrl, "⌃"), (alt, "⌥"), (shift, "⇧"), (cmd, "⌘")];
    kept.then(|| signs.iter().filter(|(on, _)| *on).map(|(_, s)| *s).collect::<String>() + &key.to_uppercase())
}

/// The key presses among `events` that the page counts: modifiers aren't.
pub(super) fn presses(events: &[Value]) -> u64 {
    events.iter().filter(|e| e["type"] == "key" && e["action"] != "up" && modifier(e["key"].as_str().unwrap_or_default()).is_none()).count() as u64
}

/// What a shortcut omp pressed means when the page doesn't take it: the edit the Edit menu would do
/// for the user, or what a browser does. With whether it loads a page.
pub(super) fn meaning(step: &Value) -> Option<(Sel, bool)> {
    if step["type"] != "key" || step["action"] == "up" {
        return None;
    }
    let mods = flags(&step["mods"]);
    let shift = mods == NSEventModifierFlags::Command | NSEventModifierFlags::Shift;
    if mods != NSEventModifierFlags::Command && !shift {
        return None;
    }
    Some(match (step["key"].as_str()?.to_lowercase().as_str(), shift) {
        ("a", false) => (objc2::sel!(selectAll:), false),
        ("c", false) => (objc2::sel!(copy:), false),
        ("x", false) => (objc2::sel!(cut:), false),
        ("v", false) => (objc2::sel!(paste:), false),
        ("z", false) => (objc2::sel!(undo:), false),
        ("z", true) => (objc2::sel!(redo:), false),
        ("r", false) => (objc2::sel!(reload:), true),
        ("r", true) => (objc2::sel!(reloadFromOrigin:), true),
        ("[", false) => (objc2::sel!(goBack:), true),
        ("]", false) => (objc2::sel!(goForward:), true),
        _ => return None,
    })
}

/// A modifier key's macOS key code and flag.
pub(super) fn modifier(key: &str) -> Option<(u16, NSEventModifierFlags)> {
    Some(match key {
        "Meta" => (55, NSEventModifierFlags::Command),
        "Shift" => (56, NSEventModifierFlags::Shift),
        "CapsLock" => (57, NSEventModifierFlags::CapsLock),
        "Alt" => (58, NSEventModifierFlags::Option),
        "Control" => (59, NSEventModifierFlags::Control),
        _ => return None,
    })
}

/// A key's macOS key code (from its DOM `code`, or its place on a US keyboard) and the characters
/// AppKit gives it; `None` for a key with no characters.
pub(super) fn key_of(key: &str, code: Option<&str>) -> Option<(u16, String)> {
    const F: fn(u32) -> String = |c| char::from_u32(c).map(String::from).unwrap_or_default();
    const FN: [u16; 20] = [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 105, 107, 113, 106, 64, 79, 80, 90];
    const LETTERS: [u16; 26] = [0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6];
    const DIGITS: [u16; 10] = [29, 18, 19, 20, 21, 23, 22, 26, 28, 25];
    const PAD: [u16; 10] = [82, 83, 84, 85, 86, 87, 88, 89, 91, 92];
    /// A key's two signs, as typed without and with Shift.
    const SIGNS: [(u16, &str); 21] = [
        (50, "`~"), (27, "-_"), (24, "=+"), (33, "[{"), (30, "]}"), (42, "\\|"), (41, ";:"), (39, "'\""), (43, ",<"), (47, ".>"), (44, "/?"),
        (29, "0)"), (18, "1!"), (19, "2@"), (20, "3#"), (21, "4$"), (23, "5%"), (22, "6^"), (26, "7&"), (28, "8*"), (25, "9("),
    ];
    if let Some(n) = key.strip_prefix('F').and_then(|n| n.parse::<usize>().ok()).filter(|n| (1..=20).contains(n)) {
        return Some((FN[n - 1], F(0xF703 + n as u32)));
    }
    let special = match key {
        "Enter" if code == Some("NumpadEnter") => Some((76, "\u{3}".to_owned())),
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
        "Insert" => Some((114, F(0xF727))),
        "ContextMenu" => Some((110, F(0xF735))),
        _ => None,
    };
    if special.is_some() {
        return special;
    }
    let mut chars = key.chars();
    let (c, None) = (chars.next()?, chars.next()) else { return None };
    let nth = |table: &[u16], prefix: &str, from: u8| code.and_then(|c| c.strip_prefix(prefix)).filter(|r| r.len() == 1).and_then(|r| table.get(r.as_bytes()[0].wrapping_sub(from) as usize).copied());
    let kc = nth(&LETTERS, "Key", b'A').or_else(|| nth(&DIGITS, "Digit", b'0')).or_else(|| nth(&PAD, "Numpad", b'0')).or(match code {
        Some("NumpadDecimal") => Some(65),
        Some("NumpadMultiply") => Some(67),
        Some("NumpadAdd") => Some(69),
        Some("NumpadDivide") => Some(75),
        Some("NumpadSubtract") => Some(78),
        _ => SIGNS.iter().find(|(_, signs)| signs.contains(c)).map(|(kc, _)| *kc),
    });
    Some((kc.unwrap_or(0), key.to_owned()))
}

pub(super) fn flags(mods: &Value) -> NSEventModifierFlags {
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

/// Whether macOS keeps the keyboard from other apps, as WebKit asks it to in a password field.
pub(super) fn secret() -> bool {
    #[link(name = "Carbon", kind = "framework")]
    unsafe extern "C" {
        fn IsSecureEventInputEnabled() -> u8;
    }
    unsafe { IsSecureEventInputEnabled() != 0 }
}

/// The page, or a frame in it, got a key.
pub(super) fn heard(block: u64, frame: Retained<WKFrameInfo>) {
    let _ = with_slot(block, |s| {
        s.keys += 1;
        s.frames.insert(KEYED.into(), frame);
        Ok(())
    });
}

impl MacHost {
    /// How many keys the page and its frames have had.
    pub(super) async fn keys(&self, block: u64) -> Result<u64, Fail> {
        on_main(&self.app, move |_| with_slot(block, |s| Ok(s.keys))).await?
    }

    /// Wait until the page has had `until` keys, for `within` at most, and is done with the last:
    /// whether it took that one itself.
    pub(super) async fn answered(&self, block: u64, until: u64, within: Duration) -> Result<bool, Fail> {
        let start = Instant::now();
        while self.keys(block).await? < until && start.elapsed() < within {
            tokio::time::sleep(Duration::from_millis(3)).await;
        }
        if self.keys(block).await? < until {
            // Slower than that, or a page no script runs in (a PDF), which takes no key.
            self.ask(block, "function () { return true; }".into()).await?;
            if self.keys(block).await? < until {
                return Ok(false);
            }
        }
        let took = json!({ "function": "function () { return !!globalThis.ompiKey?.defaultPrevented; }", "args": [], "world": "isolated", "frame": KEYED });
        let rx = match on_main(&self.app, move |mtm| eval(mtm, block, &took)).await? {
            Ok(rx) => rx,
            // The key took the page elsewhere.
            Err(_) => return Ok(true),
        };
        Ok(!matches!(rx.await, Ok(Ok(v)) if v["value"] == json!(false)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn step(key: &str, code: &str, mods: &[&str]) -> Value {
        json!({ "type": "key", "action": "down", "key": key, "code": code, "mods": mods })
    }

    #[test]
    fn macos_keeps_its_shortcuts() {
        let kept = [
            step("q", "KeyQ", &["meta"]),
            step("Q", "KeyQ", &["meta", "shift"]),
            step("Q", "KeyQ", &["shift", "meta"]),
            step("Q", "KeyQ", &["meta", "alt", "shift"]),
            step("q", "KeyQ", &["ctrl", "meta"]),
            // On another layout, by its place; and with no place, by its name or text.
            step("й", "KeyQ", &["meta"]),
            step("Q", "", &["meta"]),
            json!({ "type": "key", "key": "x", "text": "q", "mods": ["meta"] }),
            step("Escape", "Escape", &["meta", "alt"]),
            step("\u{1b}", "", &["meta", "alt"]),
            step("h", "KeyH", &["meta"]),
            step("h", "KeyH", &["meta", "alt"]),
            step("m", "KeyM", &["meta"]),
            step("f", "KeyF", &["ctrl", "meta"]),
            step("Tab", "Tab", &["meta"]),
            step(" ", "Space", &["meta"]),
            step(" ", "Space", &["meta", "alt"]),
            step("ArrowUp", "ArrowUp", &["ctrl"]),
            step("ArrowLeft", "ArrowLeft", &["ctrl"]),
            step("3", "Digit3", &["meta", "shift"]),
            step("$", "", &["meta", "shift"]),
            step("5", "Digit5", &["ctrl", "meta", "shift"]),
        ];
        for s in kept {
            assert!(refusal(&json!([s])).is_some(), "{s}");
            let mut up = s.clone();
            up["action"] = json!("up");
            assert!(refusal(&json!([up])).is_some(), "{s} going up");
        }
        // Whatever comes with it, nothing of the batch is sent.
        let batch = json!([{ "type": "mouse", "action": "move" }, step("Meta", "MetaLeft", &[]), step("k", "KeyK", &["meta"]), step("Q", "KeyQ", &["meta", "shift"])]);
        assert_eq!(refusal(&batch).unwrap().message.split(',').next(), Some("macOS keeps ⇧⌘Q for itself"));
    }

    #[test]
    fn a_page_gets_every_other_shortcut() {
        let mods = [vec![], vec!["shift"], vec!["ctrl"], vec!["alt"], vec!["meta"], vec!["meta", "shift"], vec!["meta", "alt"], vec!["ctrl", "shift"]];
        for m in &mods {
            for k in ["k", "p", "r", "w", "t", "n", "s", "f", "b", "/", ",", ".", "[", "Enter", "Backspace", "1", "9", "F5"] {
                let code = if k.len() == 1 && k.as_bytes()[0].is_ascii_lowercase() { format!("Key{}", k.to_uppercase()) } else { String::new() };
                assert!(refusal(&json!([step(k, &code, m)])).is_none(), "{m:?} {k}");
            }
        }
        for s in [step("q", "KeyQ", &[]), step("Q", "KeyQ", &["shift"]), step("H", "KeyH", &["meta", "shift"]), step("Escape", "Escape", &[]), step("Tab", "Tab", &["shift"]), step(" ", "Space", &["ctrl"]), step("ArrowLeft", "ArrowLeft", &["alt"]), step("ArrowRight", "ArrowRight", &["ctrl", "shift"]), step("Meta", "MetaLeft", &["meta"])] {
            assert!(refusal(&json!([s])).is_none(), "{s}");
        }
        assert!(refusal(&json!([{ "type": "text", "text": "q" }])).is_none());
    }

    #[test]
    fn a_key_that_cannot_be_pressed_is_said() {
        assert!(refusal(&json!([step("F24", "F24", &[])])).unwrap().message.contains("F24"));
        assert!(refusal(&json!([step("MediaPlayPause", "MediaPlayPause", &[])])).is_some());
        assert!(refusal(&json!([step("F13", "F13", &[]), step("Insert", "Insert", &[]), step("ContextMenu", "ContextMenu", &[])])).is_none());
    }

    #[test]
    fn keys_have_their_macos_codes() {
        assert_eq!(key_of("Enter", Some("Enter")), Some((36, "\r".to_owned())));
        assert_eq!(key_of("a", Some("KeyA")), Some((0, "a".to_owned())));
        assert_eq!(key_of("Z", Some("KeyZ")), Some((6, "Z".to_owned())));
        assert_eq!(key_of("7", Some("Digit7")), Some((26, "7".to_owned())));
        assert_eq!(key_of("ArrowUp", None).map(|k| k.0), Some(126));
        assert_eq!(key_of("F1", Some("F1")), Some((122, "\u{F704}".to_owned())));
        assert_eq!(key_of("F13", None), Some((105, "\u{F710}".to_owned())));
        for (sign, place) in [("/", 44), ("?", 44), (",", 43), ("[", 33), ("!", 18), ("@", 19), (")", 29), ("\"", 39), ("+", 24)] {
            assert_eq!(key_of(sign, None), Some((place, sign.to_owned())));
        }
        assert_eq!(key_of("+", Some("NumpadAdd")).map(|k| k.0), Some(69));
        assert_eq!(key_of("4", Some("Numpad4")).map(|k| k.0), Some(86));
        assert_eq!(key_of("Enter", Some("NumpadEnter")).map(|k| k.0), Some(76));
        // A modifier goes in as a flag change: as a press it has no characters.
        for k in ["Meta", "Shift", "Alt", "Control", "CapsLock"] {
            assert!(modifier(k).is_some(), "{k}");
            assert_eq!(key_of(k, None), None, "{k}");
        }
    }

    #[test]
    fn a_shortcut_is_counted_as_one_key() {
        let chord = [step("Meta", "MetaLeft", &[]), step("Shift", "ShiftLeft", &["meta"]), step("P", "KeyP", &["meta", "shift"]), json!({ "type": "key", "action": "up", "key": "P", "mods": ["meta", "shift"] })];
        assert_eq!(presses(&chord), 1);
    }
}
