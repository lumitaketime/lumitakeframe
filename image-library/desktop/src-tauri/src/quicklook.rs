//! 快速查看（只在 macOS）：按空白鍵時，在 Re'memor 裡打開系統的「快速查看」視窗（QLPreviewPanel，和 Finder 同一個），
//! 不另外開程式，所以和 Finder 一樣快、一樣穩。
//!
//! - 網頁要求前往 lumitake://quicklook?mode=…&p=路徑&p=路徑…（由 main.rs 的 on_navigation 攔下來，不會真的換頁）：
//!   mode=toggle：沒開就打開、開著就關掉；mode=follow：已經開著時換成新選到的檔案（選取改變時用），沒開就不動
//! - 系統規定：控制快速查看視窗的物件要在視窗的「回應鏈」上。這裡替 Re'memor 的主視窗加上那幾個方法
//!   （acceptsPreviewPanelControl: 等），並由主視窗提供要看的檔案（資料來源）。
//! - 和 Finder 一樣，鍵盤留在 Re'memor 的主視窗（快速查看只負責顯示）：方向鍵直接在網頁移動選取，預覽跟著換；
//!   空白鍵、Esc 由網頁關掉。本人點進快速查看視窗時，方向鍵由 previewPanel:handleEvent: 交回網頁。
//! - 網頁直接給完整路徑（不再先問背景程式），App 啟動後先在背景準備好快速查看（prewarm），按下去就出現。
//! - 只讀檔案，不會修改任何東西。

use std::ffi::CStr;
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
use objc2::{class, msg_send, sel};
use objc2_foundation::{NSString, NSURL};
use tauri::{AppHandle, Manager};

#[link(name = "Quartz", kind = "framework")]
extern "C" {}

static APP: OnceLock<AppHandle> = OnceLock::new();
static ITEMS: Mutex<Vec<String>> = Mutex::new(Vec::new());
static INSTALLED: Mutex<bool> = Mutex::new(false);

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

/// 替主視窗加上控制快速查看的方法（只做一次，主執行緒）
fn install(app: &AppHandle) -> bool {
    let mut done = INSTALLED.lock().unwrap();
    if *done {
        return true;
    }
    let Some(window) = app.get_webview_window("main") else { return false };
    let Ok(ptr) = window.ns_window() else { return false };
    if ptr.is_null() {
        return false;
    }
    unsafe {
        let obj: &AnyObject = &*(ptr as *mut AnyObject);
        let cls = obj.class();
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
    }
    *done = true;
    true
}

/// App 啟動後先在背景準備好快速查看（載入系統的預覽元件），第一次按空白鍵就不用等
pub fn prewarm(app: &AppHandle) {
    let _ = APP.set(app.clone());
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(3));
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || unsafe {
            install(&handle);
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
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || unsafe { show(&handle, &mode, paths) });
}

unsafe fn show(app: &AppHandle, mode: &str, paths: Vec<String>) {
    if !install(app) {
        return;
    }
    let cls = class!(QLPreviewPanel);
    let panel: *mut AnyObject = msg_send![cls, sharedPreviewPanel];
    if panel.is_null() {
        return;
    }
    let visible: Bool = msg_send![panel, isVisible];
    let none: *mut AnyObject = std::ptr::null_mut();
    match mode {
        "close" => {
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
            if visible.as_bool() {
                let _: () = msg_send![panel, orderOut: none];
            } else if !paths.is_empty() {
                *ITEMS.lock().unwrap() = paths;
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
            }
        }
    }
}
