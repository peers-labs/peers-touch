//! AppKit owns both mouse and accessibility activation of the task's menu.
use std::cell::RefCell;

use image::ImageEncoder;
use muda::{ContextMenu, Menu};
use objc2::{rc::Retained, AllocAnyThread, MainThreadMarker};
use objc2_app_kit::{
    NSCellImagePosition, NSImage, NSMenu, NSStatusBar, NSStatusItem, NSVariableStatusItemLength,
};
use objc2_foundation::{NSData, NSSize, NSString};

thread_local! {
    static STATUS: RefCell<Option<StatusMenu>> = const { RefCell::new(None) };
}

struct StatusMenu {
    item: Retained<NSStatusItem>,
    // Keep Muda's original callback objects alive as long as the native menu.
    menu: Menu,
}

impl Drop for StatusMenu {
    fn drop(&mut self) {
        self.item.setMenu(None);
        NSStatusBar::systemStatusBar().removeStatusItem(&self.item);
    }
}

pub(super) fn clear() -> Result<bool, String> {
    MainThreadMarker::new().ok_or("COMPUTER_MENU_NOT_MAIN_THREAD")?;
    Ok(STATUS.with(|status| status.borrow_mut().take().is_some()))
}

pub(super) fn update(menu: Menu, title: &str, icon: tauri::image::Image<'_>) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("COMPUTER_MENU_NOT_MAIN_THREAD")?;
    // Muda returns the native menu belonging to this retained Menu. Do not
    // reach into Tauri or tray-icon's private mouse-event overlay.
    let native_menu = unsafe { menu.ns_menu().cast::<NSMenu>().as_ref() }
        .ok_or("COMPUTER_MENU_NATIVE_UNAVAILABLE")?;
    STATUS.with(|status| {
        let mut status = status.borrow_mut();
        if status.is_none() {
            let mut png = Vec::new();
            image::codecs::png::PngEncoder::new(&mut png)
                .write_image(
                    icon.rgba(),
                    icon.width(),
                    icon.height(),
                    image::ExtendedColorType::Rgba8,
                )
                .map_err(|error| error.to_string())?;
            let image = NSImage::initWithData(NSImage::alloc(), &NSData::from_vec(png))
                .ok_or("COMPUTER_MENU_ICON_UNAVAILABLE")?;
            image.setSize(NSSize::new(18.0, 18.0));
            image.setTemplate(true);
            let item =
                NSStatusBar::systemStatusBar().statusItemWithLength(NSVariableStatusItemLength);
            // Retain ownership before any fallible read, so failure removes it.
            let projection = StatusMenu {
                item,
                menu: menu.clone(),
            };
            let button = projection
                .item
                .button(mtm)
                .ok_or("COMPUTER_MENU_BUTTON_UNAVAILABLE")?;
            button.setImage(Some(&image));
            button.setImagePosition(NSCellImagePosition::ImageLeft);
            button.setToolTip(Some(&NSString::from_str("电脑操作")));
            *status = Some(projection);
        }
        let projection = status.as_mut().ok_or("COMPUTER_MENU_NATIVE_UNAVAILABLE")?;
        let button = projection
            .item
            .button(mtm)
            .ok_or("COMPUTER_MENU_BUTTON_UNAVAILABLE")?;
        button.setTitle(&NSString::from_str(title));
        // Persistent binding lets the system's AXPress use the same NSMenu
        // as a physical click. No SDK mouse handler clears it afterwards.
        projection.item.setMenu(Some(native_menu));
        projection.menu = menu;
        Ok(())
    })
}
