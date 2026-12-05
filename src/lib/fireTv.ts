import { EOL } from 'node:os';
import type { Readable } from 'node:stream';
import { createClient, Keycode, util as adbUtil } from 'adbkit';
import type { Client } from 'adbkit';
import {
    buildChannelObject,
    buildDeviceObject,
    buildStateObject,
    KEY_CODES,
    STATE_DEFINITIONS,
} from './stateDefinitions';
import type { FireTvDeviceConfig } from './types';
import { getKeyValue, KNOWN_APP_PATHS, normalizedName, normalizeInputText, RE_INPUT_KEY, toInt } from './utils';

/** Port of adbd on the Fire TV */
const ADB_PORT = 5555;

/** Delay before connecting again after a failed connect or after the device disappeared from the adb server */
const RECONNECT_INTERVAL = 30_000;

/** What the device reported after it was connected, for the details in the device manager */
export interface FireTvInfo {
    adbVersion?: number;
    androidVersion?: string;
    apiLevel?: string;
    model?: string;
    manufacturer?: string;
}

/** One Fire TV: its objects and its own adb client */
export class FireTv {
    /** IP address (or host) from the configuration */
    public readonly ip: string;
    /** Id of the device object: the normalized IP, e.g. `192_168_1_5` */
    public readonly deviceId: string;
    /** Name from the configuration */
    public readonly name: string;
    /** Filled after the first successful connection */
    public readonly info: FireTvInfo = {};
    private client: Client | undefined;
    /** Serial of the connected device as reported by `adb connect`, e.g. `192.168.1.5:5555` */
    private serial: string | undefined;
    /** Last value written to `online` */
    private online = false;
    /** Set by `close()`: no more connects */
    private closed = false;
    /** The last connect failed: further failures are only logged as debug */
    private connectFailed = false;
    private reconnectTimer: ioBroker.Timeout | undefined;
    private errorStateCreated = false;

    /**
     * @param adapter the adapter instance
     * @param entry the configuration of the device
     * @param onConnectionChanged called whenever `isConnected` may have changed
     */
    public constructor(
        private readonly adapter: ioBroker.Adapter,
        entry: FireTvDeviceConfig,
        private readonly onConnectionChanged: () => void,
    ) {
        this.ip = entry.ip;
        this.name = entry.name;
        this.deviceId = normalizedName(entry.ip);
        adapter.log.debug(`FireTV: ${entry.ip}`);
    }

    /** Creates the device, the channel `keys` and all states that do not exist yet. Existing objects stay untouched. */
    public async createStates(): Promise<void> {
        await this.adapter.setObjectNotExistsAsync(this.deviceId, buildDeviceObject(this.name || this.deviceId));

        for (const def of STATE_DEFINITIONS) {
            const id = `${this.deviceId}.${def.id}`;
            if (await this.adapter.getObjectAsync(id)) {
                continue;
            }
            const parts = def.id.split('.');
            if (parts.length > 1) {
                await this.adapter.setObjectNotExistsAsync(
                    `${this.deviceId}.${parts[0]}`,
                    buildChannelObject(parts[0]),
                );
            }
            if (await this.adapter.setObjectNotExistsAsync(id, buildStateObject(def))) {
                await this.adapter.setStateAsync(id, def.val, true);
            }
        }
    }

    /** Serial of the connected device, e.g. `192.168.1.5:5555` */
    public get connectedSerial(): string | undefined {
        return this.serial;
    }

    /** True if `adb connect` succeeded and the device is online */
    public get isConnected(): boolean {
        return !!this.serial && this.online;
    }

    /**
     * Connects to the device. Resolves after the first attempt, whether it succeeded or not; a failed attempt is
     * repeated every 30 s.
     */
    public async startClient(): Promise<void> {
        this.client ||= createClient({ bin: this.adapter.config.adbPath, host: '127.0.0.1' });
        await this.connect();
    }

    /** Connects again in 30 s, unless a reconnect is already pending. */
    public scheduleReconnect(): void {
        if (this.closed || this.reconnectTimer) {
            return;
        }
        this.reconnectTimer = this.adapter.setTimeout(() => {
            this.reconnectTimer = undefined;
            void this.connect();
        }, RECONNECT_INTERVAL);
    }

    public close(): void {
        this.closed = true;
        if (this.reconnectTimer) {
            this.adapter.clearTimeout(this.reconnectTimer);
            this.reconnectTimer = undefined;
        }
        if (this.client && this.serial) {
            this.client.disconnect(this.serial).catch((err: Error) => {
                this.adapter.log.debug(`Something went wrong:${err.message}`);
            });
        }
        // The adb server is not killed: it may be used by others, and adbkit starts it again on demand
        this.client = undefined;
        this.serial = undefined;
    }

    public async setOnline(online: boolean): Promise<void> {
        this.online = !!online;
        await this.setValue('online', !!online);
    }

    public async updatePowerState(): Promise<boolean> {
        const on = await this.getPowerState();
        await this.setValue('on', on);
        return on;
    }

    public async updateAudioPlaying(): Promise<boolean> {
        const playing = await this.getAudioPlayingState();
        await this.setValue('audioPlaying', playing);
        return playing;
    }

    /** Writes the adb state of the device (`device`, `offline`, ...). Nothing is written without a state. */
    public async updateState(state?: string): Promise<void> {
        await this.setValue('state', state);
    }

    /**
     * Handles a command (a non-acknowledged write) to one of the states of this device.
     *
     * @param channel the part of the id after the device: `keys`, `startApp`, ...
     * @param state the part after `channel` (the key name for `keys`)
     * @param val the written value
     * @returns true if the written state is a button that has to be reset to false
     */
    public onStateChange(channel: string | undefined, state: string | undefined, val: ioBroker.StateValue): boolean {
        switch (channel) {
            case 'framebuffer':
                void this.frameBuffer();
                break;
            case 'shell':
                void this.shell(String(val));
                break;
            case 'text':
                void this.shell(`input text ${normalizeInputText(String(val))}`);
                break;
            case 'keys': {
                const code = state === undefined ? undefined : KEY_CODES.get(state);
                if (code === undefined) {
                    return false;
                }
                void this.shell(`input keyevent ${code}`);
                return true;
            }
            case 'startApp': {
                let appPath = KNOWN_APP_PATHS.get(String(val).toLowerCase()) || String(val);
                if (appPath.split('/').length < 2) {
                    appPath += '/.MainActivity';
                }
                void this.shell(`am start -n ${appPath}`);
                break;
            }
            case 'stopApp': {
                const appPath = KNOWN_APP_PATHS.get(String(val).toLowerCase()) || String(val);
                void this.shell(`am force-stop ${appPath.split('/')[0]}`);
                break;
            }
            case 'sendevent':
            case 'sendKeyCodeArray':
            case 'sendKeyCode':
                void this.inputKeyevent(val);
                break;
            case 'reboot':
                void this.reboot();
                break;
            case 'screencap':
                void this.screencap();
                break;
            case 'swapPower':
                void this.shell(`input keyevent ${Keycode.KEYCODE_POWER}`);
                return true;
            case 'power':
            case 'on':
                void this.getPowerState().then(on => {
                    if (val !== on) {
                        return this.shell(`input keyevent ${Keycode.KEYCODE_POWER}`);
                    }
                });
                break;
            case 'updateAudio':
                void this.updateAudioPlaying();
                void this.pulseButton('updateAudio');
                break;
            case 'updatePower':
                void this.updatePowerState();
                void this.pulseButton('updatePower');
                break;
        }
        return false;
    }

    private async connect(): Promise<void> {
        const client = this.client;
        if (this.closed || !client) {
            return;
        }
        let serial: string | undefined;
        let error = 'no device id';
        try {
            serial = await client.connect(this.ip, ADB_PORT);
        } catch (e) {
            error = (e as Error).message;
        }
        if (this.closed || this.client !== client) {
            return;
        }

        if (!serial) {
            const message = `can not connect to ${this.ip} Error=${error}`;
            if (this.connectFailed) {
                // retried every 30 s while the device is unreachable
                this.adapter.log.debug(message);
            } else {
                this.adapter.log.error(message);
            }
            this.connectFailed = true;
            this.serial = undefined;
            await this.setOnline(false);
            this.onConnectionChanged();
            this.scheduleReconnect();
            return;
        }

        if (this.connectFailed) {
            this.adapter.log.info(`Connected to ${this.ip} again`);
        }
        this.connectFailed = false;
        if (this.reconnectTimer) {
            this.adapter.clearTimeout(this.reconnectTimer);
            this.reconnectTimer = undefined;
        }
        this.serial = serial;
        await this.setOnline(true);
        this.onConnectionChanged();

        void client.getState(serial).then(
            state => {
                this.adapter.log.debug(`Connected to ${this.ip} id=${serial}${state ? ` state=${state}` : ''}`);
                return this.updateState(state);
            },
            () => this.adapter.log.debug(`Connected to ${this.ip} id=${serial}`),
        );
        void this.logVersions(client);
        void this.updatePowerState();
        void this.updateAudioPlaying();
    }

    private async logVersions(client: Client): Promise<void> {
        let version: number | undefined;
        try {
            version = await client.version();
        } catch {
            // logged as "undefined"
        }
        const androidVersion = await this.shell1('getprop ro.build.version.release');
        const apiLevel = await this.shell1('getprop ro.build.version.sdk');
        Object.assign(this.info, {
            adbVersion: version,
            androidVersion,
            apiLevel,
            model: await this.shell1('getprop ro.product.model'),
            manufacturer: await this.shell1('getprop ro.product.manufacturer'),
        });
        this.adapter.log.info(
            `${this.ip}: ADB version: ${version}, Android Version: ${androidVersion}, API Level: ${apiLevel}`,
        );
    }

    private async getPowerState(): Promise<boolean> {
        const line = await this.shell1(`dumpsys power | grep  -E 'Display Power: state=ON' | wc -l`);
        return Number(line) > 0;
    }

    private async getAudioPlayingState(): Promise<boolean> {
        const line = await this.shell1(`dumpsys audio | grep -E '\\-\\- state:started' | wc -l`);
        return Number(line) > 0;
    }

    /** Executes a shell command and returns the first line of its output, '' if there is none */
    private async shell1(command: string): Promise<string> {
        const lines = await this.shell(command);
        return lines?.length ? lines[0] : '';
    }

    /**
     * Executes a shell command on the device. If the output has fewer than 10 lines, every line is written to
     * `result`.
     *
     * @returns the lines of the output, undefined if the command failed or the device is not connected
     */
    private async shell(command: string): Promise<string[] | undefined> {
        if (!this.client || !this.serial) {
            // the JS version passed the text "client.id not set" instead of the output, which every caller treated
            // like no output
            return undefined;
        }
        let stream: Readable;
        try {
            stream = await this.client.shell(this.serial, command);
        } catch (e) {
            await this.reportError(e as Error);
            return undefined;
        }
        return this.readResult(stream);
    }

    private async reboot(): Promise<void> {
        if (!this.client || !this.serial) {
            return;
        }
        try {
            // resolves with `true`, there is no output to read
            await this.client.reboot(this.serial);
        } catch (e) {
            await this.reportError(e as Error);
        }
    }

    private async screencap(): Promise<void> {
        if (!this.client || !this.serial) {
            return;
        }
        let stream: Readable;
        try {
            stream = await this.client.screencap(this.serial);
        } catch (e) {
            await this.reportError(e as Error);
            return;
        }
        // The PNG is read like the output of a shell command. It was never written anywhere else.
        await this.readResult(stream);
    }

    /** Reads a frame and discards it. Only reachable via a manually created state `framebuffer`. */
    private async frameBuffer(): Promise<void> {
        if (!this.client || !this.serial) {
            return;
        }
        try {
            const stream = await this.client.framebuffer(this.serial, 'raw');
            await adbUtil.readAll(stream);
        } catch {
            // ignore
        }
    }

    private async readResult(stream: Readable): Promise<string[] | undefined> {
        let output: Buffer;
        try {
            output = await adbUtil.readAll(stream);
        } catch {
            return undefined;
        }
        // Kept from the JS version: the output is split at the line end of this host, and the last element (the
        // text after the last line end) is dropped
        const lines = output.toString().split(EOL);
        lines.length--;
        if (lines.length < 10) {
            for (const line of lines) {
                await this.setValue('result', line);
            }
        }
        return lines;
    }

    private async reportError(err: Error | undefined): Promise<void> {
        this.adapter.log.error(`ID: ${this.ip} Error=${err?.message}`);
        if (err?.message) {
            if (!this.errorStateCreated) {
                // created on the first error only
                await this.adapter.setObjectNotExistsAsync(
                    `${this.deviceId}.error`,
                    buildStateObject({ id: 'error', val: '', common: {} }),
                );
                this.errorStateCreated = true;
            }
            await this.setValue('error', err.message);
        }
    }

    /**
     * Sends a key code, or a sequence of keys, texts and delays separated by `,` (or blanks):
     * `4000, DOWN, 100, DOWN, "some text", ENTER`. A number in a sequence is a delay in ms that applies to all
     * following keys until the next number. `callback` writes "callback" into `result`.
     */
    private async inputKeyevent(val: ioBroker.StateValue): Promise<void> {
        if (toInt(val) !== 0) {
            await this.shell(`input keyevent ${val}`);
            return;
        }
        if (typeof val !== 'string') {
            // e.g. sendKeyCode = 0: the JS version crashed here with "val.split is not a function"
            return;
        }

        let items = val.split(',');
        if (items.length <= 1) {
            items = val.split(' ');
        }
        let delay = 0;
        let i = 0;
        while (i < items.length) {
            const item = items[i++].trim();
            const number = toInt(item);
            if (number) {
                delay = number;
                await this.adapter.delay(delay);
                continue;
            }

            if (RE_INPUT_KEY.test(item)) {
                await this.shell(`input text ${normalizeInputText(item.replace(RE_INPUT_KEY, '$1'))}`);
            } else if (item === 'callback') {
                // only marks the position in `result`, there is nothing to send
                await this.setValue('result', 'callback');
            } else {
                await this.shell(`input keyevent ${getKeyValue(item)}`);
            }

            // a following delay applies immediately, otherwise the last delay is used
            if (i < items.length && toInt(items[i]) <= 0) {
                await this.adapter.delay(delay);
            }
        }
    }

    /** Confirms a button: writes true and then false, both acknowledged */
    private async pulseButton(id: string): Promise<void> {
        try {
            await this.adapter.setStateAsync(`${this.deviceId}.${id}`, true, true);
            await this.adapter.setStateAsync(`${this.deviceId}.${id}`, false, true);
        } catch (e) {
            this.adapter.log.warn(`Cannot set ${this.deviceId}.${id}: ${(e as Error).message}`);
        }
    }

    /** Writes an acknowledged value if it differs from the current one. `undefined` and `null` are not written. */
    private async setValue(id: string, val: ioBroker.StateValue | undefined): Promise<void> {
        if (val === undefined || val === null) {
            return;
        }
        try {
            await this.adapter.setStateChangedAsync(`${this.deviceId}.${id}`, val, true);
        } catch (e) {
            this.adapter.log.warn(`Cannot set ${this.deviceId}.${id}: ${(e as Error).message}`);
        }
    }
}
