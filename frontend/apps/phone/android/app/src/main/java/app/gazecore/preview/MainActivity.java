package app.gazecore.preview;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.view.*;
import android.webkit.*;
import org.json.*;

public final class MainActivity extends Activity {
    private static final String APP = BuildConfig.APP_ORIGIN + "/";
    private static final String SITE = BuildConfig.SITE_ORIGIN + "/device?user_code=";
    private WebView view;
    private PermissionRequest request;
    private boolean awaitingOverlay, permissionOnly, active, resumed;
    private final Runnable tick = () -> {
        if (!isDestroyed() && (active || resumed)) notifyPage("gaze-frame");
    };
    private final BroadcastReceiver stopped = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (active) {
                active = false;
                notifyPage("gaze-stop");
            }
        }
    };

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        view = new WebView(this);
        view.setBackgroundColor(Color.rgb(24,20,17));
        android.widget.FrameLayout container = new android.widget.FrameLayout(this);
        container.setBackgroundColor(Color.rgb(24,20,17));
        container.addView(view);
        container.setOnApplyWindowInsetsListener((v, insets) -> {
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        setContentView(container);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !APP.equals(r.getUrl().toString());
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest p) {
                if (!resumed || !APP.equals(p.getOrigin().toString()) || p.getResources().length != 1 ||
                    !PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(p.getResources()[0]) || request != null) {
                    p.deny();
                    return;
                }
                if (hasCamera()) p.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                else {
                    request = p;
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, 1);
                }
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest p) {
                if (request == p) request = null;
            }
        });
        view.addJavascriptInterface(new Bridge(), "GazeCoreAndroid");
        IntentFilter filter = new IntentFilter(BubbleService.STOPPED);
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            registerReceiver(stopped, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(stopped, filter, getPackageName() + ".INTERNAL", null);
        }
        view.loadUrl(APP);
    }
    private boolean hasCamera() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }
    @Override public void onRequestPermissionsResult(int id, String[] names, int[] results) {
        super.onRequestPermissionsResult(id, names, results);
        if (request == null || id != 1) return;
        if (hasCamera()) request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else request.deny();
        request = null;
    }
    private void notifyPage(String event) {
        view.evaluateJavascript("window.dispatchEvent(new Event('" + event + "'))", null);
    }
    private void enable() {
        if (!resumed || !hasCamera() || !Settings.canDrawOverlays(this)) {
            notifyPage("gaze-overlay-denied");
            return;
        }
        try {
            startForegroundService(new Intent(this, BubbleService.class));
            active = true;
        } catch (RuntimeException e) { notifyPage("gaze-overlay-denied"); }
    }
    private void stopBubble() {
        active = false;
        awaitingOverlay = false;
        stopService(new Intent(this, BubbleService.class));
    }
    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        view.onResume();
        if (awaitingOverlay) {
            awaitingOverlay = false;
            if (permissionOnly) {
                permissionOnly = false;
                notifyPage(Settings.canDrawOverlays(this) ? "gaze-overlay-permitted" : "gaze-overlay-denied");
            } else enable();
        }
    }
    @Override protected void onPause() {
        resumed = false;
        if (!active) view.onPause();
        super.onPause();
    }
    @Override protected void onStop() {
        if (!active && !awaitingOverlay) notifyPage("gaze-stop");
        super.onStop();
    }
    @Override protected void onDestroy() {
        unregisterReceiver(stopped);
        stopBubble();
        view.removeCallbacks(tick);
        view.removeJavascriptInterface("GazeCoreAndroid");
        view.destroy();
        super.onDestroy();
    }
    private final class Bridge {
        @JavascriptInterface public void postMessage(String message) {
            if (message.length() > 512) return;
            try {
                JSONObject data = new JSONObject(message);
                runOnUiThread(() -> {
                    if (isDestroyed() || !APP.equals(view.getUrl())) return;
                    switch(data.optString("type")) {
                        case "google":
                            String code = data.optString("code");
                            if (resumed && code.matches("[A-Z0-9]{8}"))
                                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(SITE + code)));
                            break;
                        case "frame":
                            view.removeCallbacks(tick);
                            view.postDelayed(tick, 33);
                            break;
                        case "permission":
                        case "overlay":
                            if (!resumed) return;
                            permissionOnly = "permission".equals(data.optString("type"));
                            if (Settings.canDrawOverlays(MainActivity.this)) {
                                if (permissionOnly) notifyPage("gaze-overlay-permitted");
                                else enable();
                            } else {
                                awaitingOverlay = true;
                                startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())));
                            }
                            break;
                        case "stop": stopBubble(); break;
                        case "sample":
                            if (active) BubbleService.showSample(data.optJSONArray("point"), data.optJSONObject("size"));
                            break;
                    }
                });
            } catch (JSONException ignored) {}
        }
    }
}
