//! Prism desktop launcher (delegates to shared `prism_app_lib::run()`).

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    prism_app_lib::run();
}
