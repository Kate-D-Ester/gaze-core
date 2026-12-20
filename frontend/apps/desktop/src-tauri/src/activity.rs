use objc2::{
    rc::Retained,
    runtime::{NSObjectProtocol, ProtocolObject},
};
use objc2_foundation::{NSActivityOptions, NSProcessInfo, NSString};
use std::cell::RefCell;

type Token = Retained<ProtocolObject<dyn NSObjectProtocol>>;
thread_local! {
    static ACTIVITY: RefCell<Option<Token>> = const { RefCell::new(None) };
}

// Called on the main thread only. Don't keep the display or machine awake.
pub fn set_running(running: bool) {
    ACTIVITY.with_borrow_mut(|token| {
        let info = NSProcessInfo::processInfo();
        if running {
            token.get_or_insert_with(|| {
                info.beginActivityWithOptions_reason(
                    NSActivityOptions::UserInitiatedAllowingIdleSystemSleep,
                    &NSString::from_str("Process webcam frames for the active gaze session"),
                )
            });
        } else if let Some(active) = token.take() {
            // SAFETY: active is the token from beginActivity above, ended exactly once.
            unsafe { info.endActivity(&active) };
        }
    });
}
