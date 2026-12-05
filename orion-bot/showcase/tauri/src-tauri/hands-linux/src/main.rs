// Hands helper for ORION on Linux (Zorin OS, X11 & Wayland).
// Implements the same JSON CLI contract as hands-win and hands/main.swift:
//   orion-hands windows
//   orion-hands front
//   orion-hands locate front|app:<name>|window:<id>|screen
//   orion-hands capture <out.jpg> front|app:<name>|window:<id>|screen [max]
//   orion-hands ui front|app:<name>|window:<id> [controls]
//   orion-hands find-text <target> <text> [scroll]
//   orion-hands ocr-find <target> <text> [all]
//   orion-hands refine <rects-json> [target]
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

fn controls_cache_path() -> PathBuf {
    env::temp_dir().join("orion-hands-controls.json")
}

fn capture_screen(out_path: &str) -> Result<(), String> {
    let is_jpeg = out_path.to_ascii_lowercase().ends_with(".jpg")
        || out_path.to_ascii_lowercase().ends_with(".jpeg");
    if is_wayland() {
        if has_cmd("grim") {
            let args: Vec<&str> = if is_jpeg {
                vec!["-t", "jpeg", out_path]
            } else {
                vec![out_path]
            };
            return run_cmd("grim", &args).map(|_| ());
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

#[derive(Clone, Debug, PartialEq)]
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

fn parse_window_geometry(raw: &str) -> Option<[f64; 4]> {
    let mut x = None;
    let mut y = None;
    let mut w = None;
    let mut h = None;
    for line in raw.lines() {
        if let Some((k, v)) = line.trim().split_once('=') {
            match k {
                "X" => x = v.parse::<f64>().ok(),
                "Y" => y = v.parse::<f64>().ok(),
                "WIDTH" => w = v.parse::<f64>().ok(),
                "HEIGHT" => h = v.parse::<f64>().ok(),
                _ => {}
            }
        }
    }
    Some([x?, y?, w?, h?])
}

fn list_windows() -> Vec<Value> {
    if let Ok(raw) = run_cmd("wmctrl", &["-lpG"]) {
        let active_id = run_cmd("xdotool", &["getactivewindow"])
            .ok()
            .and_then(|s| s.parse::<u64>().ok());
        return raw
            .lines()
            .filter_map(|line| {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() < 8 {
                    return None;
                }
                let wid_num = u64::from_str_radix(parts[0].trim_start_matches("0x"), 16).unwrap_or(0);
                let pid: u64 = parts[2].parse().unwrap_or(0);
                let x: f64 = parts[3].parse().unwrap_or(0.0);
                let y: f64 = parts[4].parse().unwrap_or(0.0);
                let w: f64 = parts[5].parse().unwrap_or(0.0);
                let h: f64 = parts[6].parse().unwrap_or(0.0);
                let title = parts[8..].join(" ");
                if title.contains("ORION on the desktop") || title.contains("Jarvis on the desktop") {
                    return None;
                }
                let is_front = active_id.is_some_and(|id| id == wid_num);
                let app = title.split(" - ").last().unwrap_or(&title).trim();
                Some(json!({
                    "id": wid_num,
                    "pid": pid,
                    "app": if app.is_empty() { "Window" } else { app },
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
    let wid_str = run_cmd("xdotool", &["getactivewindow"]).unwrap_or_default();
    let wid: u64 = wid_str.parse().unwrap_or(0);
    let title = if wid > 0 {
        run_cmd("xdotool", &["getwindowname", &wid_str]).unwrap_or_default()
    } else {
        String::new()
    };
    let bounds = if wid > 0 {
        run_cmd("xdotool", &["getwindowgeometry", "--shell", &wid_str])
            .ok()
            .and_then(|raw| parse_window_geometry(&raw))
            .unwrap_or([0.0, 0.0, 1920.0, 1080.0])
    } else {
        [0.0, 0.0, 1920.0, 1080.0]
    };
    let app = title.split(" - ").last().unwrap_or(&title).trim().to_string();
    json!({
        "ok": true,
        "id": wid,
        "app": if app.is_empty() { "Desktop" } else { &app },
        "title": title,
        "bounds": bounds
    })
}

fn resolve_target_window(target: &str) -> Value {
    if target.is_empty() || target == "front" || target == "screen" {
        return front_window();
    }
    let windows = list_windows();
    if let Some(id_str) = target.strip_prefix("window:") {
        if let Ok(want_id) = id_str.trim().parse::<u64>() {
            if let Some(w) = windows.iter().find(|w| w.get("id").and_then(Value::as_u64) == Some(want_id)) {
                return w.clone();
            }
        }
    }
    if let Some(app_q) = target.strip_prefix("app:") {
        let q = app_q.trim().to_lowercase();
        if let Some(w) = windows.iter().find(|w| {
            let app = w.get("app").and_then(Value::as_str).unwrap_or("").to_lowercase();
            let title = w.get("title").and_then(Value::as_str).unwrap_or("").to_lowercase();
            app.contains(&q) || title.contains(&q)
        }) {
            return w.clone();
        }
    }
    front_window()
}

fn focus_target(target: Option<&str>) {
    let Some(t) = target else { return };
    if let Some(id_str) = t.strip_prefix("window:") {
        if let Ok(wid) = id_str.trim().parse::<u64>() {
            if wid > 0 && has_cmd("xdotool") && !is_wayland() {
                let ws = wid.to_string();
                let _ = run_cmd("xdotool", &["windowactivate", "--sync", &ws]);
                return;
            }
        }
    }
    if let Some(app_q) = t.strip_prefix("app:") {
        let q = app_q.trim().to_lowercase();
        for w in list_windows() {
            let app = w.get("app").and_then(Value::as_str).unwrap_or("").to_lowercase();
            let title = w.get("title").and_then(Value::as_str).unwrap_or("").to_lowercase();
            if app.contains(&q) || title.contains(&q) {
                if let Some(wid) = w.get("id").and_then(Value::as_u64) {
                    if wid > 0 && has_cmd("xdotool") && !is_wayland() {
                        let _ = run_cmd("xdotool", &["windowactivate", "--sync", &wid.to_string()]);
                        return;
                    }
                }
            }
        }
    }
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

fn map_x11_part(part: &str) -> String {
    match part.trim().to_lowercase().as_str() {
        "cmd" | "command" | "ctrl" | "control" => "ctrl".to_string(),
        "opt" | "option" | "alt" => "alt".to_string(),
        "shift" => "shift".to_string(),
        "super" | "meta" | "win" | "windows" => "super".to_string(),
        "return" | "enter" => "Return".to_string(),
        "tab" => "Tab".to_string(),
        "escape" | "esc" => "Escape".to_string(),
        "backspace" => "BackSpace".to_string(),
        "delete" | "del" => "Delete".to_string(),
        "space" => "space".to_string(),
        "up" => "Up".to_string(),
        "down" => "Down".to_string(),
        "left" => "Left".to_string(),
        "right" => "Right".to_string(),
        "home" => "Home".to_string(),
        "end" => "End".to_string(),
        "pageup" | "page_up" => "Prior".to_string(),
        "pagedown" | "page_down" => "Next".to_string(),
        other => other.to_string(),
    }
}

fn map_x11_key(key: &str) -> String {
    if key.contains('+') {
        key.split('+')
            .map(map_x11_part)
            .collect::<Vec<_>>()
            .join("+")
    } else {
        map_x11_part(key)
    }
}

fn press_key(key: &str) -> Result<(), String> {
    let mapped = map_x11_key(key);
    if has_cmd("xdotool") && !is_wayland() {
        return run_cmd("xdotool", &["key", "--clearmodifiers", &mapped]).map(|_| ());
    }
    if is_wayland() && has_cmd("wtype") {
        let parts: Vec<&str> = mapped.split('+').collect();
        if parts.len() == 1 {
            return run_cmd("wtype", &["-k", parts[0]]).map(|_| ());
        }
        let mut args: Vec<String> = Vec::new();
        for m in &parts[..parts.len() - 1] {
            args.push("-M".into());
            args.push((*m).into());
        }
        args.push("-k".into());
        args.push(parts[parts.len() - 1].into());
        for m in parts[..parts.len() - 1].iter().rev() {
            args.push("-m".into());
            args.push((*m).into());
        }
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        return run_cmd("wtype", &refs).map(|_| ());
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

fn find_all_matches(needle: &str, boxes: &[OcrBox]) -> Vec<OcrBox> {
    let q = needle.trim().to_lowercase();
    let q_words: Vec<&str> = q.split_whitespace().collect();
    if q_words.is_empty() {
        return Vec::new();
    }
    let mut hits = Vec::new();
    if q_words.len() == 1 {
        for b in boxes {
            if b.text.to_lowercase() == q || b.text.to_lowercase().contains(&q) {
                hits.push(b.clone());
            }
        }
        return hits;
    }
    if boxes.len() >= q_words.len() {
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
                let text = slice.iter().map(|b| b.text.as_str()).collect::<Vec<_>>().join(" ");
                hits.push(OcrBox {
                    text,
                    bounds: [x0, y0, (x1 - x0).max(1.0), (y1 - y0).max(1.0)],
                });
            }
        }
    }
    hits
}

fn find_text_center(needle: &str, boxes: &[OcrBox]) -> Option<[f64; 4]> {
    find_all_matches(needle, boxes).into_iter().next().map(|m| m.bounds)
}

fn save_controls_cache(controls: &[Value]) {
    let _ = fs::write(controls_cache_path(), Value::Array(controls.to_vec()).to_string());
}

fn resolve_cached_control(id: u64) -> Option<(String, [f64; 4])> {
    let raw = fs::read_to_string(controls_cache_path()).ok()?;
    let list = serde_json::from_str::<Vec<Value>>(&raw).ok()?;
    let item = list.into_iter().find(|c| c.get("id").and_then(Value::as_u64) == Some(id))?;
    let label = item.get("label").and_then(Value::as_str).unwrap_or("").to_string();
    let arr = item.get("bounds").and_then(Value::as_array)?;
    if arr.len() != 4 {
        return None;
    }
    let bounds = [
        arr[0].as_f64()?,
        arr[1].as_f64()?,
        arr[2].as_f64()?,
        arr[3].as_f64()?,
    ];
    Some((label, bounds))
}

fn perform_act(plan_raw: &str) -> Value {
    let plan: Value = match serde_json::from_str(plan_raw) {
        Ok(v) => v,
        Err(e) => return json!({ "ok": false, "error": format!("Invalid act JSON: {e}"), "done": [] }),
    };
    if let Some(app) = plan.get("app").and_then(Value::as_str) {
        let spec = format!("app:{app}");
        focus_target(Some(&spec));
    } else if let Some(wid) = plan.get("window").and_then(Value::as_u64) {
        let spec = format!("window:{wid}");
        focus_target(Some(&spec));
    }

    let steps = plan
        .get("steps")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if steps.is_empty() {
        return json!({ "ok": false, "error": "No steps provided.", "done": [] });
    }

    let mut cached_boxes: Option<Vec<OcrBox>> = None;
    let mut done: Vec<String> = Vec::new();

    for (idx, step) in steps.iter().take(40).enumerate() {
        let action = step.get("do").and_then(Value::as_str).unwrap_or("");
        match action {
            "click_at" => {
                let x = step.get("x").and_then(Value::as_f64).unwrap_or(0.0);
                let y = step.get("y").and_then(Value::as_f64).unwrap_or(0.0);
                progress(json!({ "ev": "step", "bounds": [x - 16.0, y - 16.0, 32.0, 32.0] }));
                if let Err(e) = move_and_click(x, y) {
                    return json!({ "ok": false, "error": e, "completed": done.len(), "done": done });
                }
                done.push(format!("clicked ({}, {})", x.round() as i64, y.round() as i64));
                cached_boxes = None;
            }
            "click_text" | "click" | "focus" | "press_button" => {
                if let Some(id) = step.get("id").and_then(Value::as_u64) {
                    if let Some((label, b)) = resolve_cached_control(id) {
                        progress(json!({ "ev": "step", "bounds": b }));
                        if let Err(e) = move_and_click(b[0] + b[2] / 2.0, b[1] + b[3] / 2.0) {
                            return json!({ "ok": false, "error": e, "completed": done.len(), "done": done });
                        }
                        done.push(if label.is_empty() { format!("clicked control #{id}") } else { format!("clicked \"{label}\"") });
                        cached_boxes = None;
                        thread::sleep(Duration::from_millis(80));
                        continue;
                    }
                }
                let text = step.get("text").and_then(Value::as_str).unwrap_or("");
                if text.is_empty() && action == "click" {
                    let x = step.get("x").and_then(Value::as_f64).unwrap_or(0.0);
                    let y = step.get("y").and_then(Value::as_f64).unwrap_or(0.0);
                    if x > 0.0 || y > 0.0 {
                        if let Err(e) = move_and_click(x, y) {
                            return json!({ "ok": false, "error": e, "completed": done.len(), "done": done });
                        }
                        done.push(format!("clicked ({}, {})", x.round() as i64, y.round() as i64));
                        cached_boxes = None;
                        continue;
                    }
                }
                if text.is_empty() {
                    return json!({
                        "ok": false,
                        "error": format!("Step {}: missing target text or id.", idx + 1),
                        "completed": done.len(),
                        "done": done
                    });
                }
                if cached_boxes.is_none() {
                    let shot = tmp_shot_path("png");
                    let shot_str = shot.to_string_lossy().to_string();
                    if let Err(e) = capture_screen(&shot_str) {
                        return json!({ "ok": false, "error": e, "completed": done.len(), "done": done });
                    }
                    let boxes = ocr_tsv_boxes(&shot_str);
                    let _ = fs::remove_file(&shot);
                    match boxes {
                        Ok(b) => cached_boxes = Some(b),
                        Err(e) => return json!({ "ok": false, "error": e, "completed": done.len(), "done": done }),
                    }
                }
                if let Some(b) = find_text_center(text, cached_boxes.as_deref().unwrap_or(&[])) {
                    progress(json!({ "ev": "step", "bounds": b }));
                    if let Err(e) = move_and_click(b[0] + b[2] / 2.0, b[1] + b[3] / 2.0) {
                        return json!({ "ok": false, "error": e, "completed": done.len(), "done": done });
                    }
                    done.push(format!("clicked \"{text}\""));
                    cached_boxes = None;
                } else {
                    return json!({
                        "ok": false,
                        "error": format!("Step {}: no visible text \"{}\".", idx + 1, text.replace('"', "'")),
                        "completed": done.len(),
                        "done": done
                    });
                }
            }
            "choose" => {
                let field = step.get("field").and_then(Value::as_str).unwrap_or("");
                let option = step.get("option").and_then(Value::as_str).unwrap_or("");
                if let Some(id) = step.get("id").and_then(Value::as_u64) {
                    if let Some((_, b)) = resolve_cached_control(id) {
                        progress(json!({ "ev": "step", "bounds": b }));
                        let _ = move_and_click(b[0] + b[2] / 2.0, b[1] + b[3] / 2.0);
                        thread::sleep(Duration::from_millis(160));
                    }
                } else if !field.is_empty() {
                    let shot = tmp_shot_path("png");
                    let shot_str = shot.to_string_lossy().to_string();
                    if capture_screen(&shot_str).is_ok() {
                        if let Ok(boxes) = ocr_tsv_boxes(&shot_str) {
                            if let Some(b) = find_text_center(field, &boxes) {
                                progress(json!({ "ev": "step", "bounds": b }));
                                let _ = move_and_click(b[0] + b[2] / 2.0, b[1] + b[3] / 2.0);
                                thread::sleep(Duration::from_millis(160));
                            }
                        }
                        let _ = fs::remove_file(&shot);
                    }
                }
                if !option.is_empty() {
                    let mut picked = false;
                    let shot = tmp_shot_path("png");
                    let shot_str = shot.to_string_lossy().to_string();
                    if capture_screen(&shot_str).is_ok() {
                        if let Ok(boxes) = ocr_tsv_boxes(&shot_str) {
                            if let Some(b) = find_text_center(option, &boxes) {
                                progress(json!({ "ev": "step", "bounds": b }));
                                if move_and_click(b[0] + b[2] / 2.0, b[1] + b[3] / 2.0).is_ok() {
                                    picked = true;
                                }
                            }
                        }
                        let _ = fs::remove_file(&shot);
                    }
                    if !picked {
                        if let Err(e) = type_text(option) {
                            return json!({ "ok": false, "error": e, "completed": done.len(), "done": done });
                        }
                        let _ = press_key("Return");
                    }
                    done.push(format!("chose \"{option}\""));
                }
                cached_boxes = None;
            }
            "fill" | "set" => {
                let field = step.get("field").and_then(Value::as_str).unwrap_or("");
                let text = step.get("text").and_then(Value::as_str).unwrap_or("");
                if let Some(id) = step.get("id").and_then(Value::as_u64) {
                    if let Some((_, b)) = resolve_cached_control(id) {
                        progress(json!({ "ev": "step", "bounds": b }));
                        let _ = move_and_click(b[0] + b[2] / 2.0, b[1] + b[3] / 2.0);
                    }
                } else if !field.is_empty() {
                    let shot = tmp_shot_path("png");
                    let shot_str = shot.to_string_lossy().to_string();
                    if capture_screen(&shot_str).is_ok() {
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
                    return json!({ "ok": false, "error": e, "completed": done.len(), "done": done });
                }
                done.push(if field.is_empty() { "filled text".into() } else { format!("filled \"{field}\"") });
                cached_boxes = None;
            }
            "type" => {
                let text = step.get("text").and_then(Value::as_str).unwrap_or("");
                if let Err(e) = type_text(text) {
                    return json!({ "ok": false, "error": e, "completed": done.len(), "done": done });
                }
                done.push("typed text".into());
                cached_boxes = None;
            }
            "key" => {
                let key = step.get("key").and_then(Value::as_str).unwrap_or("Return");
                if let Err(e) = press_key(key) {
                    return json!({ "ok": false, "error": e, "completed": done.len(), "done": done });
                }
                done.push(format!("pressed {key}"));
                cached_boxes = None;
            }
            "scroll" => {
                let dir = step.get("direction").and_then(Value::as_str).unwrap_or("down");
                let amount = step.get("amount").and_then(Value::as_i64).unwrap_or(5);
                if let Err(e) = scroll_dir(dir, amount) {
                    return json!({ "ok": false, "error": e, "completed": done.len(), "done": done });
                }
                done.push(format!("scrolled {dir}"));
                cached_boxes = None;
            }
            "wait" => {
                let secs = step.get("seconds").and_then(Value::as_f64).unwrap_or(0.5).clamp(0.05, 15.0);
                thread::sleep(Duration::from_secs_f64(secs));
                done.push(format!("waited {secs:.1}s"));
                cached_boxes = None;
            }
            other => {
                done.push(other.to_string());
            }
        }
        thread::sleep(Duration::from_millis(80));
    }

    json!({
        "ok": true,
        "completed": done.len(),
        "done": done,
        "window": front_window()
    })
}

fn self_test() -> ! {
    let boxes = vec![
        OcrBox { text: "Search".into(), bounds: [100.0, 200.0, 60.0, 20.0] },
        OcrBox { text: "Zorin".into(), bounds: [170.0, 200.0, 40.0, 20.0] },
        OcrBox { text: "Settings".into(), bounds: [215.0, 200.0, 70.0, 20.0] },
        OcrBox { text: "Zorin".into(), bounds: [170.0, 300.0, 40.0, 20.0] },
        OcrBox { text: "Settings".into(), bounds: [215.0, 300.0, 70.0, 20.0] },
    ];
    assert!(find_text_center("Zorin Settings", &boxes).is_some());
    assert_eq!(find_all_matches("Zorin Settings", &boxes).len(), 2);
    assert!(find_text_center("Missing", &boxes).is_none());
    assert_eq!(map_x11_key("return"), "Return");
    assert_eq!(map_x11_key("cmd+shift+t"), "ctrl+shift+t");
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
            out(json!({
                "ok": true,
                "trusted": true,
                "seen": has_cmd("scrot") || has_cmd("grim") || has_cmd("gnome-screenshot"),
                "linux": true,
                "wayland": is_wayland(),
                "xdotool": has_cmd("xdotool"),
                "ydotool": has_cmd("ydotool"),
                "tesseract": has_cmd("tesseract")
            }))
        }
        "windows" => out(json!({ "ok": true, "windows": list_windows() })),
        "front" => out(front_window()),
        "locate" => {
            let target = arg(1).unwrap_or("front");
            out(json!({ "ok": true, "window": resolve_target_window(target) }))
        }
        "capture" => {
            let Some(file) = arg(1) else { fail("capture needs output path"); };
            let target = arg(2).unwrap_or("screen");
            match capture_screen(file) {
                Ok(()) => out(json!({ "ok": true, "file": file, "window": resolve_target_window(target) })),
                Err(e) => fail(&e),
            }
        }
        "ui" => {
            let target = arg(1).unwrap_or("front");
            focus_target(Some(target));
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
                    save_controls_cache(&controls);
                    let texts: Vec<String> = list.iter().map(|b| b.text.clone()).collect();
                    let note = if controls.is_empty() {
                        "No visible text or controls detected on screen."
                    } else {
                        ""
                    };
                    out(json!({
                        "ok": true,
                        "window": resolve_target_window(target),
                        "controls": controls,
                        "texts": texts,
                        "text": texts.join(" "),
                        "note": note
                    }))
                }
                Err(e) => fail(&e),
            }
        }
        "find-text" | "ocr-find" => {
            let target = arg(1).unwrap_or("front");
            let Some(needle) = arg(2) else { fail("ocr-find/find-text needs text"); };
            let win = resolve_target_window(target);
            let shot = tmp_shot_path("png");
            let shot_str = shot.to_string_lossy().to_string();
            if let Err(e) = capture_screen(&shot_str) {
                fail(&e);
            }
            let boxes = ocr_tsv_boxes(&shot_str);
            let _ = fs::remove_file(&shot);
            match boxes {
                Ok(list) => {
                    let matches: Vec<Value> = find_all_matches(needle, &list)
                        .into_iter()
                        .map(|m| json!({
                            "text": m.text,
                            "match": "ocr",
                            "role": "ocr_text",
                            "bounds": m.bounds,
                            "window": win
                        }))
                        .collect();
                    out(json!({ "ok": true, "matches": matches }))
                }
                Err(e) => fail(&e),
            }
        }
        "refine" => {
            let raw = arg(1).unwrap_or("[]");
            let boxes: Value = serde_json::from_str(raw).unwrap_or_else(|_| json!([]));
            out(json!({ "ok": true, "boxes": boxes }))
        }
        "act" => {
            let Some(plan) = arg(1) else { fail("act needs json"); };
            out(perform_act(plan))
        }
        _ => fail(&format!("unsupported linux hands command: {cmd}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ocr_matches_single_and_multi_word_phrases() {
        let boxes = vec![
            OcrBox { text: "Download".into(), bounds: [10.0, 20.0, 80.0, 20.0] },
            OcrBox { text: "Dark".into(), bounds: [100.0, 20.0, 40.0, 20.0] },
            OcrBox { text: "Theme".into(), bounds: [145.0, 20.0, 50.0, 20.0] },
        ];
        assert_eq!(find_all_matches("Download", &boxes).len(), 1);
        let multi = find_all_matches("Dark Theme", &boxes);
        assert_eq!(multi.len(), 1);
        assert_eq!(multi[0].bounds, [100.0, 20.0, 95.0, 20.0]);
    }

    #[test]
    fn maps_chords_and_special_keys_for_linux() {
        assert_eq!(map_x11_key("return"), "Return");
        assert_eq!(map_x11_key("cmd+a"), "ctrl+a");
        assert_eq!(map_x11_key("Command+Shift+T"), "ctrl+shift+t");
        assert_eq!(map_x11_key("PageDown"), "Next");
    }

    #[test]
    fn parses_xdotool_window_geometry_shell_output() {
        let sample = "WINDOW=12345\nX=100\nY=200\nWIDTH=1280\nHEIGHT=720\nSCREEN=0\n";
        assert_eq!(parse_window_geometry(sample), Some([100.0, 200.0, 1280.0, 720.0]));
    }
}
