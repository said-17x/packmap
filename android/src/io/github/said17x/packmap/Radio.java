package io.github.said17x.packmap;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattServer;
import android.bluetooth.BluetoothGattServerCallback;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertisingSet;
import android.bluetooth.le.AdvertisingSetCallback;
import android.bluetooth.le.AdvertisingSetParameters;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Passes locked parcels from phone to phone over Bluetooth Low Energy.
 *
 * Every phone keeps calling out 10 bytes: which team (4, changes hourly), which phone (2, changes hourly) and a fingerprint of all it knows (4).
 * A phone that hears a team mate with a different fingerprint connects, both hand over everything they know, and they part again.
 * Whoever learned something new has a new fingerprint, so the next phone along comes and gets it. That is how news travels further than one radio reaches.
 *
 * Everything here runs on the main thread.
 */
@SuppressLint("MissingPermission") // Main only starts it when it is allowed
final class Radio {
    interface Listener { void got(byte[] parcel); void state(int near, String problem); }

    private static final UUID SERVICE = UUID.fromString("8f1d0001-6f3a-4c55-9d0e-7061636b6d70");
    private static final UUID GIVE = UUID.fromString("8f1d0002-6f3a-4c55-9d0e-7061636b6d70"), TAKE = UUID.fromString("8f1d0003-6f3a-4c55-9d0e-7061636b6d70");
    private static final int BIGGEST = 64000, FIRST = 1, LAST = 2;
    private static final long PAUSE = 10000, URGENT_PAUSE = 3000, TOO_LONG = 15000, GONE = 45000, RESCAN = 20 * 60000;

    /** Another phone of the team that is in range. */
    private static final class Peer { BluetoothDevice device; int id, digest, fails; long seen, met = -PAUSE, differs; }

    private final Context context;
    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<Integer, Peer> peers = new HashMap<>();
    private final Map<String, ByteArrayOutputStream> incoming = new HashMap<>();
    private final Map<String, Reader> outgoing = new HashMap<>();
    private final Map<String, Integer> packet = new HashMap<>();
    private byte[][] signs = new byte[0][];
    private byte[] parcel;
    private int digest, me;
    private boolean wanted, running;
    private long urgentAt = -PAUSE, scanning;
    private String problem = "";
    private BluetoothAdapter adapter;
    private BluetoothLeAdvertiser advertiser;
    private AdvertisingSet calling;
    private BluetoothLeScanner scanner;
    private BluetoothGattServer server;
    private Visit visit;

    Radio(Context context, Listener listener) { this.context = context; this.listener = listener; }

    /* ---------- told by the page ---------- */

    void setSigns(String[] texts, int tag) {
        byte[][] next = new byte[texts.length][4];
        for (int i = 0; i < texts.length; i++) for (int j = 0; j < 4; j++) next[i][j] = (byte) Integer.parseInt(texts[i].substring(j * 2, j * 2 + 2), 16);
        if (Arrays.deepEquals(next, signs)) return;
        signs = next;
        me = tag; // changes together with the call sign, so that nobody can follow this phone by it
        peers.clear();
        if (running) { call(); scan(); }
    }
    void setParcel(byte[] bytes, int fingerprint, boolean urgent) {
        parcel = bytes;
        digest = fingerprint;
        if (urgent) urgentAt = now();
        if (running) { call(); look(); }
    }

    /* ---------- on and off ---------- */

    private final BroadcastReceiver switched = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent intent) {
            int state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, 0);
            if (state == BluetoothAdapter.STATE_ON) open(); else if (state == BluetoothAdapter.STATE_TURNING_OFF || state == BluetoothAdapter.STATE_OFF) { close(); report("Bluetooth is off."); }
        }
    };
    void start() {
        if (wanted) { if (!running) open(); return; }
        wanted = true;
        context.registerReceiver(switched, new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED));
        open();
        main.post(tick);
    }
    void stop() {
        if (!wanted) return;
        wanted = false;
        context.unregisterReceiver(switched);
        main.removeCallbacks(tick);
        close();
    }
    private void open() {
        if (running || !wanted) return;
        BluetoothManager manager = context.getSystemService(BluetoothManager.class);
        adapter = manager == null ? null : manager.getAdapter();
        if (adapter == null || !context.getPackageManager().hasSystemFeature("android.hardware.bluetooth_le")) { report("This phone has no Bluetooth that packmap can use."); return; }
        if (!adapter.isEnabled()) { report("Bluetooth is off."); return; }
        running = true;
        server = manager.openGattServer(context, visitors);
        if (server != null) {
            BluetoothGattService service = new BluetoothGattService(SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY);
            service.addCharacteristic(new BluetoothGattCharacteristic(GIVE, BluetoothGattCharacteristic.PROPERTY_WRITE, BluetoothGattCharacteristic.PERMISSION_WRITE));
            service.addCharacteristic(new BluetoothGattCharacteristic(TAKE, BluetoothGattCharacteristic.PROPERTY_READ, BluetoothGattCharacteristic.PERMISSION_READ));
            server.addService(service);
        }
        report("");
        call();
        scan();
    }
    private void close() {
        if (!running) return;
        running = false;
        if (visit != null) visit.end(false);
        try { if (scanner != null) scanner.stopScan(heard); } catch (RuntimeException alreadyOff) { /* fine */ }
        try { if (advertiser != null) advertiser.stopAdvertisingSet(called); } catch (RuntimeException alreadyOff) { /* fine */ }
        try { if (server != null) server.close(); } catch (RuntimeException alreadyOff) { /* fine */ }
        scanner = null;
        advertiser = null;
        calling = null;
        server = null;
        peers.clear();
        incoming.clear();
        outgoing.clear();
        packet.clear();
    }
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            long now = now();
            if (running) {
                if (peers.values().removeIf((p) -> now - p.seen > GONE)) report(problem);
                if (now - scanning > RESCAN) scan(); // Android quietly stops listening properly after half an hour
                look();
            }
            main.postDelayed(this, 1000);
        }
    };
    private int told = -1;
    private String toldProblem;
    private void report(String text) {
        problem = text;
        if (peers.size() == told && text.equals(toldProblem)) return;
        listener.state(told = peers.size(), toldProblem = text);
    }
    private static long now() { return SystemClock.elapsedRealtime(); }

    /* ---------- calling out and listening ---------- */

    private AdvertiseData words() {
        byte[] data = ByteBuffer.allocate(10).put(signs[0]).putShort((short) me).putInt(digest).array();
        return new AdvertiseData.Builder().addServiceData(new ParcelUuid(SERVICE), data).build();
    }
    private void call() {
        if (signs.length == 0 || parcel == null) return;
        if (calling != null) { calling.setAdvertisingData(words()); return; }
        if (advertiser != null) return; // on its way
        advertiser = adapter.getBluetoothLeAdvertiser();
        if (advertiser == null) return; // some phones can listen but not call. They still go and visit others.
        advertiser.startAdvertisingSet(new AdvertisingSetParameters.Builder().setLegacyMode(true).setConnectable(true).setScannable(true)
            .setInterval(AdvertisingSetParameters.INTERVAL_MEDIUM).setTxPowerLevel(AdvertisingSetParameters.TX_POWER_HIGH).build(), words(), null, null, null, called, main);
    }
    private final AdvertisingSetCallback called = new AdvertisingSetCallback() {
        @Override public void onAdvertisingSetStarted(AdvertisingSet set, int power, int status) {
            if (!running) return;
            if (status == ADVERTISE_SUCCESS) { calling = set; call(); } else main.postDelayed(() -> { advertiser = null; if (running) call(); }, 10000);
        }
    };
    private void scan() {
        if (signs.length == 0) return;
        try { if (scanner != null) scanner.stopScan(heard); } catch (RuntimeException alreadyOff) { /* fine */ }
        scanner = adapter.getBluetoothLeScanner();
        if (scanner == null) return;
        List<ScanFilter> ours = new ArrayList<>(); // without a filter, Android stops listening when the screen is off
        byte[] all = {-1, -1, -1, -1};
        for (byte[] sign : signs) ours.add(new ScanFilter.Builder().setServiceData(new ParcelUuid(SERVICE), sign, all).build());
        scanner.startScan(ours, new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_BALANCED).build(), heard);
        scanning = now();
    }
    private final ScanCallback heard = new ScanCallback() {
        @Override public void onScanResult(int type, ScanResult result) {
            byte[] data = !running || result.getScanRecord() == null ? null : result.getScanRecord().getServiceData(new ParcelUuid(SERVICE));
            if (data == null || data.length != 10) return;
            ByteBuffer words = ByteBuffer.wrap(data, 4, 6);
            int id = words.getShort() & 0xffff;
            if (id == me) return;
            Peer peer = peers.get(id);
            if (peer == null) { if (peers.size() >= 200) return; peers.put(id, peer = new Peer()); peer.id = id; report(problem); }
            peer.device = result.getDevice();
            peer.digest = words.getInt();
            peer.seen = now();
            look();
        }
        @Override public void onScanFailed(int error) { if (error != SCAN_FAILED_ALREADY_STARTED) scanning = now() - RESCAN + 30000; } // try again in half a minute
    };

    /** Visits the team mate that has waited longest, if one has something else to tell. */
    private void look() {
        if (!running || visit != null || parcel == null) return;
        long now = now();
        Peer next = null;
        for (Peer p : peers.values()) {
            if (p.digest == digest) { p.differs = 0; continue; }
            if (p.differs == 0) p.differs = now;
            boolean urgent = urgentAt > p.met && now - urgentAt < 60000;
            long wait = (urgent ? URGENT_PAUSE : PAUSE) * (1 + Math.min(p.fails, 5));
            // One of the two goes. If that one does not come, because it cannot hear this phone, the other goes after all.
            boolean mine = urgent || me > p.id || now - p.differs > PAUSE;
            if (mine && now - p.seen < TOO_LONG && now - p.met > wait && (next == null || p.met < next.met)) next = p;
        }
        if (next != null) (visit = new Visit(next)).begin();
    }

    /** Cuts a parcel into packets. The first byte says whether a packet is the first or the last. */
    private static final class Reader {
        final byte[] data;
        int at;
        Reader(byte[] data) { this.data = data; }
        boolean done() { return at >= data.length; }
        byte[] next(int most) {
            int size = Math.min(most - 1, data.length - at), flags = (at == 0 ? FIRST : 0) | (at + size >= data.length ? LAST : 0);
            byte[] out = new byte[size + 1];
            out[0] = (byte) flags;
            System.arraycopy(data, at, out, 1, size);
            at += size;
            return out;
        }
    }

    /* ---------- going to another phone ---------- */

    private final class Visit extends BluetoothGattCallback {
        final Peer peer;
        final Reader give = new Reader(ByteBuffer.allocate(parcel.length + 2).putShort((short) me).put(parcel).array());
        final ByteArrayOutputStream taken = new ByteArrayOutputStream();
        final Runnable tooLong = () -> end(false);
        BluetoothGatt gatt;
        BluetoothGattService there;
        int most = 20;
        boolean over;

        Visit(Peer peer) { this.peer = peer; }
        void begin() {
            peer.met = now();
            main.postDelayed(tooLong, TOO_LONG);
            gatt = peer.device.connectGatt(context, false, this, BluetoothDevice.TRANSPORT_LE, BluetoothDevice.PHY_LE_1M_MASK, main);
            if (gatt == null) end(false);
        }
        void end(boolean well) {
            if (over) return;
            over = true;
            main.removeCallbacks(tooLong);
            peer.fails = well ? 0 : peer.fails + 1;
            peer.met = now();
            if (gatt != null) { try { gatt.disconnect(); gatt.close(); } catch (RuntimeException alreadyOff) { /* fine */ } }
            visit = null;
            if (well) listener.got(taken.toByteArray());
        }
        @Override public void onConnectionStateChange(BluetoothGatt g, int status, int state) {
            if (over) return;
            if (state != BluetoothProfile.STATE_CONNECTED || status != BluetoothGatt.GATT_SUCCESS) { end(false); return; }
            g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH);
            if (!g.requestMtu(517)) g.discoverServices();
        }
        @Override public void onMtuChanged(BluetoothGatt g, int size, int status) {
            if (over || there != null) return;
            if (status == BluetoothGatt.GATT_SUCCESS) most = Math.min(size - 3, 500);
            if (!g.discoverServices()) end(false);
        }
        @Override public void onServicesDiscovered(BluetoothGatt g, int status) {
            if (over || there != null) return;
            there = g.getService(SERVICE);
            if (there == null || there.getCharacteristic(GIVE) == null || there.getCharacteristic(TAKE) == null) end(false); else write();
        }
        @SuppressWarnings("deprecation")
        void write() {
            BluetoothGattCharacteristic c = there.getCharacteristic(GIVE);
            c.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
            c.setValue(give.next(most));
            if (!gatt.writeCharacteristic(c)) end(false);
        }
        @Override public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            if (over) return;
            if (status != BluetoothGatt.GATT_SUCCESS) end(false);
            else if (!give.done()) write();
            else if (!g.readCharacteristic(there.getCharacteristic(TAKE))) end(false);
        }
        @SuppressWarnings("deprecation")
        @Override public void onCharacteristicRead(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            byte[] part = c.getValue();
            if (over) return;
            if (status != BluetoothGatt.GATT_SUCCESS || part == null || part.length < 2 || taken.size() + part.length > BIGGEST || (taken.size() == 0) != ((part[0] & FIRST) != 0)) { end(false); return; }
            taken.write(part, 1, part.length - 1);
            if ((part[0] & LAST) != 0) end(true); else if (!g.readCharacteristic(c)) end(false);
        }
    }

    /* ---------- other phones coming here ---------- */

    private final BluetoothGattServerCallback visitors = new BluetoothGattServerCallback() {
        @Override public void onConnectionStateChange(BluetoothDevice device, int status, int state) {
            if (state == BluetoothProfile.STATE_DISCONNECTED) main.post(() -> { incoming.remove(device.getAddress()); outgoing.remove(device.getAddress()); packet.remove(device.getAddress()); });
        }
        @Override public void onMtuChanged(BluetoothDevice device, int size) { main.post(() -> packet.put(device.getAddress(), Math.min(size - 3, 500))); }

        @Override public void onCharacteristicWriteRequest(BluetoothDevice device, int request, BluetoothGattCharacteristic c, boolean prepared, boolean answer, int offset, byte[] value) {
            main.post(() -> {
                boolean good = !prepared && offset == 0 && value != null && value.length > 1 && GIVE.equals(c.getUuid()) && take(device.getAddress(), value);
                if (answer && server != null) server.sendResponse(device, request, good ? BluetoothGatt.GATT_SUCCESS : BluetoothGatt.GATT_FAILURE, 0, null);
            });
        }
        @Override public void onCharacteristicReadRequest(BluetoothDevice device, int request, int offset, BluetoothGattCharacteristic c) {
            main.post(() -> {
                if (server == null) return;
                String who = device.getAddress();
                if (offset != 0 || parcel == null || !TAKE.equals(c.getUuid())) { server.sendResponse(device, request, BluetoothGatt.GATT_FAILURE, 0, null); return; }
                Reader reader = outgoing.get(who);
                if (reader == null) outgoing.put(who, reader = new Reader(parcel));
                // One less than fits, because Android asks for more when a packet is completely full
                server.sendResponse(device, request, BluetoothGatt.GATT_SUCCESS, 0, reader.next(packet.getOrDefault(who, 20) - 1));
                if (reader.done()) outgoing.remove(who);
            });
        }
    };
    private boolean take(String who, byte[] value) {
        if ((value[0] & FIRST) != 0) { if (incoming.size() >= 20) incoming.clear(); incoming.put(who, new ByteArrayOutputStream()); outgoing.remove(who); }
        ByteArrayOutputStream so_far = incoming.get(who);
        if (so_far == null || so_far.size() + value.length > BIGGEST) { incoming.remove(who); return false; }
        so_far.write(value, 1, value.length - 1);
        if ((value[0] & LAST) == 0) return true;
        incoming.remove(who);
        byte[] all = so_far.toByteArray();
        if (all.length < 3) return false;
        Peer peer = peers.get(ByteBuffer.wrap(all).getShort() & 0xffff);
        if (peer != null) { peer.met = now(); peer.fails = 0; }
        listener.got(Arrays.copyOfRange(all, 2, all.length));
        return true;
    }
}
