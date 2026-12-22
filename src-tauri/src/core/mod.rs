pub mod conn_health;
pub mod crypto;
pub mod models;
pub mod storage;
pub mod store;

pub use conn_health::*;
pub use crypto::*;
pub use models::*;
pub use store::*;

use std::sync::atomic::{AtomicBool, Ordering};

static IS_APP_QUITTING: AtomicBool = AtomicBool::new(false);

pub fn set_app_quitting(q: bool) {
    IS_APP_QUITTING.store(q, Ordering::SeqCst);
}

pub fn is_app_quitting() -> bool {
    IS_APP_QUITTING.load(Ordering::SeqCst)
}

