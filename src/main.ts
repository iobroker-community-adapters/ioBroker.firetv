import { EOL } from 'node:os';
import { normalize } from 'node:path';
import * as utils from '@iobroker/adapter-core';
import { createClient, util as adbUtil } from 'adbkit';
import type { Client, Device, Tracker } from 'adbkit';
import Mdns from 'mdns-discovery';
import { FireTvDeviceManagement, type FireTvService } from './lib/deviceManagement';
import { FireTv } from './lib/fireTv';
import type { FireTvDeviceConfig } from './lib/types';
import {
    DEFAULT_MINIMAL_ADB_AND_FASTBOOT,
    existFile,
    findAdbInPath,
    IS_WIN,
    normalizedName,
    removeDuplicateIps,
} from './lib/utils';

/** mDNS service announced by Fire TVs */
const MDNS_SERVICE = '_amzn-wplay._tcp.local';
const MDNS_FIND = 'amzn.dmgr:';

/** Serial of a device connected over TCP: `192.168.1.5:5555`. Everything else is connected via USB. */
const RE_TCP_SERIAL = /^\d*\.\d*\.\d*\.\d*:\d*$/;

/** Delay before a change of the devices from the device manager is written: its answer has to reach the GUI first */
const CONFIG_CHANGE_DELAY = 1000;

/** Delay before the device tracker is started again after it stopped or could not be started */
const TRACKER_RESTART_INTERVAL = 30_000;
/** Retries (2 s apart) if the adb server cannot be started on the first attempt */
const ADB_SERVER_START_RETRIES = 3;

class FireTvAdapter extends utils.Adapter {
    /** The started devices, by the id of their device object */
    private readonly fireTVs: Record<string, FireTv> = {};
    /** Client for everything that does not belong to one device: USB devices and the device tracker */
    private client: Client | null = null;
    private tracker: Tracker | null = null;
    private trackerTimer: ioBroker.Timeout | undefined;
    private deviceManagement: FireTvDeviceManagement | undefined;
    /** Changes of the devices from the device manager, written together by `configTimer` */
    private readonly deviceChanges: ((devices: FireTvDeviceConfig[]) => void)[] = [];
    private configTimer: ioBroker.Timeout | undefined;
    private readonly discoveries = new Set<Mdns.Instance>();
    private unloading = false;

    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({ ...options, name: 'firetv' });

        this.on('ready', () => this.onReady());
        this.on('stateChange', (id, state) => this.onStateChange(id, state));
        this.on('message', obj => this.onMessage(obj));
        this.on('unload', callback => this.onUnload(callback));
    }

    private async onReady(): Promise<void> {
        if (!Array.isArray(this.config.devices)) {
            this.config.devices = [];
        }

        this.normalizeConfig();
        this.deviceManagement = new FireTvDeviceManagement(this, this.deviceManagerService());
        await this.setStateAsync('info.connection', false, true);
        await this.subscribeStatesAsync('*');

        // Every adb connection starts the server itself if it is not running. After a reboot of the host, several
        // connections at once start several servers, and the losers fail (#233). So start it once, before anything else.
        await this.startAdbServer();
        if (this.unloading) {
            return;
        }

        void this.prepareUsbDevices();
        void this.deleteOrphanedDevices();
        this.checkIP();
    }

    private onStateChange(id: string, state: ioBroker.State | null | undefined): void {
        if (!state || state.ack) {
            return;
        }
        // <namespace>.<device>.<channel>[.<state>], the channel is the state itself for most states
        const [, , device, channel, stateName] = id.split('.');
        const fireTv = this.fireTVs[device];
        if (fireTv?.onStateChange(channel, stateName, state.val)) {
            // reset the button
            this.setStateAsync(id, false, true).catch((e: Error) => this.log.warn(`Cannot reset ${id}: ${e.message}`));
        }
    }

    private onMessage(obj: ioBroker.Message): void {
        if (!obj || obj.command?.startsWith('dm:')) {
            // `dm:*` are the messages of the device manager, answered by FireTvDeviceManagement
            return;
        }
        switch (obj.command) {
            case 'getDevices':
                // The options of the setting "Fire TV" of the web component <iob-firetv-remote>
                if (obj.callback) {
                    const options = this.config.devices.map(device => ({
                        value: normalizedName(device.ip),
                        label: device.name && device.name !== device.ip ? `${device.name} (${device.ip})` : device.ip,
                    }));
                    this.sendTo(obj.from, obj.command, options, obj.callback);
                }
                return;

            case 'discovery':
                // Kept for compatibility: answers the found devices that are not configured yet as JSON string
                this.discover(3, this.config.devices, found => {
                    if (obj.callback) {
                        const result = found.map(entry => ({ ...entry, enabled: true }));
                        this.sendTo(obj.from, obj.command, JSON.stringify(result), obj.callback);
                    }
                });
                return;

            case 'discoverDevices': {
                // Button "Find devices" in the configuration: answers the device table with the new devices added
                const message = obj.message as { devices?: FireTvDeviceConfig[] } | null;
                const devices = Array.isArray(message?.devices) ? message.devices : this.config.devices;
                this.discover(3, devices, found => {
                    if (!obj.callback) {
                        return;
                    }
                    if (!found.length) {
                        this.sendTo(obj.from, obj.command, { result: 'Cannot find any new device' }, obj.callback);
                        return;
                    }
                    const newDevices: FireTvDeviceConfig[] = found.map(entry => ({
                        enabled: true,
                        name: entry.name,
                        ip: entry.ip,
                    }));
                    this.sendTo(
                        obj.from,
                        obj.command,
                        { native: { devices: [...devices, ...newDevices] } },
                        obj.callback,
                    );
                });
                return;
            }

            default:
                this.log.warn(`Unknown command: ${obj.command}`);
                break;
        }
        if (obj.callback) {
            this.sendTo(obj.from, obj.command, obj.message, obj.callback);
        }
    }

    private onUnload(callback: () => void): void {
        this.unloading = true;
        try {
            if (this.trackerTimer) {
                this.clearTimeout(this.trackerTimer);
                this.trackerTimer = undefined;
            }
            for (const mdns of this.discoveries) {
                mdns.close();
            }
            this.discoveries.clear();
            this.closeAllFireTVs();
            this.tracker?.end();
            this.tracker = null;
            this.setStateAsync('info.connection', false, true).catch(() => {});
        } catch {
            // ignore
        }
        callback();
    }

    private deviceManagerService(): FireTvService {
        return {
            devices: () => this.config.devices,
            getFireTv: deviceId => this.fireTVs[deviceId],
            discover: () =>
                new Promise(resolve =>
                    this.discover(4, this.config.devices, found =>
                        resolve(found.map(entry => ({ enabled: true, name: entry.name || entry.ip, ip: entry.ip }))),
                    ),
                ),
            changeDevices: change => {
                this.deviceChanges.push(change);
                this.configTimer ||= this.setTimeout(() => {
                    const changes = this.deviceChanges.splice(0);
                    void this.changeAdapterConfig(config => {
                        if (!Array.isArray(config.devices)) {
                            config.devices = [];
                        }
                        for (const apply of changes) {
                            apply(config.devices);
                        }
                    });
                }, CONFIG_CHANGE_DELAY);
            },
        };
    }

    private getClient(): Client {
        this.client ||= createClient({ bin: this.config.adbPath, host: '127.0.0.1' });
        return this.client;
    }

    /** Starts the adb server if it is not running yet: the first command of a client does that */
    private async startAdbServer(): Promise<void> {
        const client = this.getClient();
        for (let attempt = 0; ; attempt++) {
            try {
                const version = await client.version();
                this.log.debug(`adb server version: ${version}`);
                return;
            } catch (e) {
                if (this.unloading) {
                    return;
                }
                if (attempt >= ADB_SERVER_START_RETRIES) {
                    // go on anyway: the device connections try to start it again
                    this.log.warn(`can not start adb server: ${(e as Error).message}`);
                    return;
                }
                await this.delay(2000);
            }
        }
    }

    /** `info.connection` is true if at least one Fire TV is connected */
    private updateConnection(): void {
        if (this.unloading) {
            return;
        }
        const connected = Object.values(this.fireTVs).some(fireTv => fireTv.isConnected);
        this.setStateChangedAsync('info.connection', connected, true).catch((e: Error) =>
            this.log.warn(`Cannot set info.connection: ${e.message}`),
        );
    }

    /**
     * Resolves `adbPath` to the adb executable and removes devices with the same IP. A changed configuration is
     * written back, which restarts the instance.
     */
    private normalizeConfig(): void {
        const oldAdbPath = this.config.adbPath;
        if (!existFile(this.config.adbPath)) {
            if (IS_WIN && this.config.adbPath && existFile(`${this.config.adbPath}.exe`)) {
                this.config.adbPath += '.exe';
            } else {
                // `adbPath` may be the directory of adb
                const path = `${this.config.adbPath}/adb`.replace(/\\/g, '/').replace(/\/\//g, '/');
                if (!IS_WIN && existFile(path)) {
                    this.config.adbPath = path;
                } else if (IS_WIN && existFile(`${path}.exe`)) {
                    this.config.adbPath = `${path}.exe`;
                } else if (IS_WIN && existFile(DEFAULT_MINIMAL_ADB_AND_FASTBOOT)) {
                    this.config.adbPath = DEFAULT_MINIMAL_ADB_AND_FASTBOOT;
                } else {
                    const found = findAdbInPath();
                    if (found) {
                        this.config.adbPath = found;
                    } else {
                        this.log.error(`adb executable not found. ${found}`);
                        // let the system find it
                        this.config.adbPath = 'adb';
                    }
                }
            }
            this.config.adbPath = normalize(this.config.adbPath);
        }
        if (oldAdbPath !== this.config.adbPath || removeDuplicateIps(this.config.devices)) {
            void this.changeAdapterConfig(config => {
                config.devices = this.config.devices;
                config.adbPath = this.config.adbPath;
            });
        }
    }

    /** Switches devices connected via USB to TCP/IP and connects them over the network */
    private async prepareUsbDevices(): Promise<void> {
        const client = this.getClient();
        let devices: Device[];
        try {
            devices = await client.listDevices();
        } catch {
            return;
        }
        for (const device of devices) {
            if (!RE_TCP_SERIAL.test(device.id)) {
                void this.prepareUsbDevice(client, device.id);
            }
        }
    }

    private async prepareUsbDevice(client: Client, serial: string): Promise<void> {
        try {
            const port = await client.tcpip(serial);
            if (!port) {
                return;
            }
            // continues even if waiting failed
            await client.waitForDevice(serial).catch(() => {});
            const ip = await this.getIP(client, serial);
            if (ip) {
                await client.connect(ip, port);
            }
        } catch {
            // errors were never reported
        }
    }

    /** IP address of a device: from the DHCP properties or from `ifconfig wlan0`, '' if not found */
    private async getIP(client: Client, serial: string): Promise<string> {
        try {
            const properties = await client.getProperties(serial);
            const ip = properties['dhcp.eth0.ipaddress'] || properties['dhcp.wlan0.ipaddress'];
            if (ip) {
                return ip;
            }
        } catch {
            // try ifconfig
        }

        let lines: string[];
        try {
            lines = await this.shellLines(client, serial, 'ifconfig wlan0');
        } catch {
            return '';
        }
        for (const line of lines) {
            // "inet addr:192.168.1.5  Bcast:192.168.1.255  Mask:255.255.255.0"
            const parts = line.trim().split('  ')[0].split(':');
            if (parts[0] === 'inet addr' && parts[1]) {
                return parts[1];
            }
        }
        return '';
    }

    /** Executes a shell command and returns the lines of the output; the last lines are logged as debug */
    private async shellLines(client: Client, serial: string, command: string): Promise<string[]> {
        const stream = await client.shell(serial, command);
        const output = await adbUtil.readAll(stream);
        const lines = output.toString().split(EOL);
        lines.length--;
        for (let i = lines.length - 1; i > Math.max(-1, lines.length - 10); i--) {
            this.log.debug(lines[i]);
        }
        return lines;
    }

    /** Deletes device objects (with everything below them) whose IP is not configured anymore */
    private async deleteOrphanedDevices(): Promise<void> {
        const valid = this.config.devices.map(device => normalizedName(device.ip));
        try {
            const res = await this.getObjectViewAsync('system', 'device', {
                startkey: `${this.namespace}.`,
                endkey: `${this.namespace}.香`,
            });
            for (const row of res.rows) {
                const deviceId = row.id.split('.')[2];
                if (!valid.includes(deviceId)) {
                    await this.delObjectAsync(deviceId, { recursive: true });
                }
            }
        } catch (e) {
            this.log.warn(`Cannot delete orphaned devices: ${(e as Error).message}`);
        }
    }

    /**
     * Starts the configured devices and looks for new Fire TVs in the network. New ones are added to the
     * configuration, which restarts the instance.
     */
    private checkIP(): void {
        if (this.config.devices.length) {
            void this.startFireTVs().then(() => this.trackDevices());
        }
        // Kept from the JS version: with an empty device list nothing is started here. Devices found below are written
        // into the configuration, which restarts the instance with them.
        this.discover(4, null, found => {
            const newDevices = found.filter(entry => !this.config.devices.find(device => device.ip === entry.ip));
            if (!newDevices.length) {
                return;
            }
            void this.changeAdapterConfig(config => {
                if (!Array.isArray(config.devices)) {
                    config.devices = [];
                }
                for (const entry of newDevices) {
                    if (!config.devices.find(device => device.ip === entry.ip)) {
                        config.devices.push({ enabled: true, name: entry.name, ip: entry.ip });
                    }
                }
                if (config.devices.length !== this.config.devices.length) {
                    this.config.devices = config.devices;
                    this.closeAllFireTVs();
                    void this.startFireTVs();
                }
            });
        });
    }

    /**
     * Searches Fire TVs via mDNS.
     *
     * @param timeout seconds
     * @param exclude devices with these IPs are not reported
     * @param callback receives the found devices when the timeout elapsed
     */
    private discover(
        timeout: number,
        exclude: FireTvDeviceConfig[] | null,
        callback: (found: Mdns.Entry[]) => void,
    ): void {
        const mdns = Mdns({ timeout, name: MDNS_SERVICE, find: MDNS_FIND });
        if (exclude) {
            mdns.setFilter('ip', exclude as unknown as Record<string, unknown>[]);
        }
        this.discoveries.add(mdns);
        mdns.run(found => {
            this.discoveries.delete(mdns);
            callback(found);
        });
    }

    /** Creates the objects of all enabled devices and connects to them, one after the other */
    private async startFireTVs(): Promise<void> {
        for (const device of this.config.devices) {
            if (!device.enabled || this.unloading) {
                continue;
            }
            const fireTv = new FireTv(this, device, () => this.updateConnection());
            this.fireTVs[fireTv.deviceId] = fireTv;
            try {
                await fireTv.createStates();
            } catch (e) {
                this.log.error(`Cannot create the objects of ${device.ip}: ${(e as Error).message}`);
            }
            await fireTv.startClient();
        }
    }

    private closeAllFireTVs(): void {
        for (const deviceId of Object.keys(this.fireTVs)) {
            this.fireTVs[deviceId].close();
            delete this.fireTVs[deviceId];
        }
        this.updateConnection();
    }

    /** Follows devices appearing at and disappearing from the adb server. Restarted 30 s after it stopped. */
    private async trackDevices(): Promise<void> {
        if (this.unloading) {
            return;
        }
        let tracker: Tracker;
        try {
            tracker = await this.getClient().trackDevices();
        } catch (e) {
            this.log.debug(`Something went wrong:${(e as Error).message}`);
            this.restartTracker();
            return;
        }
        if (this.unloading) {
            tracker.end();
            return;
        }
        this.tracker = tracker;

        tracker.on('add', device => {
            this.onDeviceChanged(device, true);
            this.log.debug(`Device ${device.id} + type=${device.type} was plugged in`);
        });
        tracker.on('remove', device => {
            // the device may come back: connect to it again (adb does not do that by itself)
            this.onDeviceChanged(device, false)?.scheduleReconnect();
            this.log.debug(`Device ${device.id} was unplugged`);
        });
        tracker.on('end', () => {
            this.log.debug('Tracking stopped');
            if (this.tracker === tracker) {
                this.tracker = null;
            }
            this.restartTracker();
        });
        tracker.on('error', err => this.log.debug(`Tracking failed: ${err.message}`));
    }

    private restartTracker(): void {
        if (this.unloading || this.trackerTimer) {
            return;
        }
        this.trackerTimer = this.setTimeout(() => {
            this.trackerTimer = undefined;
            void this.trackDevices();
        }, TRACKER_RESTART_INTERVAL);
    }

    /** Updates the states of a device that appeared at or disappeared from the adb server */
    private onDeviceChanged(device: Device, online: boolean): FireTv | undefined {
        if (!device?.id) {
            return undefined;
        }
        const fireTv = this.fireTVs[normalizedName(device.id.split(':')[0])];
        if (fireTv) {
            void fireTv.setOnline(online).then(() => this.updateConnection());
            void fireTv.updatePowerState();
            void fireTv.updateAudioPlaying();
            void fireTv.updateState();
        }
        return fireTv;
    }

    /** Changes `native` of the instance object. That restarts the instance. */
    private async changeAdapterConfig(change: (config: ioBroker.AdapterConfig) => void): Promise<void> {
        const id = `system.adapter.${this.namespace}`;
        try {
            const obj = await this.getForeignObjectAsync(id);
            if (!obj) {
                return;
            }
            obj.native ||= {};
            change(obj.native as ioBroker.AdapterConfig);
            await this.setForeignObjectAsync(id, obj);
            this.log.info('Adapter configuration changed');
        } catch (e) {
            this.log.error(`Cannot change the adapter configuration: ${(e as Error).message}`);
        }
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new FireTvAdapter(options);
} else {
    // otherwise start the instance directly
    (() => new FireTvAdapter())();
}
