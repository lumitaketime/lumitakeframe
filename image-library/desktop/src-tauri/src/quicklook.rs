//! 快速查看（只在 macOS）：按空白鍵時，在 Re'memor 裡打開系統的「快速查看」視窗（QLPreviewPanel，和 Finder 同一個），
//! 不另外開程式，所以和 Finder 一樣快、一樣穩。
//!
//! - 網頁要求前往 lumitake://quicklook?mode=…&p=路徑&p=路徑…（由 main.rs 的 on_navigation 攔下來，不會真的換頁）：
//!   mode=toggle：沒開就打開、開著就關掉；mode=follow：已經開著時換成新選到的檔案（選取改變時用），沒開就不動
//! - 系統規定：控制快速查看視窗的物件要在「回應鏈」上。這裡替主視窗、App 本身（NSApp）和 App 的委派都加上那幾個方法
//!   （acceptsPreviewPanelControl: 等），並正式宣告它們是快速查看的資料來源（QLPreviewPanelDataSource／Delegate）。
//!   App 本身在每一條回應鏈的最後，所以快速查看視窗自己變成前景時，也一定找得到 Re'memor 提供的檔案。
//! - 和 Finder 一樣，鍵盤留在 Re'memor 的主視窗（快速查看只負責顯示）：方向鍵直接在網頁移動選取，預覽跟著換；
//!   空白鍵、Esc 由網頁關掉。本人點進快速查看視窗時，方向鍵由 previewPanel:handleEvent: 交回網頁。
//! - 網頁直接給完整路徑（不再先問背景程式），App 啟動後先在背景準備好快速查看（prewarm），按下去就出現。
//! - 保險：打開後確認快速查看真的拿到了檔案；拿不到（視窗只顯示「沒有選取項目」）就關掉它，
//!   改用系統內建的 qlmanage 預覽同樣的檔案。檔案已經不在原處時告訴網頁（missing），由網頁說明。
//! - App 打開時、每次按空白鍵、打開後的檢查結果，都記在 App 的記錄資料夾
//!   （~/Library/Logs/com.lumitake.rememor/quicklook.log，只記版本、數量與元件名稱，不記檔名），方便查問題。
//! - 只讀檔案，不會修改任何東西。

use std::ffi::CStr;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, AnyProtocol, Bool, Imp, Sel};
use objc2::{class, msg_send, sel, MainThreadMarker};
use objc2_app_kit::NSApplication;
use objc2_foundation::{NSString, NSURL};
use tauri::{AppHandle, Manager};

#[link(name = "Quartz", kind = "framework")]
extern "C" {}

static APP: OnceLock<AppHandle> = OnceLock::new();
static ITEMS: Mutex<Vec<String>> = Mutex::new(Vec::new());
static INSTALLED: Mutex<bool> = Mutex::new(false);
static FALLBACK: Mutex<Option<Child>> = Mutex::new(None); // 備用的 qlmanage 預覽
static SHOWN: AtomicU64 = AtomicU64::new(0); // 第幾次打開（延後檢查時用來確認還是同一次）

const KEY_DOWN: usize = 10; // NSEventTypeKeyDown

fn notify(detail: &str) {
    // 告訴網頁：closed＝快速查看關掉了；up／down／left／right＝在快速查看裡按了方向鍵
    let Some(app) = APP.get() else { return };
    let app = app.clone();
    let js = format!("dispatchEvent(new CustomEvent('rememor-quicklook',{{detail:'{detail}'}}))");
    thread::spawn(move || {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.eval(&js);
        }
    });
}

/// 記一行到 App 的記錄資料夾（只記數量與元件名稱，不記檔名）
fn log(line: &str) {
    let Some(app) = APP.get() else { return };
    let Ok(dir) = app.path().app_log_dir() else { return };
    let _ = std::fs::create_dir_all(&dir);
    let file = dir.join("quicklook.log");
    if std::fs::metadata(&file).map(|m| m.len() > 200_000).unwrap_or(false) {
        let _ = std::fs::remove_file(&file);
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&file) {
        let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let _ = writeln!(f, "{secs} {line}");
    }
}

unsafe fn class_name(obj: *mut AnyObject) -> String {
    if obj.is_null() {
        return "none".into();
    }
    (*obj).class().name().to_string_lossy().into_owned()
}

unsafe extern "C-unwind" fn accepts(_this: *mut AnyObject, _cmd: Sel, _panel: *mut AnyObject) -> Bool {
    Bool::YES
}

unsafe extern "C-unwind" fn begin(this: *mut AnyObject, _cmd: Sel, panel: *mut AnyObject) {
    let _: () = msg_send![panel, setDataSource: this];
    let _: () = msg_send![panel, setDelegate: this];
}

unsafe extern "C-unwind" fn end(_this: *mut AnyObject, _cmd: Sel, panel: *mut AnyObject) {
    let none: *mut AnyObject = std::ptr::null_mut();
    let _: () = msg_send![panel, setDataSource: none];
    let _: () = msg_send![panel, setDelegate: none];
    // 換控制者（例如本人點了快速查看視窗、又點回主視窗）也會呼叫這裡：等一下再看視窗是不是真的關了
    let Some(app) = APP.get() else { return };
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(150));
        let _ = app.run_on_main_thread(|| unsafe {
            let exists: Bool = msg_send![class!(QLPreviewPanel), sharedPreviewPanelExists];
            if !exists.as_bool() {
                notify("closed");
                return;
            }
            let panel: *mut AnyObject = msg_send![class!(QLPreviewPanel), sharedPreviewPanel];
            let visible: Bool = msg_send![panel, isVisible];
            if !visible.as_bool() {
                notify("closed");
            }
        });
    });
}

unsafe extern "C-unwind" fn count(_this: *mut AnyObject, _cmd: Sel, _panel: *mut AnyObject) -> isize {
    ITEMS.lock().map(|v| v.len() as isize).unwrap_or(0)
}

unsafe extern "C-unwind" fn item_at(_this: *mut AnyObject, _cmd: Sel, _panel: *mut AnyObject, index: isize) -> *mut AnyObject {
    let path = ITEMS.lock().ok().and_then(|v| v.get(index.max(0) as usize).cloned());
    match path {
        Some(p) => {
            let url: Retained<NSURL> = NSURL::fileURLWithPath(&NSString::from_str(&p));
            Retained::autorelease_return(url) as *mut AnyObject
        }
        None => std::ptr::null_mut(),
    }
}

unsafe extern "C-unwind" fn handle_event(_this: *mut AnyObject, _cmd: Sel, panel: *mut AnyObject, event: *mut AnyObject) -> Bool {
    if event.is_null() {
        return Bool::NO;
    }
    let kind: usize = msg_send![event, type];
    if kind != KEY_DOWN {
        return Bool::NO;
    }
    let code: u16 = msg_send![event, keyCode];
    let several = ITEMS.lock().map(|v| v.len() > 1).unwrap_or(false);
    match code {
        49 => {
            // 空白鍵：和 Finder 一樣關掉
            let none: *mut AnyObject = std::ptr::null_mut();
            let _: () = msg_send![panel, orderOut: none];
            Bool::YES
        }
        125 => {
            notify("down");
            Bool::YES
        }
        126 => {
            notify("up");
            Bool::YES
        }
        // 左右鍵：選了好幾個時交給快速查看自己切換；只看一個時交回網頁（圖像檢視裡左右移動）
        123 if !several => {
            notify("left");
            Bool::YES
        }
        124 if !several => {
            notify("right");
            Bool::YES
        }
        _ => Bool::NO,
    }
}

unsafe fn add(cls: &AnyClass, name: Sel, imp: Imp, types: &CStr) {
    let cls = cls as *const AnyClass as *mut AnyClass;
    let _ = objc2::ffi::class_addMethod(cls, name, imp, types.as_ptr());
}

/// 替一個類別加上控制快速查看的方法，並宣告它是快速查看的資料來源與委派
unsafe fn add_controller(cls: *const AnyClass) {
    if cls.is_null() {
        return;
    }
    let cls = &*cls;
    type Panel = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> Bool;
    type PanelVoid = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject);
    type Count = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> isize;
    type ItemAt = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject, isize) -> *mut AnyObject;
    type Handle = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject, *mut AnyObject) -> Bool;
    add(cls, sel!(acceptsPreviewPanelControl:), std::mem::transmute::<Panel, Imp>(accepts), c"B@:@");
    add(cls, sel!(beginPreviewPanelControl:), std::mem::transmute::<PanelVoid, Imp>(begin), c"v@:@");
    add(cls, sel!(endPreviewPanelControl:), std::mem::transmute::<PanelVoid, Imp>(end), c"v@:@");
    add(cls, sel!(numberOfPreviewItemsInPreviewPanel:), std::mem::transmute::<Count, Imp>(count), c"q@:@");
    add(cls, sel!(previewPanel:previewItemAtIndex:), std::mem::transmute::<ItemAt, Imp>(item_at), c"@@:@q");
    add(cls, sel!(previewPanel:handleEvent:), std::mem::transmute::<Handle, Imp>(handle_event), c"B@:@@");
    // 新版 macOS 會先確認資料來源「宣告」了這兩個協定，沒宣告就當作沒有資料來源（視窗只顯示「沒有選取項目」）
    for name in [c"QLPreviewPanelDataSource", c"QLPreviewPanelDelegate"] {
        if let Some(proto) = AnyProtocol::get(name) {
            let _ = objc2::ffi::class_addProtocol(cls as *const AnyClass as *mut AnyClass, proto);
        }
    }
}

/// 物件「真正的」類別（[obj class]）：系統替物件加上觀察（KVO）時，object_getClass 會拿到暫時的子類別，加在那裡的方法之後可能消失
unsafe fn real_class(obj: *mut AnyObject) -> *const AnyClass {
    if obj.is_null() {
        return std::ptr::null();
    }
    msg_send![obj, class]
}

/// 替主視窗、App 本身與 App 的委派加上控制快速查看的方法（只做一次，主執行緒）
fn install(app: &AppHandle) -> bool {
    let mut done = INSTALLED.lock().unwrap();
    if *done {
        return true;
    }
    let Some(mtm) = MainThreadMarker::new() else { return false };
    let Some(window) = app.get_webview_window("main") else { return false };
    let Ok(ptr) = window.ns_window() else { return false };
    if ptr.is_null() {
        return false;
    }
    unsafe {
        add_controller(real_class(ptr as *mut AnyObject));
        let nsapp = NSApplication::sharedApplication(mtm);
        let app_obj: &AnyObject = &nsapp;
        add_controller(real_class(app_obj as *const AnyObject as *mut AnyObject));
        if let Some(delegate) = nsapp.delegate() {
            let d: &AnyObject = delegate.as_ref();
            add_controller(real_class(d as *const AnyObject as *mut AnyObject));
        }
    }
    *done = true;
    true
}

/// 備用預覽：系統內建的 qlmanage（另一個小程式，一樣只讀檔案）
fn open_fallback(paths: &[String]) {
    close_fallback();
    match Command::new("/usr/bin/qlmanage")
        .arg("-p")
        .args(paths)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(child) => {
            *FALLBACK.lock().unwrap() = Some(child);
            log("fallback: qlmanage");
        }
        Err(e) => log(&format!("fallback failed: {e}")),
    }
}

/// 關掉備用預覽；回傳它剛才是不是還開著
fn close_fallback() -> bool {
    let Some(mut child) = FALLBACK.lock().unwrap().take() else { return false };
    let running = matches!(child.try_wait(), Ok(None));
    let _ = child.kill();
    let _ = child.wait();
    running
}

/// 確認快速查看真的拿到了檔案；拿不到就改用備用預覽
unsafe fn verify(gen: u64, paths: Vec<String>, last: bool) {
    if SHOWN.load(Ordering::SeqCst) != gen {
        return; // 之後又打開或關掉過，這次的檢查不算數
    }
    let panel: *mut AnyObject = msg_send![class!(QLPreviewPanel), sharedPreviewPanel];
    if panel.is_null() {
        return;
    }
    let visible: Bool = msg_send![panel, isVisible];
    let item: *mut AnyObject = msg_send![panel, currentPreviewItem];
    let controller: *mut AnyObject = msg_send![panel, currentController];
    let source: *mut AnyObject = msg_send![panel, dataSource];
    log(&format!(
        "check{}: items={} visible={} controller={} dataSource={} current={}",
        if last { "-late" } else { "" },
        paths.len(),
        visible.as_bool(),
        class_name(controller),
        class_name(source),
        if item.is_null() { "none" } else { "ok" }
    ));
    if !visible.as_bool() || !item.is_null() {
        return;
    }
    if !last {
        // 系統有時候下一刻才接上資料來源：等一下再看一次
        let Some(app) = APP.get() else { return };
        let app = app.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(400));
            let _ = app.run_on_main_thread(move || unsafe { verify(gen, paths, true) });
        });
        return;
    }
    let none: *mut AnyObject = std::ptr::null_mut();
    let _: () = msg_send![panel, orderOut: none];
    open_fallback(&paths);
    notify("closed");
}

/// App 啟動後先在背景準備好快速查看（載入系統的預覽元件），第一次按空白鍵就不用等
pub fn prewarm(app: &AppHandle) {
    let _ = APP.set(app.clone());
    // 一打開就記一行：有這行，就知道正在跑的是哪一版的 App 外殼
    let build = option_env!("GITHUB_SHA").map(|s| &s[..s.len().min(7)]).unwrap_or("dev");
    log(&format!("start: shell {} build {build}", env!("CARGO_PKG_VERSION")));
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(3));
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || unsafe {
            let ok = install(&handle);
            log(&format!("prewarm: install={ok}"));
            let _: *mut AnyObject = msg_send![class!(QLPreviewPanel), sharedPreviewPanel];
        });
    });
}

/// 網頁的要求（lumitake://quicklook…）：在主執行緒打開、更新或關掉快速查看
pub fn request(app: &AppHandle, url: &tauri::Url) {
    let _ = APP.set(app.clone());
    let mut mode = String::from("toggle");
    let mut paths = Vec::new();
    for (k, v) in url.query_pairs() {
        match k.as_ref() {
            "mode" => mode = v.to_string(),
            "p" => paths.push(v.to_string()),
            _ => {}
        }
    }
    log(&format!("request: mode={mode} items={}", paths.len()));
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || unsafe { show(&handle, &mode, paths) });
}

unsafe fn show(app: &AppHandle, mode: &str, paths: Vec<String>) {
    if !install(app) {
        log("show: install failed");
        return;
    }
    let cls = class!(QLPreviewPanel);
    let panel: *mut AnyObject = msg_send![cls, sharedPreviewPanel];
    if panel.is_null() {
        return;
    }
    let visible: Bool = msg_send![panel, isVisible];
    let none: *mut AnyObject = std::ptr::null_mut();
    // 只給快速查看還在原處的檔案（被搬走、刪掉的檔案，系統只會顯示空白）
    let asked = paths.len();
    let paths: Vec<String> = paths.into_iter().filter(|p| Path::new(p).exists()).collect();
    match mode {
        "close" => {
            SHOWN.fetch_add(1, Ordering::SeqCst);
            close_fallback();
            if visible.as_bool() {
                let _: () = msg_send![panel, orderOut: none];
            }
        }
        "follow" => {
            // 選取改變：開著才換內容
            if visible.as_bool() && !paths.is_empty() {
                *ITEMS.lock().unwrap() = paths;
                let _: () = msg_send![panel, reloadData];
                let _: () = msg_send![panel, setCurrentPreviewItemIndex: 0isize];
                notify("followed");
            }
        }
        _ => {
            let gen = SHOWN.fetch_add(1, Ordering::SeqCst) + 1;
            if close_fallback() {
                // 備用預覽開著時再按空白鍵：和 Finder 一樣關掉
                notify("closed");
            } else if visible.as_bool() {
                let _: () = msg_send![panel, orderOut: none];
            } else if paths.is_empty() {
                log(&format!("toggle: items={asked} exist=0"));
                notify(if asked > 0 { "missing" } else { "closed" });
            } else {
                *ITEMS.lock().unwrap() = paths.clone();
                // 和 Finder 一樣只顯示、不搶鍵盤：主視窗仍是前景，方向鍵直接在網頁移動選取
                let _: () = msg_send![panel, orderFront: none];
                let _: () = msg_send![panel, updateController];
                let controller: *mut AnyObject = msg_send![panel, currentController];
                if controller.is_null() {
                    // 少數情況找不到控制者：改用一般做法（快速查看成為前景，方向鍵經 handleEvent 交回網頁）
                    let _: () = msg_send![panel, makeKeyAndOrderFront: none];
                }
                let _: () = msg_send![panel, reloadData];
                let _: () = msg_send![panel, setCurrentPreviewItemIndex: 0isize];
                notify("shown");
                verify(gen, paths, false);
            }
        }
    }
}
