# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`iobroker.firetv` is an ioBroker adapter that controls Amazon Fire TV / Fire TV Stick devices over the **Android Debug Bridge (adb)**: power on/off, key events, text input, starting/stopping apps, reboot, arbitrary shell commands. It talks to the local adb server (`127.0.0.1:5037`) via the npm package `adbkit` 2.x; the adb executable itself must be installed on the host (`native.adbPath`). Fire TVs are found in the network via mDNS (`mdns-discovery`, service `_amzn-wplay._tcp.local`).

TypeScript (CommonJS output). Sources live in `src/`, the published/runnable code is the compiled `build/` (`package.json` `main` is `build/main.js`). `build/` is gitignored — always run the build before starting the adapter or the integration tests.

## Commands

```bash
npm run build                             # build:backend + tsx tasks.ts (web component, io-package sync)
npm run build:backend                     # tsc -p tsconfig.build.json  -> build/
npm run build:wc                          # the web component alone -> admin/webcomponents/
npm run watch                             # backend in watch mode
npm run check                             # type check: backend, tasks.ts, web component (noEmit)
npm run lint                              # eslint (@iobroker/eslint-config, flat config) incl. src-webcomponents
npx eslint -c eslint.config.mjs --fix .   # autofix + prettier formatting

npm run test:package                      # validates package.json / io-package.json / admin JSON (fast)
npm run test:integration                  # starts a real js-controller + adapter instance
npx mocha test/integrationAdapter --exit --grep "pressed key"   # single test
npm run translate                         # translate-adapter, base admin/i18n/en.json
npm run release-patch                     # @alcalzone/release-script, moves README changelog into io-package news
```

`tasks.ts` (run by `tsx`, single steps `npm run 0-clean` … `3-sync`) builds `src-webcomponents/` with Vite, copies module and manifest to `admin/webcomponents/` (gitignored) and runs `iob-web-components sync-io-package`, which rewrites `common.webComponents` in `io-package.json` from the manifest. Commit `io-package.json` when that list changes.

There is deliberately **no `prepare` script** — `npm ci`/`npm install` does not build. Run `npm run build` yourself after a fresh checkout and before starting the adapter or the tests. Because `build/` is neither committed nor built on install, `common.nogit` is `true` in `io-package.json`: the adapter can only be installed from npm, not from GitHub. The integration test requires that **no** js-controller is running on the machine, otherwise it aborts with "JS-Controller is already running!". It configures a non-existing device (`192.0.2.1`) and checks the created objects, `info.connection`, `getDevices`, the answers of the device manager (`dm:instanceInfo`, `dm:loadDevices`, `dm:deviceDetails`) and the reset of a pressed key; no adb or Fire TV is needed.

## Architecture

### Layout

| Path | Content |
| --- | --- |
| `src/main.ts` | `FireTvAdapter extends utils.Adapter`: config normalization, discovery, USB devices, device tracker, routing of `stateChange` |
| `src/lib/fireTv.ts` | `FireTv` — one device: its objects, its own adb client, the commands |
| `src/lib/deviceManagement.ts` | `FireTvDeviceManagement` (`@iobroker/dm-utils`): device cards, controls, actions, details |
| `src/lib/dmTexts.ts` | the texts of the device manager in 11 languages |
| `src/lib/stateDefinitions.ts` | the states created per device (`STATE_DEFINITIONS`), `KEY_CODES`, object builders |
| `src/lib/utils.ts` | `normalizedName`, adb path lookup, key sequence helpers, `KNOWN_APP_PATHS` |
| `src/lib/types.ts` | `FireTvDeviceConfig` (a row of `native.devices`), `FireTvStateDefinition` |
| `src/lib/adapter-config.d.ts` | augments `ioBroker.AdapterConfig` |
| `src/types/*.d.ts` | hand-written typings for `adbkit` and `mdns-discovery` (both ship none) |
| `src-webcomponents/` | the web component `<iob-firetv-remote>` (plain DOM, Vite), see below |
| `tasks.ts` | build of the web component (`@iobroker/build-tools`) |
| `admin/jsonConfig.json` | the configuration dialog |

`src/lib/adapter-config.d.ts` is hand-maintained and must be kept in sync with `native` in `io-package.json` (`adbPath`, `devices`) **and** with `admin/jsonConfig.json` — nothing generates it.

### Objects

Per configured and enabled device: device `<normalized ip>` (`192.168.1.5` → `192_168_1_5`, see `normalizedName()`), the states of `STATE_DEFINITIONS` and the channel `keys`. Objects are only created if they do not exist (`setObjectNotExists`), with the initial value acknowledged — existing objects are never updated, so a changed device name in the config is not propagated. `<device>.error` is created on the first adb error.

Device and channel objects carry `common.type: 'string'` and `common.role: 'device'`/`'channel'`. That looks wrong, but it is how the JS version created them; it is kept so new devices look like existing ones.

The instance object `info.connection` (`instanceObjects` in io-package.json) is true while at least one Fire TV is connected (`FireTv.isConnected`: `adb connect` succeeded and `online` is true). Every `FireTv` reports changes through the callback `onConnectionChanged` → `updateConnection()`.

On start, `deleteOrphanedDevices()` deletes every device object (recursively) whose id is not the normalized IP of a configured device (enabled or not).

### Commands (`FireTv.onStateChange`)

`stateChange` with `ack: false` is routed by the id parts `<ns>.<device>.<channel>[.<state>]` to the `FireTv` of `<device>`. For most states the "channel" is the state itself (`startApp`, `shell`, …); for `keys.*` it is `keys` and the key name. `keys.*` and `swapPower` return `true` → `main.ts` resets the state to `false` (ack). `updatePower`/`updateAudio` are confirmed by writing `true` and then `false` (ack).

Values are written with `setStateChangedAsync` (only on change), like the value cache of the old `soef` library did. Shell output with fewer than 10 lines is written line by line into `result`.

Key sequences (`sendKeyCodeArray`, `sendevent`, `sendKeyCode` with a string): items separated by `,` (or blanks if there is no comma). A number is a delay in ms that applies to all following keys until the next number; `"text"` is sent as `input text`; `callback` only writes `callback` into `result`; anything else is resolved by `getKeyValue()` (`ENTER`, `KEYCODE_ENTER`, D-pad names like `LEFT`, or a number).

### Startup (`onReady`)

1. `normalizeConfig()` resolves `adbPath` (file, `<dir>/adb[.exe]`, the default "Minimal ADB and Fastboot" path on Windows, PATH directories containing "adb", finally plain `adb`) and removes devices with duplicate IPs. If anything changed, `native` is written back — **which restarts the instance**.
2. `startAdbServer()` sends one command (`version`) so the adb server is started **once** (up to 3 retries, 2 s apart), and only then goes on. Every adbkit connection starts the server itself when it gets `ECONNREFUSED`; after a host reboot several connections at once started several servers, the losers failed with "ADB server didn't ACK" and the device stayed disconnected (#233).
3. `prepareUsbDevices()` switches USB-connected devices to TCP/IP and connects them over the network.
4. `checkIP()` starts the configured devices one after the other (`createStates()`, then `startClient()`, which waits for the first connect attempt) and then the adb device tracker. Independently, an mDNS discovery (4 s) runs; Fire TVs that are not configured yet are added to `native.devices` (→ restart). With an empty device list nothing is started before that restart — kept from the JS version.

### Reconnect

- A failed `adb connect` is repeated every 30 s (`FireTv.scheduleReconnect()`); the first failure is logged as error, the following ones only as debug.
- A `remove` event of the tracker sets `online` to false and schedules a reconnect: adb does not reconnect a TCP device by itself.
- The tracker is started again 30 s after it ended or could not be started (`restartTracker()`).
- All these timers are adapter timers; `FireTv.close()` and `onUnload` clear them.

### Admin configuration

`admin/jsonConfig.json` (`common.adminUI.config = "json"`). Translations are the flat `admin/i18n/<lang>.json` files, selected by `"i18n": true`; keys are the English texts.

`sendTo` commands handled in `onMessage()`:

- `discoverDevices` — the button "Find devices". Gets the current (unsaved) table as `{ devices }` via `jsonData`, answers `{ native: { devices } }` with the new devices appended (`useNative`), or `{ result: 'Cannot find any new device' }`.
- `discovery` — the command of the old HTML dialog, kept for compatibility: answers a JSON **string** with the found, not yet configured devices.
- `getDevices` — the options of the setting "Fire TV" of the web component (`selectSendTo`): `[{ value: <device id>, label: 'Name (IP)' }]` for every configured device.
- `dm:*` — the device manager; ignored by `onMessage()` and answered by `FireTvDeviceManagement` (dm-utils registers its own message handler).
- everything else: logged as unknown and answered with the message itself.

### Device manager (`src/lib/deviceManagement.ts`)

`common.supportedMessages.deviceManager` plus the instance state `info.deviceManager` (communication with the GUI, `super(adapter, true)`). Created at the start of `onReady`. It gets the adapter through the small interface `FireTvService` (`deviceManagerService()` in `main.ts`).

- Devices are the rows of `native.devices`, enabled or not; the id is the normalized IP (the id of the device object). Status `connection` follows `<device>.online`, the indicator "power" `<device>.on`.
- Controls (enabled devices only) write the states of the device with ack=false, exactly like a script: switch `on`, icon `playPause` (`sendKeyCode` 85; shows `audioPlaying`, which is not polled, so `updateAudio` is written 2 s later), buttons rewind/forward (`sendKeyCode` 89/90), back/home (`keys.*`). Icons that dm-gui-components does not know by name are SVG `data:` URLs with `currentColor` (drawn inline).
- Actions: start app (autocomplete of `KNOWN_APP_PATHS`, free text allowed), send text (`inputBefore`), reboot, the reserved `enable`/`disable`, rename (also `extendObject` of the device object, which `createStates()` never updates), delete.
- Instance actions "Find devices" (mDNS, 4 s) and "Add device".
- Everything that changes `native.devices` goes through `changeDevices()`: the changes are collected and written **1 s later** (`CONFIG_CHANGE_DELAY`), so the answer reaches the GUI before the write restarts the instance. Removed devices lose their objects on the next start (`deleteOrphanedDevices()`).
- Details: name, IP, and what `FireTv.logVersions()` read after the connect (`FireTv.info`: model, manufacturer, Android version, API level, adb version) plus the serial.

### Web component (`src-webcomponents/`)

`<iob-firetv-remote>` (`@iobroker/web-components`), listed in `common.webComponents`; module `admin/webcomponents/firetv-remote.js` with its manifest `firetv-remote.json`, served as `/adapter/firetv/webcomponents/` to vis-2, devices, Aura and admin.

- Plain DOM in a shadow root, no framework, so no React from the host and no npm project of its own: Vite, `@iobroker/web-components` and the types are dev dependencies of the adapter. `src-webcomponents/package.json` only says `"type": "module"` (Vite loads its config as ESM). Type checked by `src-webcomponents/tsconfig.json` (DOM lib), linted by the root eslint config.
- The manifest is built in `src/manifest.ts` and written + checked (`checkManifest`) by a plugin in `vite.config.ts`. Settings: `instance` (adapter firetv), `device` (`selectSendTo`, command `getDevices`), `showStatus`. Words of manifest and remote: `src/i18n.ts`, 11 languages.
- Keys write with ack=false: pad and back/home/menu → `keys.*` (OK → `keys.enter`), power → `swapPower`, media and volume → `sendKeyCode` (85/89/90, 24/25/164). The adapter resets `keys.*`/`swapPower` itself. Status line: name of the device object, `online`, `on`, `audioPlaying`; offline dims the keys.
- Layout by container queries only (`--u` = one key; upright, side by side from aspect ratio 1.1). Colors from the theme variables `--iob-*` of the base class, transparent background. In `editMode` nothing is written and `pointer-events: none` lets the host select the element.

### Misc conventions

- Timers: `this.adapter.delay()` / adapter-core timers only, never the globals (auto-cleared on unload). The mDNS library uses its own timer; running discoveries are closed in `onUnload`.
- `onUnload` closes the mDNS sockets, disconnects every device and ends the device tracker. The adb server is **not** killed — it may be shared with other tools, and adbkit starts it on demand.
- Shell output is split at `os.EOL` of the host and the last element is dropped — kept from the JS version.
- `adbkit` 2.11 is unmaintained and pulls in an old `node-forge` (npm audit). `@devicefarmer/adbkit` is the maintained fork but has a different API.

## Release flow

Changelog lives in `README.md` under the `### **WORK IN PROGRESS**` placeholder; `release-script` (config in `.releaseconfig.json`, plugins `iobroker`, `license`, `manual-review`) moves it into `io-package.json` `common.news`. CI (`.github/workflows/test-and-release.yml`) type-checks, lints and runs `test:package` (`ioBroker/testing-action-check`), builds and runs the integration tests on Node 22/24/26 × Linux/Windows/macOS (`testing-action-adapter`, `build: true`), and publishes to npm on version tags (`testing-action-deploy`, `build: true`).
