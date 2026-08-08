package com.chillous.marginal;

import android.app.Activity;
import android.content.Intent;
import android.content.res.AssetManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Marginal — a bullet journal.
 *
 * The interface is a self-contained web app in assets/www. It is served over a
 * virtual https origin rather than file:// so that it gets a real, stable
 * security origin: local storage then persists the way it does in a browser,
 * which is where the journal lives.
 */
public class MainActivity extends Activity {

    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String ASSET_ROOT = "www";
    private static final String START_URL = ORIGIN + "/index.html";

    private static final int REQ_EXPORT = 1001;
    private static final int REQ_IMPORT = 1002;

    private WebView web;
    private String pendingExport;
    private int lastTop, lastBottom, lastKb;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        goEdgeToEdge();

        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setLoadWithOverviewMode(false);
        s.setUseWideViewPort(true);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        // The journal picks its own palette; keep WebView from re-tinting it.
        // The setter only exists from API 33, and calling it below that throws.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            s.setAlgorithmicDarkeningAllowed(false);
        }
        // Honour the system font scale but stop runaway scaling from breaking layout.
        s.setTextZoom(clamp(Math.round(getResources().getConfiguration().fontScale * 100), 85, 130));

        web.setWebViewClient(new AssetClient());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                return true; // swallow; nothing here should reach a user's logcat
            }
        });
        web.addJavascriptInterface(new Bridge(), "Android");

        FrameLayout root = new FrameLayout(this);
        root.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int top, bottom, kb;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets bars =
                        insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
                top = bars.top;
                bottom = bars.bottom;
                kb = Math.max(0, ime.bottom - bars.bottom);
            } else {
                top = insets.getSystemWindowInsetTop();
                bottom = insets.getSystemWindowInsetBottom();
                kb = 0;
            }
            pushInsets(top, bottom, kb);
            return insets;
        });

        // restoreState returns null when there is nothing to restore, which would
        // otherwise leave a blank screen after the process is killed and resumed.
        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) {
            web.loadUrl(START_URL);
        }
    }

    private static int clamp(int v, int lo, int hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }

    private void goEdgeToEdge() {
        Window w = getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            w.setDecorFitsSystemWindows(false);
        } else {
            w.getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
            w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            w.setStatusBarColor(Color.TRANSPARENT);
            w.setNavigationBarColor(Color.TRANSPARENT);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            w.setNavigationBarContrastEnforced(false);
            w.setStatusBarContrastEnforced(false);
        }
    }

    /** Density-independent pixels, because CSS thinks in them and Android does not. */
    private void pushInsets(int topPx, int bottomPx, int kbPx) {
        lastTop = topPx;
        lastBottom = bottomPx;
        lastKb = kbPx;
        float d = getResources().getDisplayMetrics().density;
        String js = String.format(Locale.US,
                "window.__marginalInsets && window.__marginalInsets(%.2f,%.2f,%.2f)",
                topPx / d, bottomPx / d, kbPx / d);
        web.evaluateJavascript(js, null);
    }

    /** Dark glyphs in the system bars when the journal is on light paper. */
    private void applyBarIcons(final boolean lightBackground) {
        runOnUiThread(() -> {
            View decor = getWindow().getDecorView();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                WindowInsetsController c = decor.getWindowInsetsController();
                if (c != null) {
                    int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    c.setSystemBarsAppearance(lightBackground ? mask : 0, mask);
                }
            } else {
                int flags = decor.getSystemUiVisibility();
                if (lightBackground) {
                    flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    }
                } else {
                    flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    }
                }
                decor.setSystemUiVisibility(flags);
            }
        });
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        // Let the page re-resolve "system" theme without a reload losing scroll position.
        web.evaluateJavascript("window.__marginalSystemTheme && window.__marginalSystemTheme()", null);
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    @Override
    public void onBackPressed() {
        // The page owns navigation: it closes sheets, then overlays, then tabs.
        // It answers "false" only when there is nothing left to unwind.
        web.evaluateJavascript("window.__marginalBack ? window.__marginalBack() : false", value -> {
            if (!"true".equals(value)) {
                finish();
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (resultCode != RESULT_OK || data == null || data.getData() == null) {
            pendingExport = null;
            return;
        }
        Uri uri = data.getData();
        if (requestCode == REQ_EXPORT && pendingExport != null) {
            String payload = pendingExport;
            pendingExport = null;
            try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                if (out != null) {
                    out.write(payload.getBytes(StandardCharsets.UTF_8));
                    out.flush();
                    toastInPage("Journal exported");
                }
            } catch (IOException e) {
                toastInPage("Could not write that file");
            }
        } else if (requestCode == REQ_IMPORT) {
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[8192];
                int n;
                while (in != null && (n = in.read(chunk)) > 0) {
                    buf.write(chunk, 0, n);
                }
                String text = new String(buf.toByteArray(), StandardCharsets.UTF_8);
                web.evaluateJavascript(
                        "window.__marginalImport(" + JSONObject.quote(text) + ")", null);
            } catch (IOException e) {
                toastInPage("Could not read that file");
            }
        }
    }

    private void toastInPage(String message) {
        web.evaluateJavascript(
                "window.__marginalToast && window.__marginalToast(" + JSONObject.quote(message) + ")", null);
    }

    /** Serves assets/www over a virtual https origin. */
    private class AssetClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (!ORIGIN.equals(url.getScheme() + "://" + url.getAuthority())) {
                return null;
            }
            if (!"GET".equalsIgnoreCase(request.getMethod())) {
                return null;
            }
            String path = url.getPath();
            if (path == null || path.contains("..")) {
                return deny();
            }
            if (path.equals("/") || path.isEmpty()) {
                path = "/index.html";
            }
            String assetPath = ASSET_ROOT + path;
            try {
                AssetManager assets = getAssets();
                InputStream in = assets.open(assetPath);
                String mime = mimeFor(path);
                String encoding = mime.startsWith("text/") || mime.endsWith("javascript")
                        || mime.endsWith("json") || mime.endsWith("+xml") ? "UTF-8" : null;
                WebResourceResponse res = new WebResourceResponse(mime, encoding, in);
                java.util.Map<String, String> headers = new java.util.HashMap<>();
                headers.put("Cache-Control", "no-store");
                res.setResponseHeaders(headers);
                return res;
            } catch (IOException e) {
                return deny();
            }
        }

        private WebResourceResponse deny() {
            return new WebResourceResponse("text/plain", "UTF-8",
                    new ByteArrayInputStream("not found".getBytes(StandardCharsets.UTF_8)));
        }

        private String mimeFor(String path) {
            int dot = path.lastIndexOf('.');
            String ext = dot < 0 ? "" : path.substring(dot + 1).toLowerCase(Locale.US);
            switch (ext) {
                case "html": return "text/html";
                case "css": return "text/css";
                case "js": return "text/javascript";
                case "json": return "application/json";
                case "svg": return "image/svg+xml";
                case "woff2": return "font/woff2";
                default:
                    String guess = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                    return guess != null ? guess : "application/octet-stream";
            }
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            // The first inset callback usually beats the page, so the values are
            // replayed here — otherwise the header would sit under the status bar.
            pushInsets(lastTop, lastBottom, lastKb);
            view.requestApplyInsets();
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (ORIGIN.equals(url.getScheme() + "://" + url.getAuthority())) {
                return false;
            }
            // Nothing in the journal links out, but if it ever does it leaves the app.
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, url));
            } catch (Exception ignored) {
            }
            return true;
        }
    }

    /** The narrow surface the page is allowed to reach the device through. */
    private class Bridge {

        @JavascriptInterface
        public void haptic(final String kind) {
            runOnUiThread(() -> {
                int effect;
                if ("heavy".equals(kind)) {
                    effect = HapticFeedbackConstants.LONG_PRESS;
                } else if ("confirm".equals(kind) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    effect = HapticFeedbackConstants.CONFIRM;
                } else {
                    effect = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                            ? HapticFeedbackConstants.CONTEXT_CLICK
                            : HapticFeedbackConstants.VIRTUAL_KEY;
                }
                web.performHapticFeedback(effect,
                        HapticFeedbackConstants.FLAG_IGNORE_GLOBAL_SETTING);
            });
        }

        @JavascriptInterface
        public void setBarIcons(boolean lightBackground) {
            applyBarIcons(lightBackground);
        }

        @JavascriptInterface
        public void exportJournal(String json) {
            pendingExport = json;
            String name = "marginal-" +
                    new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date()) + ".json";
            Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("application/json");
            i.putExtra(Intent.EXTRA_TITLE, name);
            try {
                startActivityForResult(i, REQ_EXPORT);
            } catch (Exception e) {
                pendingExport = null;
                toastInPage("No app to save files with");
            }
        }

        @JavascriptInterface
        public void importJournal() {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("*/*");
            i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain"});
            try {
                startActivityForResult(i, REQ_IMPORT);
            } catch (Exception e) {
                toastInPage("No app to open files with");
            }
        }

        @JavascriptInterface
        public boolean isAndroid() {
            return true;
        }
    }
}
