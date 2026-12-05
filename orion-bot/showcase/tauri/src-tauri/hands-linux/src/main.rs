// Hands helper for ORION on Linux (Zorin OS, X11 & Wayland).
// Implements the same JSON CLI contract as hands-win and hands/main.swift:
//   orion-hands windows
//   orion-hands front
//   orion-hands capture <out.jpg> front|app:<name>|window:<id>|screen [max]
//   orion-hands locate front|app:<name>|window:<id>|screen
//   orion-hands ui front|app:<name>|window:<id> [controls]
//   orion-hands ocr-find <target> <text> [all]
//   orion-hands act <json>
//   orion-hands --self-test

use serde_json::{json, Value};
use std::env;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn out(v: Value) -> ! {
    let mut o = std::io::stdout().lock();
    let _ = writeln!(o, "{v}");
    let _ = o.flush();
    std::process::exit(0);
}

fn fail(msg: &str) -> ! {
    out(json!({ "ok": false, "error": msg }));
}

fn progress(v: Value) {
    let mut e = std::io::stderr().lock();
    let _ = writeln!(e, "@{v}");
    let _ = e.flush();
}

fn is_wayland() -> bool {
    env::var("XDG_SESSION_TYPE").is_ok_and(|s| s.eq_ignore_ascii_case("wayland"))
        || env::var("WAYLAND_DISPLAY").is_ok_and(|s| !s.is_empty())
}

fn has_cmd(name: &str) -> bool {
    Command::new("which")
        .arg(name)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

fn run_cmd(prog: &str, args: &[&str]) -> Result<String, String> {
    let output = Command::new(prog)
        .args(args)
        .output()
        .map_err(|e| format!("{prog} failed: {e}"))?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    } else {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(if err.is_empty() {
            format!("{prog} exited with {}", output.status)
        } else {
            err
        })
    }
}

fn tmp_shot_path(ext: &str) -> PathBuf {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    env::temp_dir().join(format!("orion-hands-{}-{ts}.{ext}", std::process::id()))
}

fn capture_screen(out_path: &str) -> Result<(), String> {
    if is_wayland() {
        if has_cmd("grim") {
            return run_cmd("grim", &[out_path]).map(|_| ());
        }
        if has_cmd("gnome-screenshot") {
            return run_cmd("gnome-screenshot", &["-f", out_path]).map(|_| ());
        }
    }
    if has_cmd("scrot") {
        return run_cmd("scrot", &["-o", out_path]).map(|_| ());
    }
    if has_cmd("gnome-screenshot") {
        return run_cmd("gnome-screenshot", &["-f", out_path]).map(|_| ());
    }
    if has_cmd("import") {
        return run_cmd("import", &["-window", "root", out_path]).map(|_| ());
    }
    Err("No Linux screenshot tool found (install scrot or gnome-screenshot on Zorin OS).".into())
}

#[derive(Clone, Debug)]
struct OcrBox {
    text: String,
    bounds: [f64; 4],
}

fn ocr_tsv_boxes(img_path: &str) -> Result<Vec<OcrBox>, String> {
    if !has_cmd("tesseract") {
        return Err("tesseract is not installed (run: sudo apt install tesseract-ocr).".into());
    }
    let tsv = run_cmd("tesseract", &[img_path, "stdout", "--psm", "11", "tsv"])?;
    let mut boxes = Vec::new();
    for (idx, line) in tsv.lines().enumerate() {
        if idx == 0 {
            continue;
        }
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() < 12 {
            continue;
        }
        let text = cols[11].trim();
        if text.is_empty() {
            continue;
        }
        let conf: f64 = cols[10].parse().unwrap_or(-1.0);
        if conf < 20.0 {
            continue;
        }
        let left: f64 = cols[6].parse().unwrap_or(0.0);
        let top: f64 = cols[7].parse().unwrap_or(0.0);
        let width: f64 = cols[8].parse().unwrap_or(0.0);
        let height: f64 = cols[9].parse().unwrap_or(0.0);
        if width >= 2.0 && height >= 2.0 {
            boxes.push(OcrBox {
                text: text.to_string(),
                bounds: [left, top, width, height],
            });
        }
    }
    Ok(boxes)
}

fn list_windows() -> Vec<Value> {
    if let Ok(raw) = run_cmd("wmctrl", &["-lpG"]) {
        let active_id = run_cmd("xdotool", &["getactivewindow"]).ok();
        let active_hex = active_id
            .as_deref()
            .and_then(|s| s.parse::<u64>().ok())
            .map(|n| format!("0x{:08x}", n));
        return raw
            .lines()
            .filter_map(|line| {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() < 8 {
                    return None;
                }
                let wid = parts[0];
                let pid: u64 = parts[2].parse().unwrap_or(0);
                let x: f64 = parts[3].parse().unwrap_or(0.0);
                let y: f64 = parts[4].parse().unwrap_or(0.0);
                let w: f64 = parts[5].parse().unwrap_or(0.0);
                let h: f64 = parts[6].parse().unwrap_or(0.0);
                let title = parts[8..].join(" ");
                if title.contains("ORION on the desktop") {
                    return None;
                }
                let is_front = active_hex.as_deref() == Some(wid);
                Some(json!({
                    "id": wid,
                    "pid": pid,
                    "app": title.split(" - ").last().unwrap_or(&title),
                    "title": title,
                    "bounds": [x, y, w, h],
                    "frontApp": is_front
                }))
            })
            .take(30)
            .collect();
    }
    vec![]
}

fn front_window() -> Value {
    let title = run_cmd("xdotool", &["getactivewindow", "getwindowname"]).unwrap_or_default();
    let app = title.split(" - ").last().unwrap_or(&title).trim().to_string();
    json!({
        "ok": true,
        "app": if app.is_empty() { "Desktop" } else { &app },
        "title": title
    })
}

fn move_and_click(x: f64, y: f64) -> Result<(), String> {
    let xi = x.round() as i64;
    let yi = y.round() as i64;
    if is_wayland() && has_cmd("ydotool") {
        let xs = xi.to_string();
        let ys = yi.to_string();
        run_cmd("ydotool", &["mousemove", "--absolute", "-x", &xs, "-y", &ys])?;
        run_cmd("ydotool", &["click", "0xC0"])?;
        return Ok(());
    }
    if has_cmd("xdotool") {
        let xs = xi.to_string();
        let ys = yi.to_string();
        run_cmd("xdotool", &["mousemove", "--sync", &xs, &ys, "click", "1"])?;
        return Ok(());
    }
    Err("No input automation tool found (install xdotool for X11 or ydotool for Wayland).".into())
}

fn type_text(text: &str) -> Result<(), String> {
    if is_wayland() {
        if has_cmd("wtype") {
            return run_cmd("wtype", &[text]).map(|_| ());
        }
        if has_cmd("ydotool") {
            return run_cmd("ydotool", &["type", "--", text]).map(|_| ());
        }
    }
    if has_cmd("xdotool") {
        return run_cmd("xdotool", &["type", "--clearmodifiers", "--delay", "12", "--", text]).map(|_| ());
    }
    Err("No typing automation tool found (install xdotool or wtype/ydotool).".into())
}

fn map_x11_key(key: &str) -> &str {
    match key.to_lowercase().as_str() {
        "return" | "enter" => "Return",
        "tab" => "Tab",
        "escape" | "esc" => "Escape",
        "backspace" => "BackSpace",
        "space" => "space",
        "up" => "Up",
        "down" => "Down",
        "left" => "Left",
        "right" => "Right",
        "home" => "Home",
        "end" => "End",
        "pageup" => "Prior",
        "pagedown" => "Next",
        _ => key,
    }
}

fn press_key(key: &str) -> Result<(), String> {
    let mapped = map_x11_key(key);
    if has_cmd("xdotool") && !is_wayland() {
        return run_cmd("xdotool", &["key", "--clearmodifiers", mapped]).map(|_| ());
    }
    if is_wayland() && has_cmd("wtype") {
        return run_cmd("wtype", &["-k", mapped]).map(|_| ());
    }
    Err("Unable to send key event (install xdotool on X11 or wtype on Wayland).".into())
}

fn scroll_dir(direction: &str, amount: i64) -> Result<(), String> {
    let clicks = amount.clamp(1, 25);
    let btn = match direction {
        "up" => "4",
        "down" => "5",
        "left" => "6",
        "right" => "7",
        _ => "5",
    };
    if has_cmd("xdotool") && !is_wayland() {
        let rep = clicks.to_string();
        return run_cmd("xdotool", &["click", "--repeat", &rep, btn]).map(|_| ());
    }
    if is_wayland() && has_cmd("ydotool") {
        let delta = if direction == "up" { clicks } else { -clicks };
        let ds = delta.to_string();
        return run_cmd("ydotool", &["mousemove", "--wheel", "-y", &ds]).map(|_| ());
    }
    Err("Unable to scroll (install xdotool on X11 or ydotool on Wayland).".into())
}

fn find_text_center(needle: &str, boxes: &[OcrBox]) -> Option<[f64; 4]> {
    let q = needle.to_lowercase();
    let q_words: Vec<&str> = q.split_whitespace().collect();
    if q_words.is_empty() {
        return None;
    }
    // Exact or substring single-token match first
    for b in boxes {
        if b.text.to_lowercase() == q || b.text.to_lowercase().contains(&q) {
            return Some(b.bounds);
        }
    }
    // Multi-word sequence match
    if q_words.len() > 1 && boxes.len() >= q_words.len() {
        for i in 0..=boxes.len() - q_words.len() {
            let slice = &boxes[i..i + q_words.len()];
            let matched = slice
                .iter()
                .zip(q_words.iter())
                .all(|(b, w)| b.text.to_lowercase().contains(w));
            if matched {
                let x0 = slice.iter().map(|b| b.bounds[0]).fold(f64::INFINITY, f64::min);
                let y0 = slice.iter().map(|b| b.bounds[1]).fold(f64::INFINITY, f64::min);
                let x1 = slice.iter().map(|b| b.bounds[0] + b.bounds[2]).fold(f64::NEG_INFINITY, f64::max);
                let y1 = slice.iter().map(|b| b.bounds[1] + b.bounds[3]).fold(f64::NEG_INFINITY, f64::max);
                return Some([x0, y0, (x1 - x0).max(1.0), (y1 - y0).max(1.0)]);
            }
        }
    }
    None
}

fn perform_act(plan_raw: &str) -> Value {
    let plan: Value = match serde_json::from_str(plan_raw) {
        Ok(v) => v,
        Err(e) => return json!({ "ok": false, "error": format!("Invalid act JSON: {e}") }),
    };
    let steps = plan
        .get("steps")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if steps.is_empty() {
        return json!({ "ok": false, "error": "No steps provided." });
    }

    let mut cached_boxes: Option<Vec<OcrBox>> = None;
    let mut completed = 0usize;

    for step in steps.iter().take(40) {
        let action = step.get("do").and_then(Value::as_str).unwrap_or("");
        match action {
            "click_at" => {
                let x = step.get("x").and_then(Value::as_f64).unwrap_or(0.0);
                let y = step.get("y").and_then(Value::as_f64).unwrap_or(0.0);
                progress(json!({ "ev": "step", "bounds": [x - 16.0, y - 16.0, 32.0, 32.0] }));
                if let Err(e) = move_and_click(x, y) {
                    return json!({ "ok": false, "error": e, "completed": completed });
                }
                cached_boxes = None;
            }
            "click_text" | "click" | "focus" => {
                let text = step.get("text").and_then(Value::as_str).unwrap_or("");
                if text.is_empty() && action == "click" {
                    let x = step.get("x").and_then(Value::as_f64).unwrap_or(0.0);
                    let y = step.get("y").and_then(Value::as_f64).unwrap_or(0.0);
                    if x > 0.0 || y > 0.0 {
                        if let Err(e) = move_and_click(x, y) {
                            return json!({ "ok": false, "error": e, "completed": completed });
                        }
                        completed += 1;
                        continue;
                    }
                }
                if cached_boxes.is_none() {
                    let shot = tmp_shot_path("png");
                    let shot_str = shot.to_string_lossy().to_string();
                    if let Err(e) = capture_screen(&shot_str) {
                        return json!({ "ok": false, "error": e, "completed": completed });
                    }
                    let boxes = ocr_tsv_boxes(&shot_str);
                    let _ = fs::remove_file(&shot);
                    match boxes {
                        Ok(b) => cached_boxes = Some(b),
                        Err(e) => return json!({ "ok": false, "error": e, "completed": completed }),
                    }
                }
                if let Some(b) = find_text_center(text, cached_boxes.as_deref().unwrap_or(&[])) {
                    progress(json!({ "ev": "step", "bounds": b }));
                    if let Err(e) = move_and_click(b[0] + b[2] / 2.0, b[1] + b[3] / 2.0) {
                        return json!({ "ok": false, "error": e, "completed": completed });
                    }
                    cached_boxes = None;
                } else {
                    return json!({ "ok": false, "error": format!("Could not find \"{text}\" on screen."), "completed": completed });
                }
            }
            "fill" | "set" => {
                let field = step.get("field").and_then(Value::as_str).unwrap_or("");
                let text = step.get("text").and_then(Value::as_str).unwrap_or("");
                if !field.is_empty() {
                    let shot = tmp_shot_path("png");
                    let shot_str = shot.to_string_lossy().to_string();
                    if let Ok(()) = capture_screen(&shot_str) {
                        if let Ok(boxes) = ocr_tsv_boxes(&shot_str) {
                            if let Some(b) = find_text_center(field, &boxes) {
                                progress(json!({ "ev": "step", "bounds": b }));
                                let _ = move_and_click(b[0] + b[2] / 2.0, b[1] + b[3] / 2.0);
                            }
                        }
                        let _ = fs::remove_file(&shot);
                    }
                }
                if has_cmd("xdotool") && !is_wayland() {
                    let _ = run_cmd("xdotool", &["key", "--clearmodifiers", "ctrl+a"]);
                }
                if let Err(e) = type_text(text) {
                    return json!({ "ok": false, "error": e, "completed": completed });
                }
                cached_boxes = None;
            }
            "type" => {
                let text = step.get("text").and_then(Value::as_str).unwrap_or("");
                if let Err(e) = type_text(text) {
                    return json!({ "ok": false, "error": e, "completed": completed });
                }
                cached_boxes = None;
            }
            "key" => {
                let key = step.get("key").and_then(Value::as_str).unwrap_or("Return");
                if let Err(e) = press_key(key) {
                    return json!({ "ok": false, "error": e, "completed": completed });
                }
                cached_boxes = None;
            }
            "scroll" => {
                let dir = step.get("direction").and_then(Value::as_str).unwrap_or("down");
                let amount = step.get("amount").and_then(Value::as_i64).unwrap_or(5);
                if let Err(e) = scroll_dir(dir, amount) {
                    return json!({ "ok": false, "error": e, "completed": completed });
                }
                cached_boxes = None;
            }
            "wait" => {
                let secs = step.get("seconds").and_then(Value::as_f64).unwrap_or(0.5).clamp(0.05, 15.0);
                thread::sleep(Duration::from_secs_f64(secs));
                cached_boxes = None;
            }
            _ => {}
        }
        completed += 1;
        thread::sleep(Duration::from_millis(80));
    }

    json!({
        "ok": true,
        "completed": completed,
        "window": front_window()
    })
}

fn self_test() -> ! {
    let boxes = vec![
        OcrBox { text: "Search".into(), bounds: [100.0, 200.0, 60.0, 20.0] },
        OcrBox { text: "Zorin".into(), bounds: [170.0, 200.0, 40.0, 20.0] },
        OcrBox { text: "Settings".into(), bounds: [215.0, 200.0, 70.0, 20.0] },
    ];
    assert!(find_text_center("Zorin Settings", &boxes).is_some());
    assert!(find_text_center("Missing", &boxes).is_none());
    assert_eq!(map_x11_key("return"), "Return");
    println!("ok linux_ocr_and_step_logic");
    std::process::exit(0);
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let Some(cmd) = args.first().map(String::as_str) else {
        fail("no command");
    };
    let arg = |i: usize| args.get(i).map(String::as_str);

    match cmd {
        "--self-test" => self_test(),
        "trusted" | "guide" | "screencheck" => {
            out(json!({ "ok": true, "linux": true, "wayland": is_wayland(), "xdotool": has_cmd("xdotool"), "ydotool": has_cmd("ydotool"), "tesseract": has_cmd("tesseract") }))
        }
        "windows" => out(json!({ "ok": true, "windows": list_windows() })),
        "front" => out(front_window()),
        "locate" => out(json!({ "ok": true, "window": front_window() })),
        "capture" => {
            let Some(file) = arg(1) else { fail("capture needs output path"); };
            match capture_screen(file) {
                Ok(()) => out(json!({ "ok": true, "file": file })),
                Err(e) => fail(&e),
            }
        }
        "ui" => {
            let shot = tmp_shot_path("png");
            let shot_str = shot.to_string_lossy().to_string();
            if let Err(e) = capture_screen(&shot_str) {
                fail(&e);
            }
            let boxes = ocr_tsv_boxes(&shot_str);
            let _ = fs::remove_file(&shot);
            match boxes {
                Ok(list) => {
                    let controls: Vec<Value> = list
                        .iter()
                        .enumerate()
                        .take(150)
                        .map(|(i, b)| {
                            json!({
                                "id": i + 1,
                                "role": "ocr_text",
                                "label": b.text,
                                "bounds": b.bounds
                            })
                        })
                        .collect();
                    let text: Vec<String> = list.iter().map(|b| b.text.clone()).collect();
                    out(json!({ "ok": true, "window": front_window(), "controls": controls, "text": text.join(" ") }))
                }
                Err(e) => fail(&e),
            }
        }
        "ocr-find" => {
            let Some(needle) = arg(2) else { fail("ocr-find needs text"); };
            let shot = tmp_shot_path("png");
            let shot_str = shot.to_string_lossy().to_string();
            if let Err(e) = capture_screen(&shot_str) {
                fail(&e);
            }
            let boxes = ocr_tsv_boxes(&shot_str);
            let _ = fs::remove_file(&shot);
            match boxes {
                Ok(list) => {
                    let matches: Vec<Value> = find_text_center(needle, &list)
                        .into_iter()
                        .map(|b| json!({ "text": needle, "bounds": b }))
                        .collect();
                    out(json!({ "ok": true, "matches": matches }))
                }
                Err(e) => fail(&e),
            }
        }
        "act" => {
            let Some(plan) = arg(1) else { fail("act needs json"); };
            out(perform_act(plan))
        }
        _ => fail(&format!("unsupported linux hands command: {cmd}")),
    }
}
