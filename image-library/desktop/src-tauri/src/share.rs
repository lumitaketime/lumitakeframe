//! 分享與拷貝（只在 macOS）：和 Finder 一樣的系統分享選單（AirDrop、訊息、郵件、備忘錄，以及 Mac 上其他有提供分享功能的 App），
//! 和「拷貝檔案」（之後在 LINE、郵件、Finder 裡按 ⌘V 就能貼上檔案本身）。
//!
//! - 網頁要求前往 lumitake://share?x=…&y=…&p=路徑…（x、y 是滑鼠或按鈕在視窗裡的位置，選單從那裡跳出來）
//!   或 lumitake://copy?p=路徑…（由 main.rs 的 on_navigation 攔下來，不會真的換頁）
//! - 只讀檔案：分享由本人在系統選單裡選要傳到哪裡；拷貝只把檔案位置放進剪貼簿，不會修改或搬動檔案。

use std::cell::RefCell;

use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool};
use objc2::{class, msg_send};
use objc2_foundation::{NSArray, NSPoint, NSRect, NSSize, NSString, NSURL};
use tauri::{AppHandle, Manager};

const MIN_Y_EDGE: usize = 1; // NSRectEdgeMinY

thread_local! {
    // 分享選單顯示時要留著（只在主執行緒用）
    static PICKER: RefCell<Option<Retained<AnyObject>>> = const { RefCell::new(None) };
}

fn urls(paths: &[String]) -> Retained<NSArray<NSURL>> {
    let list: Vec<Retained<NSURL>> = paths.iter().map(|p| NSURL::fileURLWithPath(&NSString::from_str(p))).collect();
    NSArray::from_retained_slice(&list)
}

/// 網頁的要求：lumitake://share…（分享選單）或 lumitake://copy…（拷貝檔案）
pub fn request(app: &AppHandle, url: &tauri::Url) {
    let mut x = 0.0f64;
    let mut y = 0.0f64;
    let mut paths = Vec::new();
    for (k, v) in url.query_pairs() {
        match k.as_ref() {
            "x" => x = v.parse().unwrap_or(0.0),
            "y" => y = v.parse().unwrap_or(0.0),
            "p" => paths.push(v.to_string()),
            _ => {}
        }
    }
    if paths.is_empty() {
        return;
    }
    let kind = url.host_str().unwrap_or("").to_string();
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || unsafe {
        if kind == "copy" {
            copy(&paths);
        } else {
            share(&handle, x, y, &paths);
        }
    });
}

unsafe fn copy(paths: &[String]) {
    let board: *mut AnyObject = msg_send![class!(NSPasteboard), generalPasteboard];
    if board.is_null() {
        return;
    }
    let items = urls(paths);
    let _: isize = msg_send![board, clearContents];
    let _: Bool = msg_send![board, writeObjects: &*items];
}

unsafe fn share(app: &AppHandle, x: f64, y: f64, paths: &[String]) {
    let Some(window) = app.get_webview_window("main") else { return };
    let Ok(view) = window.ns_view() else { return };
    if view.is_null() {
        return;
    }
    let view = view as *mut AnyObject;
    let items = urls(paths);
    let alloc: *mut AnyObject = msg_send![class!(NSSharingServicePicker), alloc];
    let picker: *mut AnyObject = msg_send![alloc, initWithItems: &*items];
    let Some(picker) = Retained::from_raw(picker) else { return };
    // 網頁的座標從左上角算；視窗內容的座標可能從左下角算，換算一下
    let bounds: NSRect = msg_send![view, bounds];
    let flipped: Bool = msg_send![view, isFlipped];
    let top = if flipped.as_bool() { y } else { bounds.size.height - y };
    let rect = NSRect::new(NSPoint::new(x - 1.0, top - 1.0), NSSize::new(2.0, 2.0));
    let _: () = msg_send![&*picker, showRelativeToRect: rect, ofView: view, preferredEdge: MIN_Y_EDGE];
    PICKER.with(|p| *p.borrow_mut() = Some(picker));
}
