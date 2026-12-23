package io.github.said17x.packmap;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/** Shows the same page as the website, from files inside the app, and gives it a Bluetooth radio and a position that go on with the screen off. */
public final class Main extends Activity implements LocationListener, Radio.Listener {
    static final String STOP = "stop";
    private static final String HOST = "appassets.androidplatform.net"; // set aside by Google for pages inside apps, never on the internet
    private WebView page;
    private Radio radio;
    private boolean wantRadio, wantPlace, placing, ready;
    private long lastGps;
    private PermissionRequest camera;

    @SuppressLint("SetJavaScriptEnabled")
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        radio = new Radio(this, this);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        page = new WebView(this);
        page.getSettings().setJavaScriptEnabled(true);
        page.getSettings().setDomStorageEnabled(true);
        page.getSettings().setAllowFileAccess(false);
        page.getSettings().setAllowContentAccess(false);
        page.getSettings().setMediaPlaybackRequiresUserGesture(false);
        page.addJavascriptInterface(new Bridge(), "packmapApp");
        page.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return HOST.equals(request.getUrl().getHost()) ? file(request.getUrl().getPath()) : null;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (HOST.equals(request.getUrl().getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl())); } catch (RuntimeException nothingOpensIt) { /* stay here */ }
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) { ready = false; }
            @Override public void onPageFinished(WebView view, String url) { ready = true; }
        });
        page.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                if (!HOST.equals(request.getOrigin().getHost()) || request.getResources().length != 1 || !PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(request.getResources()[0])) { request.deny(); return; }
                if (has(Manifest.permission.CAMERA)) { request.grant(request.getResources()); return; }
                camera = request;
                requestPermissions(new String[] {Manifest.permission.CAMERA}, 2);
            }
        });
        setContentView(page);
        page.loadUrl("https://" + HOST + "/index.html");
    }

    private WebResourceResponse file(String path) {
        String name = path.equals("/") ? "index.html" : path.substring(1), end = name.substring(name.lastIndexOf('.') + 1);
        String type = end.equals("js") ? "text/javascript" : end.equals("css") ? "text/css" : end.equals("html") ? "text/html" : end.equals("svg") ? "image/svg+xml" : "application/octet-stream";
        try {
            return new WebResourceResponse(type, "utf-8", getAssets().open("www/" + name));
        } catch (IOException missing) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, new ByteArrayInputStream(new byte[0]));
        }
    }

    /** What the page may ask of the app. The page only ever comes from the files in this app. */
    private final class Bridge {
        @JavascriptInterface public void team(String signs, String tag) { runOnUiThread(() -> { radio.setSigns(signs.split(","), Integer.parseInt(tag, 16)); wantRadio = true; begin(true); }); }
        @JavascriptInterface public void parcel(String text, String digest, boolean urgent) {
            byte[] bytes = Base64.decode(text, Base64.DEFAULT);
            runOnUiThread(() -> radio.setParcel(bytes, (int) Long.parseLong(digest, 16), urgent));
        }
        @JavascriptInterface public void off() { runOnUiThread(() -> { wantRadio = false; radio.stop(); keepAlive(); }); }
        @JavascriptInterface public void locate() { runOnUiThread(() -> { wantPlace = true; asked.clear(); begin(true); }); }
        @JavascriptInterface public void fix() { runOnUiThread(Main.this::fix); }
    }

    /* ---------- permissions ---------- */

    private final Set<String> asked = new HashSet<>(); // so that the same question does not come back again and again
    private boolean has(String permission) { return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED; }
    private boolean mayRadio() {
        return Build.VERSION.SDK_INT < 31 ? has(Manifest.permission.ACCESS_FINE_LOCATION)
            : has(Manifest.permission.BLUETOOTH_SCAN) && has(Manifest.permission.BLUETOOTH_ADVERTISE) && has(Manifest.permission.BLUETOOTH_CONNECT);
    }

    /** Starts whatever the page wants and Android allows, and asks once for what is missing. */
    private void begin(boolean ask) {
        List<String> missing = new ArrayList<>();
        if (wantRadio && !mayRadio() && Build.VERSION.SDK_INT >= 31) { missing.add(Manifest.permission.BLUETOOTH_SCAN); missing.add(Manifest.permission.BLUETOOTH_ADVERTISE); missing.add(Manifest.permission.BLUETOOTH_CONNECT); }
        if (!has(Manifest.permission.ACCESS_FINE_LOCATION)) { missing.add(Manifest.permission.ACCESS_FINE_LOCATION); missing.add(Manifest.permission.ACCESS_COARSE_LOCATION); }
        if (Build.VERSION.SDK_INT >= 33 && !has(Manifest.permission.POST_NOTIFICATIONS)) missing.add(Manifest.permission.POST_NOTIFICATIONS);
        missing.removeAll(asked);
        if (ask && !missing.isEmpty()) { asked.addAll(missing); requestPermissions(missing.toArray(new String[0]), 1); return; }
        if (wantRadio) { if (mayRadio()) radio.start(); else state(0, "Bluetooth is not allowed. Allow Nearby devices for packmap in the phone's settings."); }
        if (wantPlace) startPlacing();
        keepAlive();
    }
    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        if (code == 1) begin(false);
        if (code == 2 && camera != null) {
            if (has(Manifest.permission.CAMERA)) camera.grant(camera.getResources()); else camera.deny();
            camera = null;
        }
    }
    private void fix() {
        if (!mayRadio()) startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null)));
        else try { startActivity(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)); } catch (RuntimeException e) { startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS)); }
    }
    private void keepAlive() {
        boolean location = placing, near = wantRadio && mayRadio();
        Intent service = new Intent(this, KeepAlive.class).putExtra(KeepAlive.LOCATION, location).putExtra(KeepAlive.RADIO, near);
        try { if (location || near) startForegroundService(service); else stopService(service); } catch (RuntimeException inBackground) { /* started again when packmap is opened */ }
    }

    /* ---------- position ---------- */

    @SuppressLint("MissingPermission")
    private void startPlacing() {
        if (placing || !(has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION))) return;
        LocationManager places = getSystemService(LocationManager.class);
        for (String from : new String[] {LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
            if (!places.getAllProviders().contains(from)) continue;
            try { places.requestLocationUpdates(from, 3000, 0, this); placing = true; } catch (RuntimeException notAllowed) { /* only a rough position was allowed */ }
        }
    }
    @Override public void onLocationChanged(Location at) {
        long now = SystemClock.elapsedRealtime();
        boolean gps = LocationManager.GPS_PROVIDER.equals(at.getProvider());
        if (gps) lastGps = now; else if (lastGps != 0 && now - lastGps < 20000) return; // satellites know better than masts
        tell(String.format(Locale.ROOT, "place(%.6f,%.6f,%.0f)", at.getLatitude(), at.getLongitude(), at.getAccuracy()));
    }
    @Override public void onProviderEnabled(String name) { }
    @Override public void onProviderDisabled(String name) { }
    @Override public void onStatusChanged(String name, int status, Bundle extras) { }

    /* ---------- news for the page ---------- */

    private void tell(String call) { if (page != null && ready) page.evaluateJavascript("globalThis.packmapRadio?." + call, null); }
    @Override public void got(byte[] parcel) { tell("got('" + Base64.encodeToString(parcel, Base64.NO_WRAP) + "')"); }
    @Override public void state(int near, String problem) { tell("state(" + near + ",'" + problem.replace("'", "\\'") + "')"); }

    @Override protected void onNewIntent(Intent intent) {
        if (!STOP.equals(intent.getAction())) return;
        stopService(new Intent(this, KeepAlive.class));
        finishAndRemoveTask();
    }
    @Override protected void onResume() { super.onResume(); if (wantRadio || wantPlace) begin(false); }
    @Override public void onBackPressed() { moveTaskToBack(true); } // goes on sharing, like the home button
    @Override protected void onDestroy() {
        radio.stop();
        getSystemService(LocationManager.class).removeUpdates(this);
        stopService(new Intent(this, KeepAlive.class));
        page.destroy();
        page = null;
        super.onDestroy();
    }
}
