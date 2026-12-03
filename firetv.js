'use strict';

const soef = require(`${__dirname}/lib/dontBeSoSoef`);
const adb = require('adbkit');
const path = require('node:path');
const os = require('node:os');
const Mdns = require('mdns-discovery');
const adapterName = require('./package.json').name.split('.').pop();

let Client;
try {
    Client = require('./node_modules/adbkit/lib/adb/client');
} catch {
    Client = require('../adbkit/lib/adb/client');
}

soef.extendAll();

Client.prototype.shellEx = function (id, command, cb) {
    //this.parent.shell.call( this, id, command, function (err, stream) {
    this.shell(id, command, function (err, stream) {
        if (err || !stream) {
            return cb & cb(err, 0);
        }
        adb.util.readAll(stream, function (err, output) {
            if (err || !stream) {
                return cb && cb(err);
            }
            const ar = output.toString().split(os.EOL);
            ar.length--;
            for (let i = ar.length - 1; i > Math.max(-1, ar.length - 10); i--) {
                adapter.log.debug(ar[i]);
            }
            cb && cb(0, ar);
        });
    });
};

// Client.prototype.shell1 = function (id, command, cb) {
//     return this.shellEx(id, command, function (err, ar) {
//         cb && cb(err, (ar && ar.length) ? ar[0] : '');
//     });
// };

Client.prototype.getIP = function (id, cb) {
    this.getProperties(id, (err, properties) => {
        let ip;
        if (!err && properties) {
            ip = soef.getProp(properties, 'dhcp.eth0.ipaddress');
            ip = ip || soef.getProp(properties, 'dhcp.wlan0.ipaddress');
            if (ip) {
                return cb && cb(0, ip);
            }
        }
        this.shellEx(id, 'ifconfig wlan0', (err, ar) => {
            if (err || !ar) {
                return cb && cb('');
            }
            ar.forEach(function (line) {
                let a = line.trim().split('  ');
                if (a && a.length) {
                    a = a[0].split(':');
                    if (a && a.length && a[0] === 'inet addr') {
                        ip = a[1];
                        if (ip) {
                            return cb && cb(ip);
                        }
                    }
                }
            });
            cb && cb('');
        });
    });
};

////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
const fireTVs = {};
let g_client;
let unloading = false;
let trackTimer;
let startTimer;
const isWin = process.platform === 'win32';

const knownAppPathes = {
    kodi: 'org.xbmc.kodi/.Splash',
    xbmc: 'org.xbmc.kodi/.Splash',
    netflix: 'com.netflix.ninja',
    tvnow: 'de.cbc.tvnow.firetv/de.cbc.tvnowfiretv.MainActivity',
    nowtv: 'de.cbc.tvnow.firetv/de.cbc.tvnowfiretv.MainActivity',
    zdf: 'com.zdf.android.mediathek',
    ard: 'com.daserste.daserste',
    daserste: 'com.daserste.daserste',
};

//am start -n com.netflix.ninja
//am start -W -S -n com.netflix.ninja/.MainActivityam

const adapter = soef.Adapter(main, onStateChange, onUnload, onMessage, adapterName);

////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

const usedStateNames = {
    online: { n: 'online', val: false, common: { write: false, min: false, max: true } },
    startApp: {
        n: 'startApp',
        val: '',
        common: { desc: 'start an application e.g.: com.netflix.ninja/.MainActivity' },
    },
    stopApp: { n: 'stopApp', val: '', common: { desc: 'stops an application e.g.: com.netflix.ninja' } },
    sendKeyCode: { n: 'sendKeyCode', val: 0, common: {} },
    sendKeyCodeArray: {
        n: '',
        val: '',
        common: {
            desc: 'Can be an array of keys and delays. e.g.: 4000, DOWN, 100, DOWN, DOWN, LEFT, ENTER, 5000, LEFT',
        },
    },
    reboot: { n: 'reboot', val: false, common: { min: false, max: true } },
    screencap: { n: 'screencap', val: false, common: { min: false, max: true } },
    result: { n: 'result', val: '', common: { write: false } },
    swapPower: { n: 'swapPower', val: false, common: { min: false, max: true } },
    on: { n: 'on', val: false, common: { min: false, max: true } },
    state: { n: 'state', val: '', common: {} },
    shell: { n: 'shell', val: '', common: { desc: 'send an adb shell command' } },
    text: { n: 'text', val: '', common: { desc: 'send "text" to the device' } },
    sendevent: { n: 'sendevent', val: '', common: {} },
    audioPlaying: { n: 'audioPlaying', val: false, common: { write: false, min: false, max: true } },
    updatePower: {
        n: 'updatePower',
        val: false,
        common: { write: true, read: false, min: false, max: true, role: 'button' },
    },
    updateAudio: { n: 'updateAudio', val: false, common: { write: true, read: false, role: 'button' } },

    //framebuffer:        { n: 'framebuffer', val: '',    common: { } },

    enter: { n: 'keys.enter', val: false, common: { min: false, max: true, code: adb.Keycode.KEYCODE_ENTER } },
    left: { n: 'keys.left', val: false, common: { min: false, max: true, code: adb.Keycode.KEYCODE_DPAD_LEFT } },
    right: { n: 'keys.right', val: false, common: { min: false, max: true, code: adb.Keycode.KEYCODE_DPAD_RIGHT } },
    up: { n: 'keys.up', val: false, common: { min: false, max: true, code: adb.Keycode.KEYCODE_DPAD_UP } },
    down: { n: 'keys.down', val: false, common: { min: false, max: true, code: adb.Keycode.KEYCODE_DPAD_DOWN } },
    home: { n: 'keys.home', val: false, common: { min: false, max: true, code: adb.Keycode.KEYCODE_HOME } },
    back: { n: 'keys.back', val: false, common: { min: false, max: true, code: adb.Keycode.KEYCODE_BACK } },
    menu: { n: 'keys.menu', val: false, common: { min: false, max: true, code: adb.Keycode.KEYCODE_MENU } },
    escape: { n: 'keys.escape', val: false, common: { min: false, max: true, code: adb.Keycode.KEYCODE_ESCAPE } },
};
for (const i in usedStateNames) {
    const o = usedStateNames[i];
    if (!o.n) {
        o.n = i;
    }
}

function prepareStates() {
    const o = {};
    for (const i in adb.Keycode) {
        o[adb.Keycode[i]] = i.substr(8);
    }
    usedStateNames.sendKeyCode.common.states = o;
}

prepareStates();

////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

function onStateChange(id, state) {
    const dcs = adapter.idToDCS(id);
    const ftv = fireTVs[dcs.device];
    if (ftv) {
        if (ftv.onStateChange(dcs.channel, dcs.state, state.val) === true) {
            ftv.dev.setImmediately(soef.ns.no(id), false);
        }
    }
}

function onMessage(obj) {
    if (!obj) {
        return;
    }
    switch (obj.command) {
        case 'discovery': {
            const mdns = Mdns({
                timeout: 3,
                name: '_amzn-wplay._tcp.local',
                find: 'amzn.dmgr:',
            });
            mdns.setFilter('ip', adapter.config.devices).run(function (res) {
                if (obj.callback) {
                    res.forEach(function (v) {
                        v.enabled = true;
                    });
                    adapter.sendTo(obj.from, obj.command, JSON.stringify(res), obj.callback);
                }
            });
            return true;
        }
        default:
            adapter.log.warn(`Unknown command: ${obj.command}`);
            break;
    }
    if (obj.callback) {
        adapter.sendTo(obj.from, obj.command, obj.message, obj.callback);
    }
    return true;
}

function closeAllFireTVs() {
    for (const i in fireTVs) {
        fireTVs[i].close();
        delete fireTVs[i];
    }
}

function onUnload(callback) {
    unloading = true;
    trackTimer && clearTimeout(trackTimer);
    trackTimer = null;
    startTimer && clearTimeout(startTimer);
    startTimer = null;
    adapter.setState('info.connection', false, true);
    closeAllFireTVs();
    g_client && typeof g_client.close === 'function' && g_client.close();
    callback && callback();
}

function updateConnection() {
    if (unloading) {
        return;
    }
    let connected = false;
    for (const i in fireTVs) {
        const ftv = fireTVs[i];
        if (ftv.client && ftv.client.id && ftv.online) {
            connected = true;
            break;
        }
    }
    adapter.setState('info.connection', connected, true);
}

function new_g_client() {
    if (g_client) {
        return;
    }
    g_client = adb.createClient({ bin: adapter.config.adbPath, host: '127.0.0.1' });
}

////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

function trackDevices() {
    function set(device, val) {
        if (!device || !device.id) {
            return;
        }
        const ar = device.id.split(':');
        const ftv = fireTVs[normalizedName(ar[0])];
        if (ftv) {
            ftv.setOnline(val);
            ftv.updatePowerState();
            ftv.updateAudioPlaying();
            ftv.updateState();
            updateConnection();
        }
        return ftv;
    }

    function restart() {
        if (unloading || trackTimer) {
            return;
        }
        trackTimer = setTimeout(() => {
            trackTimer = null;
            trackDevices();
        }, 30000);
    }

    if (unloading) {
        return;
    }
    new_g_client();
    g_client
        .trackDevices()
        .then(function (tracker) {
            tracker.on('add', function (device) {
                set(device, true);
                adapter.log.debug(`Device ${device.id} + type=${device.type} was plugged in`);
            });
            tracker.on('remove', function (device) {
                const ftv = set(device, false);
                ftv && ftv.scheduleReconnect();
                adapter.log.debug(`Device ${device.id} was unplugged`);
            });
            tracker.on('error', function (err) {
                adapter.log.debug(`Tracking error: ${err && err.message}`);
            });
            tracker.on('end', function () {
                adapter.log.debug('Tracking stopped');
                restart();
            });
        })
        .catch(function (err) {
            adapter.log.debug(`Something went wrong:${err.message}`);
            restart();
        });
}

////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

const FireTV = function (entry) {
    this.dev = new devices.CDevice(entry.ip, entry.name);
    this.id = entry.ip;
    adapter.log.debug(`FireTV: ${entry.ip}`);
    const d = this.dev.getFullId('');
    fireTVs[d] = this;
};

FireTV.prototype.startClient = function (cb) {
    if (!this.client) {
        this.client = adb.createClient({ bin: adapter.config.adbPath, host: '127.0.0.1' });
    }
    this.connect(cb);
};

FireTV.prototype.scheduleReconnect = function () {
    if (unloading || this.closed || this.reconnectTimer) {
        return;
    }
    this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.connect();
    }, 30000);
};

FireTV.prototype.connect = function (cb) {
    if (unloading || this.closed || !this.client) {
        return cb && cb();
    }
    this.client.connect(this.id, 5555, (err, id) => {
        if (unloading || this.closed || !this.client) {
            return cb && cb();
        }
        if (err || !id) {
            const msg = `can not connect to ${this.id} Error=${err ? err.message : 'no device id'}`;
            if (this.connectFailed) {
                adapter.log.warn(msg);
            } else {
                adapter.log.error(msg);
            }
            this.connectFailed = true;
            this.client.id = undefined;
            this.setOnline(false);
            updateConnection();
            this.scheduleReconnect();
            return cb && cb();
        }
        this.connectFailed = false;
        this.reconnectTimer && clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
        this.client.id = id;
        this.setOnline(true);
        updateConnection();
        this.client.getState(id, (err, state) => {
            adapter.log.debug(`Connected to ${this.id} id=${id}${!err && state ? ` state=${state}` : ''}`);
            this.updateState(state);
        });

        // this.client.getProperties(id, function(err, properties) {
        // });
        // this.client.getPackages(id, function(err, packages) {
        //     if (err || !packages) return;
        // });
        this.client.version((err, version) => {
            this.getAndroidVersion(androidVersion => {
                this.getAPILevel(apiLevel => {
                    soef.log(
                        '%s: ADB version: %s, Android Version: %s, API Level: %s',
                        this.id,
                        version,
                        androidVersion,
                        apiLevel,
                    );
                });
            });
        });
        this.updatePowerState();
        this.updateAudioPlaying();
        cb && cb();
    });
};

FireTV.prototype.createStates = function (cb) {
    for (const j in usedStateNames) {
        const st = Object.assign({}, usedStateNames[j]);
        this.dev.createNew(st.n, st);
    }
    devices.update(
        function () {
            this.startClient(cb);
        }.bind(this),
    );
};

FireTV.prototype.close = function () {
    this.closed = true;
    this.reconnectTimer && clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.client && this.client.id) {
        this.client.disconnect(this.client.id).catch(function (err) {
            adapter.log.debug(`Something went wrong:${err.message}`);
        });
        this.client.kill(function (err) {
            if (err) {
                adapter.log.warn(`error killing adb server: ${err.message}`);
            }
        });
        this.client = undefined;
    }
};

FireTV.prototype.getAndroidVersion = function (cb) {
    return this.shell1('getprop ro.build.version.release', cb);
};

FireTV.prototype.getAPILevel = function (cb) {
    return this.shell1('getprop ro.build.version.sdk', cb);
};

FireTV.prototype.setOnline = function (online) {
    this.online = !!online;
    this.dev.setImmediately(usedStateNames.online.n, !!online);
};

FireTV.prototype.handleCallback = function (err, stream, cb) {
    if (err || !stream) {
        adapter.log.error(`ID: ${this.id} Error=${err.message}`);
        if (err && err.message) {
            this.dev.setImmediately('error', err.message);
        }
        return cb && cb();
    }
    adb.util.readAll(stream, (err, output) => {
        if (!err && output) {
            const ar = output.toString().split(os.EOL);
            ar.length--;
            // for (const i = Math.max(0, ar.length-10); i < ar.length; i++) {
            //     const line = ar[i];
            //     adapter.log.debug(line);
            //     this.dev.setImmediately('result', line);
            // }
            if (ar.length < 10) {
                ar.forEach(line => {
                    //adapter.log.debug(line);
                    this.dev.setImmediately('result', line);
                });
            }
            if (cb) {
                cb(ar);
            }
        } else if (cb) {
            cb();
        }
    });
};

FireTV.prototype.shell1 /*Line*/ = function (cmd, cb) {
    this.shell(cmd, function (ar) {
        if (ar && ar.length) {
            return cb && cb(ar[0]);
        }
        cb && cb('');
    });
};

FireTV.prototype.shell = function (command, cb) {
    if (!this.client || !this.client.id) {
        return cb && cb('client.id not set');
    }
    this.client.shell(
        this.client.id,
        command,
        function (err, stream) {
            this.handleCallback(err, stream, cb);
        }.bind(this),
    );
};

FireTV.prototype.updatePowerState = function (cb) {
    this.getPowerState(
        function (on) {
            this.dev.setImmediately(usedStateNames.on.n, on);
            cb && cb(on);
        }.bind(this),
    );
};
FireTV.prototype.updateAudioPlaying = function (cb) {
    this.getAudioPlayingState(
        function (playing) {
            this.dev.setImmediately(usedStateNames.audioPlaying.n, playing);
            cb && cb(playing);
        }.bind(this),
    );
};
FireTV.prototype.updateState = function (state) {
    this.dev.setImmediately(usedStateNames.state.n, state);
};

FireTV.prototype.getPowerState = function (cb) {
    this.shell1(`dumpsys power | grep  -E 'Display Power: state=ON' | wc -l`, function (ar) {
        cb && cb(ar > 0);
    });
};

FireTV.prototype.getAudioPlayingState = function (cb) {
    this.shell1(`dumpsys audio | grep -E '\\-\\- state:started' | wc -l`, function (ar) {
        cb && cb(ar > 0);
    });
};

function getKeyValue(key) {
    let val = ~~key;
    if (val) {
        return val;
    }
    key = key.replace(/"|'|\s/g, '').toUpperCase();

    if ((val = adb.Keycode[key]) !== undefined) {
        return val;
    }
    if ((val = adb.Keycode[`KEYCODE_DPAD_${key}`]) !== undefined) {
        return val;
    }
    val = adb.Keycode[`KEYCODE_${key}`];
    return val;
}

const reInputKey = /^["'](.*)["|']$/;

FireTV.prototype.inputKeyevent = function (val) {
    if (~~val !== 0) {
        return this.shell(`input keyevent ${val}`);
    }

    // (4000, 'DOWN', 1000, 'DOWN', 100, 'DOWN', 'RIGHT', 'RIGHT', 'RIGHT', 'RIGHT', 'ENTER', 500, 'DOWN');
    let ar = val.split(',');
    if (ar.length <= 1) {
        ar = val.split(' ');
    }
    let number;
    let i = 0;
    let delay = 0;

    //this.stopKeyevents

    const doIt = () => {
        if (i < ar.length && !this.stopKeyevents) {
            const v = ar[i++].trim();
            if ((number = ~~v)) {
                //adapter.log.debug('sendKeys: number, delay=' + v);
                delay = number;
                setTimeout(doIt, delay);
            } else {
                //adapter.log.debug('sendKeys: ' + v + ' (' + keys[v] + ')');
                let key;
                if (reInputKey.test(v)) {
                    key = `input text ${normalizeInputText(v.replace(reInputKey, '$1'))}`;
                } else if (v === 'callback') {
                    this.dev.setImmediately('result', 'callback');
                } else {
                    key = `input keyevent ${getKeyValue(v)}`;
                }
                //console.log('Sending: ' + key + ' i=' + i);
                this.shell(key, _lines => {
                    if (i < ar.length && ~~ar[i] > 0) {
                        doIt();
                    } else {
                        setTimeout(doIt, delay);
                    }
                });
            }
        }
        if (this.stopKeyevents) {
            this.stopKeyevents--;
        }
    };

    doIt();
};

FireTV.prototype.frameBuffer = function (_val) {
    this.client.framebuffer(this.client.id, 'raw', function (err, stream) {
        if (err || !stream) {
            return;
        }
        adb.util.readAll(stream, function (_err, _output) {
            // ignore
        });
    });
};

function normalizeInputText(t) {
    return t.toString().replace(/\s/g, '%s');
}

FireTV.prototype.onStateChange = function (channel, state, val) {
    switch (channel) {
        case 'framebuffer':
            this.frameBuffer(val);
            break;
        case usedStateNames.shell.n:
            this.shell(val);
            break;
        case usedStateNames.text.n:
            val = val.replace(/\s/g, '%s');
            this.shell(`input text ${normalizeInputText(val)}`);
            break;
        case 'keys': {
            const code = usedStateNames[state].common.code;
            this.shell(`input keyevent ${code}`);
            return true;
        }
        case usedStateNames.startApp.n: {
            let appPath = knownAppPathes[val.toLowerCase()];
            appPath = appPath || val;
            const ar = appPath.split('/');
            if (ar.length < 2) {
                appPath += '/.MainActivity';
            }
            this.shell(`am start -n ${appPath}`);
            break;
        }
        case usedStateNames.stopApp.n:
            {
                let appPath = knownAppPathes[val.toLowerCase()];
                if (!appPath) {
                    appPath = val;
                }
                const ar = appPath.split('/');
                this.shell(`am force-stop ${ar[0]}`);
            }
            break;
        case 'sendevent':
        case usedStateNames.sendKeyCodeArray.n:
        case usedStateNames.sendKeyCode.n:
            this.inputKeyevent(val);
            //this.shell("input keyevent " + val);
            break;
        case usedStateNames.reboot.n:
            this.client.reboot(this.client.id, this.handleCallback.bind(this));
            break;
        case usedStateNames.screencap.n:
            this.client.screencap(this.client.id, this.handleCallback.bind(this));
            break;
        case usedStateNames.swapPower.n:
            this.shell(`input keyevent ${adb.Keycode.KEYCODE_POWER}`);
            return true;
        case 'power':
        case usedStateNames.on.n:
            this.getPowerState(on => {
                if (val !== on) {
                    this.shell(`input keyevent ${adb.Keycode.KEYCODE_POWER}`);
                }
            });
            break;
        case usedStateNames.updateAudio.n:
            this.updateAudioPlaying();
            this.dev.set(usedStateNames.updateAudio.n, true);
            this.dev.set(usedStateNames.updateAudio.n, false);
            break;
        case usedStateNames.updatePower.n:
            this.updatePowerState();
            this.dev.set(usedStateNames.updatePower.n, true);
            this.dev.set(usedStateNames.updatePower.n, false);
            break;
    }
};

function checkIP(cb) {
    if (adapter.config.devices.length) {
        cb && cb();
    }
    cb = undefined;
    const mdns = Mdns({
        timeout: 4,
        //returnOnFirstFound: true,
        name: '_amzn-wplay._tcp.local',
        find: 'amzn.dmgr:',
    });

    mdns.run(function (res) {
        res.removeDup('ip', adapter.config.devices);
        if (!res.length) {
            return cb && cb();
        }
        soef.changeAdapterConfig(
            adapter,
            function (config) {
                res.forEach(function (dev) {
                    if (!config.devices.find(v => v.ip === dev.ip)) {
                        config.devices.push({
                            enabled: true,
                            name: dev.name,
                            ip: dev.ip,
                        });
                    }
                });
                if (config.devices.length !== adapter.config.devices.length) {
                    adapter.config.devices = config.devices;
                    if (cb === undefined) {
                        closeAllFireTVs();
                        startFireTVs();
                    }
                }
            },
            cb,
        );
    });
}

function checkPATH() {
    let fn;
    const ar = process.env.PATH.split(path.delimiter);
    const exe = isWin ? 'adb.exe' : 'adb';
    ar.find(function (v) {
        if (v.toLowerCase().indexOf('adb') >= 0) {
            const _fn = path.join(v, exe);
            if (soef.existFile(_fn)) {
                fn = _fn;
                return true;
            }
        }
        return false;
    });
    return fn;
}

const defaultMinimalABAndFastboot = 'C:/Program Files (x86)/Minimal ADB and Fastboot/adb.exe';

function normalizeConfig() {
    const oldAdbPath = adapter.config.adbPath;
    if (!soef.existFile(adapter.config.adbPath)) {
        if (isWin && adapter.config.adbPath && soef.existFile(`${adapter.config.adbPath}.exe`)) {
            adapter.config.adbPath += '.exe';
        } else {
            let p = `${adapter.config.adbPath}/adb`;
            p = p.replace(/\\/g, '/').replace(/\/\//g, '/');
            if (!isWin && soef.existFile(p)) {
                adapter.config.adbPath = p;
            } else if (isWin && soef.existFile(`${p}.exe`)) {
                adapter.config.adbPath = `${p}.exe`;
            } else if (isWin && soef.existFile(defaultMinimalABAndFastboot)) {
                adapter.config.adbPath = defaultMinimalABAndFastboot;
            } else {
                adapter.config.adbPath = checkPATH();
                if (!adapter.config.adbPath) {
                    adapter.log.error(`adb executable not found. ${adapter.config.adbPath}`);
                    adapter.config.adbPath = 'adb';
                }
            }
        }
        adapter.config.adbPath = path.normalize(adapter.config.adbPath);
    }
    if (oldAdbPath !== adapter.config.adbPath || adapter.config.devices.unique('ip')) {
        soef.changeAdapterConfig(adapter, function (config) {
            config.devices = adapter.config.devices;
            config.adbPath = adapter.config.adbPath;
        });
    }
}

function startFireTVs(cb) {
    let i = 0;

    function doIt() {
        if (i >= adapter.config.devices.length) {
            return cb && cb();
        }
        const device = adapter.config.devices[i++];
        if (device.enabled) {
            const firetv = new FireTV(device);
            firetv.createStates(doIt);
        } else {
            doIt();
        }
    }

    doIt();
}

function prepareDevices(cb) {
    const re = /^\d*\.\d*\.\d*\.\d*:\d*$/;
    new_g_client();
    g_client.listDevices((err, devices) => {
        if (err || !devices) {
            return cb && cb(err);
        }
        devices.forEach(device => {
            if (!re.test(device.id)) {
                g_client.tcpip(device.id, (err, port) => {
                    if (err || !port) {
                        return cb && cb(err);
                    }
                    g_client.waitForDevice(device.id, (_err, _data) => {
                        g_client.getIP(device.id, ip => {
                            if (ip) {
                                g_client.connect(ip, port, (err, _data) => cb && cb(err));
                            }
                        });
                    });
                });
            }
        });
    });
}

function startAdbServer(cb, tries) {
    tries = tries || 0;
    new_g_client();
    // the first command starts the adb server once, if it is not running yet
    g_client.version((err, version) => {
        if (unloading) {
            return;
        }
        if (err) {
            if (tries < 3) {
                startTimer = setTimeout(() => {
                    startTimer = null;
                    startAdbServer(cb, tries + 1);
                }, 2000);
                return;
            }
            adapter.log.warn(`can not start adb server: ${err.message}`);
        } else {
            adapter.log.debug(`adb server version: ${version}`);
        }
        cb && cb();
    });
}

function main() {
    normalizeConfig();
    adapter.setState('info.connection', false, true);

    startAdbServer(() => {
        prepareDevices();

        soef.deleteOrphanedDevices('ip', adapter.config.devices);
        checkIP(() => startFireTVs(() => trackDevices()));
    });

    adapter.subscribeStates('*');
    // adapter.subscribeObjects('*');
}
