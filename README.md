# packmap

See your whole team on one map with no internet. Positions, markers and a saved street map go straight from phone to phone.

**[Open it](https://said-17x.github.io/packmap/)**

![packmap showing two people and three markers on a saved map of Beira, Mozambique](docs/preview.png)

For search parties, hikes, events, field work, or a neighbourhood after a storm. It runs in the browser, so there is nothing to install, no account and no server that knows where you are.

## Use it

1. **Before you go, with internet:** open packmap on each phone. On one phone, zoom to your area and press **Maps**, then **Save what the map shows now** (up to 12 km wide).
2. **Out there:** put the phones on one Wi-Fi. A phone's hotspot is enough, even with no mobile signal.
3. Press **Team**, then **Invite**. The other phone scans the code and shows one back. Scan that, and you are connected. It gets your saved map too.
4. Anyone connected can invite the next person. Phones pass news along, so not everyone has to be connected to everyone.

Tap a person or marker for the distance, direction and military grid reference (MGRS). **Tell the team I need help** sounds an alarm on every connected phone.

No shared Wi-Fi? **Show my copy** puts your people and markers in one QR code for others to scan.

## Know the limits

- **Range is the range of your Wi-Fi**, often 30 to 100 metres from a phone hotspot. A travel router or an outdoor access point reaches much further. Beyond that you see each person's last known place and how old it is.
- **After a long break in the connection you have to scan again.** Nothing is lost, and both sides catch up when you do.
- **Keep the page open and the screen on.** Browsers stop GPS in the background. packmap keeps the screen on, which uses battery.
- **Everyone on the team is trusted.** Any member can remove a marker for everyone.
- Some public Wi-Fi networks stop phones from talking to each other. Use a hotspot instead.
- It has been tested between browsers on one computer, not yet with a real team outdoors. Rehearse before you depend on it.

## Privacy

Connections are direct and encrypted (WebRTC), and the QR codes carry the keys, so nobody in between can listen in. Your position goes only to phones you connect to, and on to phones they connect to. While you are online, the background map comes from OpenStreetMap, whose servers see which area you look at, and saving a map asks an Overpass server for that area. **Erase everything on this phone** does what it says.

## How it works

- [`docs/state.js`](docs/state.js): every phone has a full copy. The newest version of each item wins, so copies agree whatever order news arrives in. Everything received is checked first.
- [`docs/link.js`](docs/link.js): sets up WebRTC with two QR codes and no server, by sending only the parts of the connection description that matter.
- [`docs/streets.js`](docs/streets.js): fetches streets, water and useful places, stores a city in under 100 KB, and draws it.
- [`docs/places.js`](docs/places.js): distances, directions and MGRS.

## Run it yourself

```
npm install
npm start
```

`npm test` checks the logic. `npm run test:browser` connects up to three separate browsers to each other.

## Licence

MIT. Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Uses [Leaflet](https://leafletjs.com) (BSD-2), [jsQR](https://github.com/cozmo/jsQR) (Apache 2.0) and [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT).
