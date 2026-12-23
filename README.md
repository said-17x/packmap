# packmap

See your whole team on one map with no internet. Positions and markers go from phone to phone, over Bluetooth, Wi-Fi or whatever bit of internet one of them has.

**[Open it in a browser](https://said-17x.github.io/packmap/)** or get the **[Android app](https://github.com/said-17x/packmap/releases)**, which also works with no signal at all.

![packmap showing two people and three markers on a saved map of Beira, Mozambique](docs/preview.png)

For search parties, hikes, events, field work, or a neighbourhood after a storm. No account, and no server that knows where you are.

## Which way works when

| You have | Android app | Browser, also on iPhone |
|---|---|---|
| Nothing: no Wi-Fi, no mobile data | yes, over Bluetooth, hopping from phone to phone | only by showing each other a QR code |
| Internet on some phones | yes, and phones with internet pass news on to those without | those with internet see each other |
| One shared Wi-Fi or hotspot, no internet | yes | yes, after scanning two codes |

An iPhone cannot do the first row because Apple does not let web pages use Bluetooth this way, and there is no iPhone app yet.

## Use it

1. **Before you go, with internet:** open packmap on each phone. Zoom to your area and press **Maps**, then **Save what the map shows now** (up to 12 km wide).
2. Press **Team**, then **Invite**. The others scan the code once, with their camera or with **Scan a code** in the app.
3. Press **Find me**. That is all. Phones find each other again by themselves after any break.

Tap a person or marker for the distance, direction and military grid reference (MGRS). **Tell the team I need help** sounds an alarm on every phone it reaches.

Under **Other ways to share** you can connect two phones over one Wi-Fi, which also passes saved maps on, or show your whole map as one QR code.

## Know the limits

- **Bluetooth reaches tens of metres, not kilometres.** Expect very roughly 30 to 100 metres in the open and less through walls, bodies and forest. We have not measured it. News travels further when others are in between, or when someone walks from one group to the other. For kilometres without any signal you need radios such as [Meshtastic](https://meshtastic.org).
- **The Android app has only been tested on two simulated phones** with Android 14: with every network off, with the screen off, and with a browser on the internet two steps away. It has not been used on real phones yet. Rehearse before you depend on it.
- Beyond reach you see each person's last known place and how old it is.
- The app goes on with the screen off. Some brands stop apps to save battery, so allow packmap to run in the background if it goes quiet. In a browser, keep the page open and the screen on.
- **Everyone with the invitation is trusted.** They see the team and can remove a marker for everyone. If a code gets into the wrong hands, start a new team: **Leave this team**, then **Invite**.
- Saved maps do not travel over Bluetooth or the internet. Save the area on each phone, or pass it on over Wi-Fi.

## Privacy

The invitation holds the team's key. Everything sent over Bluetooth or the internet is locked with it (AES-256-GCM), and the key itself is never sent to a server.

- **Internet:** locked parcels go through three free public [Nostr](https://nostr.com) relays, which are asked to drop them after three days. A relay sees your internet address, the size and the time of a parcel, and which parcels belong to one team. It cannot see who or where you are. Turn this off under **Team**.
- **Bluetooth:** anyone near can notice that a phone runs packmap. The call signs change every hour, so that a phone is hard to follow by them.
- **Wi-Fi:** direct and encrypted (WebRTC).
- While you are online, the background map comes from OpenStreetMap, whose servers see which area you look at. Saving a map asks an Overpass server for that area.

**Erase everything on this phone** does what it says. It does not reach copies that others already have.

## How it works

- [`docs/state.js`](docs/state.js): every phone has a full copy. The newest version of each item wins, so copies agree whatever order news arrives in. Everything received is checked first.
- [`docs/secret.js`](docs/secret.js): makes the lock, the meeting place on the relays and the Bluetooth call signs from the team's key.
- [`docs/relay.js`](docs/relay.js): sends locked parcels through public relays, at most every 15 seconds, or 4 when it is urgent.
- [`android/`](android): shows the same page as the website and adds a Bluetooth radio ([`Radio.java`](android/src/io/github/said17x/packmap/Radio.java)). Phones keep calling out a short fingerprint of all they know. When two differ, they connect, swap everything, and part. No Gradle and no libraries.
- [`docs/link.js`](docs/link.js): sets up WebRTC with two QR codes and no server, by sending only the parts of the connection description that matter.
- [`docs/streets.js`](docs/streets.js): fetches streets, water and useful places, stores a city in under 100 KB, and draws it.
- [`docs/places.js`](docs/places.js): distances, directions and MGRS.

## Run it yourself

```
npm install
npm start
```

`npm test` checks the logic. `npm run test:browser` connects up to three separate browsers to each other, with a pretend relay and a pretend radio.

The Android app: set `JAVA_HOME` (Java 17 or newer) and `ANDROID_HOME` (with `build-tools;35.0.0` and `platforms;android-35`), then `node android/build.mjs`.

## Licence

MIT. Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Uses [Leaflet](https://leafletjs.com) (BSD-2), [jsQR](https://github.com/cozmo/jsQR) (Apache 2.0), [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT) and [noble-secp256k1](https://github.com/paulmillr/noble-secp256k1) (MIT).
