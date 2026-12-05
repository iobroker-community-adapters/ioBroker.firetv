import type { AdapterInstance } from '@iobroker/adapter-core';
import {
    DeviceManagement,
    type ActionContext,
    type ControlState,
    type DeviceAction,
    type DeviceControl,
    type DeviceDetails,
    type DeviceInfo,
    type DeviceLoadContext,
    type DeviceRefreshResponse,
    type ErrorResponse,
    type InstanceDetails,
    type InstanceRefreshResponse,
} from '@iobroker/dm-utils';
import { Keycode } from 'adbkit';
import { format, TEXTS as T } from './dmTexts';
import type { FireTv } from './fireTv';
import type { FireTvDeviceConfig } from './types';
import { KNOWN_APP_PATHS, normalizedName } from './utils';

/** What the device manager needs from the adapter */
export interface FireTvService {
    /** The configured devices, enabled or not */
    devices(): readonly FireTvDeviceConfig[];
    /** The started device of an enabled configuration */
    getFireTv(deviceId: string): FireTv | undefined;
    /** Fire TVs in the network that are not configured yet */
    discover(): Promise<FireTvDeviceConfig[]>;
    /**
     * Changes the configured devices. Written a moment later, after the answer to the GUI: writing the configuration
     * restarts the instance.
     */
    changeDevices(change: (devices: FireTvDeviceConfig[]) => void): void;
}

/** Material icons as `data:` URLs: the GUI draws them inline, so `currentColor` follows the theme */
function svgIcon(path: string): string {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="${path}"/></svg>`;
    return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

const ICON_HOME = svgIcon('M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z');
const ICON_BACK = svgIcon('M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z');
const ICON_APPS = svgIcon(
    'M4 8h4V4H4v4zm6 12h4v-4h-4v4zm-6 0h4v-4H4v4zm0-6h4v-4H4v4zm6 0h4v-4h-4v4zm6-10v4h4V4h-4zm-6 4h4V4h-4v4zm6 6h4v-4h-4v4zm0 6h4v-4h-4v4z',
);
const ICON_KEYBOARD = svgIcon(
    'M20 5H4c-1.1 0-1.99.9-1.99 2L2 17c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm-9 3h2v2h-2V8zm0 3h2v2h-2v-2zM8 8h2v2H8V8zm0 3h2v2H8v-2zm-1 2H5v-2h2v2zm0-3H5V8h2v2zm9 7H8v-2h8v2zm0-4h-2v-2h2v2zm0-3h-2V8h2v2zm3 3h-2v-2h2v2zm0-3h-2V8h2v2z',
);

/** After play/pause, `audioPlaying` is asked again this much later: the app needs a moment */
const AUDIO_UPDATE_DELAY = 2000;

/**
 * The devices of the instance in the device manager of admin (and in ioBroker.devices).
 *
 * The card of a device shows whether it is connected and switched on, and has the power switch and the most
 * important keys. They write the states of the device, so they work exactly like a script writing them. The
 * actions add, rename, enable, disable and remove devices: they change `native.devices`, which restarts the
 * instance.
 */
export class FireTvDeviceManagement extends DeviceManagement {
    public constructor(
        adapter: AdapterInstance,
        private readonly service: FireTvService,
    ) {
        // `info.deviceManager`: the state for the messages to the GUI (instanceObjects in io-package.json)
        super(adapter, true);
    }

    protected override getInstanceInfo(): InstanceDetails {
        return {
            apiVersion: 'v3',
            communicationStateId: 'info.deviceManager',
            identifierLabel: T.ip,
            actions: [
                {
                    id: 'discover',
                    icon: 'search',
                    title: T.findDevices,
                    description: T.findDevicesHelp,
                    // the mDNS search takes 4 s
                    timeout: 30000,
                    handler: context => this.discover(context),
                },
                {
                    id: 'add',
                    icon: 'add',
                    title: T.addDevice,
                    description: T.addDeviceHelp,
                    handler: context => this.addDevice(context),
                },
            ],
        };
    }

    protected override loadDevices(context: DeviceLoadContext<string>): void {
        const devices = this.service.devices();
        context.setTotalDevices(devices.length);
        for (const device of devices) {
            context.addDevice(this.deviceInfo(device));
        }
    }

    protected override getDeviceDetails(id: string): DeviceDetails<string> | null {
        const device = this.findDevice(id);
        if (!device) {
            return null;
        }
        const fireTv = device.enabled ? this.service.getFireTv(id) : undefined;
        const info = fireTv?.info ?? {};
        const items: Record<string, { type: 'staticInfo'; label: ioBroker.Translated; data: string; xs: 12 }> = {};
        const add = (key: string, label: ioBroker.Translated, value: string | number | undefined): void => {
            items[key] = {
                type: 'staticInfo',
                label,
                data: value === undefined || value === '' ? '-' : String(value),
                xs: 12,
            };
        };
        add('name', T.name, device.name || device.ip);
        add('ip', T.ip, device.ip);
        if (!device.enabled) {
            add('disabled', T.disabled, '✓');
        }
        add('model', T.model, info.model);
        add('manufacturer', T.manufacturer, info.manufacturer);
        add('androidVersion', T.androidVersion, info.androidVersion);
        add('apiLevel', T.apiLevel, info.apiLevel);
        add('adbVersion', T.adbVersion, info.adbVersion);
        add('serial', T.serial, fireTv?.connectedSerial);
        return {
            id,
            schema: { type: 'panel', items },
        };
    }

    private deviceInfo(device: FireTvDeviceConfig): DeviceInfo<string> {
        const id = normalizedName(device.ip);
        const base = `${this.adapter.namespace}.${id}`;
        const actions: DeviceAction<string>[] = [];
        if (device.enabled) {
            actions.push(
                {
                    id: 'startApp',
                    icon: ICON_APPS,
                    description: T.startApp,
                    handler: (deviceId, context) => this.startApp(deviceId, context),
                },
                {
                    id: 'sendText',
                    icon: ICON_KEYBOARD,
                    description: T.sendText,
                    inputBefore: { label: T.text, type: 'text' },
                    handler: (deviceId, _context, options) => this.sendText(deviceId, options?.value),
                },
                {
                    id: 'reboot',
                    icon: 'refresh',
                    description: T.reboot,
                    confirmation: T.rebootConfirm,
                    handler: async deviceId => {
                        await this.write(`${this.base(deviceId)}.reboot`, true);
                        return { refresh: 'none' };
                    },
                },
                // reserved name: also called by a click on the "enabled" sign of the card
                {
                    id: 'disable',
                    icon: 'pause',
                    description: T.disable,
                    handler: (deviceId, context) => this.setEnabled(deviceId, false, context),
                },
            );
        } else {
            actions.push({
                id: 'enable',
                icon: 'play',
                description: T.enable,
                handler: (deviceId, context) => this.setEnabled(deviceId, true, context),
            });
        }
        actions.push(
            {
                id: 'rename',
                icon: 'rename',
                description: T.rename,
                handler: (deviceId, context) => this.rename(deviceId, context),
            },
            {
                id: 'delete',
                icon: 'delete',
                description: T.remove,
                confirmation: T.removeConfirm,
                handler: (deviceId, context) => this.remove(deviceId, context),
            },
        );

        return {
            id,
            identifier: device.ip,
            name: device.name || device.ip,
            icon: 'tv',
            manufacturer: 'Amazon',
            enabled: device.enabled,
            status: device.enabled
                ? { connection: { stateId: `${base}.online`, mapping: { true: 'connected', false: 'disconnected' } } }
                : 'disconnected',
            indicators: device.enabled
                ? [
                      {
                          id: 'power',
                          value: { stateId: `${base}.on` },
                          icon: 'socket',
                          levels: [
                              { value: true, color: 'ok', tooltip: T.on },
                              { color: 'inactive', tooltip: T.off },
                          ],
                          hideIfEmpty: false,
                          order: 1,
                      },
                  ]
                : undefined,
            controls: device.enabled ? this.controlsOf(id) : undefined,
            hasDetails: true,
            actions,
        };
    }

    /** The power switch and the keys a remote needs most; the web component `<iob-firetv-remote>` has them all */
    private controlsOf(id: string): DeviceControl<string>[] {
        const base = this.base(id);
        const key = (code: number) => (): Promise<ioBroker.State | ErrorResponse> =>
            this.write(`${base}.sendKeyCode`, code);
        const getStateHandler = async (_deviceId: string, controlId: string): Promise<ioBroker.State | ErrorResponse> =>
            (await this.adapter.getForeignStateAsync(
                `${base}.${controlId === 'playPause' ? 'audioPlaying' : controlId}`,
            )) ?? this.state(null);

        return [
            {
                id: 'on',
                type: 'switch',
                label: T.power,
                stateId: `${base}.on`,
                // the adapter presses the power key if the device is not in this state yet
                handler: (_deviceId, _controlId, value) => this.write(`${base}.on`, !!value),
                getStateHandler,
            },
            {
                id: 'playPause',
                type: 'icon',
                icon: 'play',
                label: T.playPause,
                stateId: `${base}.audioPlaying`,
                handler: async () => {
                    const result = await this.write(`${base}.sendKeyCode`, Keycode.KEYCODE_MEDIA_PLAY_PAUSE);
                    // `audioPlaying` is not polled: ask again when the app has reacted
                    this.adapter.setTimeout(() => {
                        this.adapter.setForeignState(`${base}.updateAudio`, true, false);
                    }, AUDIO_UPDATE_DELAY);
                    return result;
                },
                getStateHandler,
            },
            {
                id: 'rewind',
                type: 'button',
                icon: 'previous',
                label: T.rewind,
                handler: key(Keycode.KEYCODE_MEDIA_REWIND),
            },
            {
                id: 'forward',
                type: 'button',
                icon: 'next',
                label: T.forward,
                handler: key(Keycode.KEYCODE_MEDIA_FAST_FORWARD),
            },
            {
                id: 'back',
                type: 'button',
                icon: ICON_BACK,
                label: T.back,
                handler: () => this.write(`${base}.keys.back`, true),
            },
            {
                id: 'home',
                type: 'button',
                icon: ICON_HOME,
                label: T.home,
                handler: () => this.write(`${base}.keys.home`, true),
            },
        ];
    }

    private async discover(context: ActionContext): Promise<InstanceRefreshResponse> {
        const found = await this.service.discover();
        if (!found.length) {
            await context.showMessage(T.noNewDevice);
            return { refresh: false };
        }
        this.service.changeDevices(devices => {
            for (const device of found) {
                if (!devices.some(existing => existing.ip === device.ip)) {
                    devices.push(device);
                }
            }
        });
        await context.showMessage(format(T.added, found.map(device => `${device.name} (${device.ip})`).join(', ')));
        return { refresh: true };
    }

    private async addDevice(context: ActionContext): Promise<InstanceRefreshResponse> {
        const data = await context.showForm(
            {
                type: 'panel',
                items: {
                    ip: { type: 'text', label: T.ip, validator: '!!data.ip', validatorNoSaveOnError: true, xs: 12 },
                    name: { type: 'text', label: T.name, xs: 12 },
                },
            },
            { title: T.addDevice, buttons: ['cancel', 'apply'] },
        );
        const ip = String(data?.ip ?? '').trim();
        if (!ip) {
            return { refresh: false };
        }
        if (this.service.devices().some(device => device.ip === ip)) {
            await context.showMessage(format(T.alreadyConfigured, ip));
            return { refresh: false };
        }
        const name = String(data?.name ?? '').trim() || ip;
        this.service.changeDevices(devices => {
            devices.push({ enabled: true, name, ip });
        });
        await context.showMessage(format(T.added, `${name} (${ip})`));
        return { refresh: true };
    }

    private async startApp(id: string, context: ActionContext): Promise<DeviceRefreshResponse<string>> {
        const data = await context.showForm(
            {
                type: 'panel',
                items: {
                    app: {
                        type: 'autocomplete',
                        label: T.app,
                        help: T.appHelp,
                        freeSolo: true,
                        options: [...KNOWN_APP_PATHS.keys()],
                        xs: 12,
                    },
                },
            },
            { title: T.startApp, buttons: ['cancel', 'apply'] },
        );
        const app = String(data?.app ?? '').trim();
        if (app) {
            await this.write(`${this.base(id)}.startApp`, app);
        }
        return { refresh: 'none' };
    }

    private async sendText(id: string, text: unknown): Promise<DeviceRefreshResponse<string>> {
        if ((typeof text === 'string' && text) || typeof text === 'number') {
            await this.write(`${this.base(id)}.text`, String(text));
        }
        return { refresh: 'none' };
    }

    private async setEnabled(
        id: string,
        enabled: boolean,
        context: ActionContext,
    ): Promise<DeviceRefreshResponse<string>> {
        this.service.changeDevices(devices => {
            const device = devices.find(entry => normalizedName(entry.ip) === id);
            if (device) {
                device.enabled = enabled;
            }
        });
        await context.showMessage(T.saved);
        return { refresh: 'devices' };
    }

    private async rename(id: string, context: ActionContext): Promise<DeviceRefreshResponse<string>> {
        const device = this.findDevice(id);
        const data = await context.showForm(
            { type: 'panel', items: { name: { type: 'text', label: T.name, xs: 12 } } },
            { title: T.rename, buttons: ['cancel', 'apply'], data: { name: device?.name ?? '' } },
        );
        const name = String(data?.name ?? '').trim();
        if (!device || !name || name === device.name) {
            return { refresh: 'none' };
        }
        // the device object keeps the name it was created with otherwise
        if (await this.adapter.getObjectAsync(id)) {
            await this.adapter.extendObjectAsync(id, { common: { name } });
        }
        this.service.changeDevices(devices => {
            const entry = devices.find(candidate => normalizedName(candidate.ip) === id);
            if (entry) {
                entry.name = name;
            }
        });
        await context.showMessage(T.saved);
        return { refresh: 'devices' };
    }

    private async remove(id: string, context: ActionContext): Promise<DeviceRefreshResponse<string>> {
        // the objects are deleted on the next start, by deleteOrphanedDevices()
        this.service.changeDevices(devices => {
            const index = devices.findIndex(entry => normalizedName(entry.ip) === id);
            if (index !== -1) {
                devices.splice(index, 1);
            }
        });
        await context.showMessage(T.saved);
        return { refresh: 'devices' };
    }

    private findDevice(id: string): FireTvDeviceConfig | undefined {
        return this.service.devices().find(device => normalizedName(device.ip) === id);
    }

    private base(id: string): string {
        return `${this.adapter.namespace}.${id}`;
    }

    /** Writes a command (ack=false), like a script; answers the state for a control */
    private async write(id: string, val: ioBroker.StateValue): Promise<ioBroker.State | ErrorResponse> {
        try {
            await this.adapter.setForeignStateAsync(id, val, false);
        } catch (e) {
            return { error: { code: 500, message: (e as Error).message } };
        }
        return this.state(val);
    }

    private state(val: ControlState): ioBroker.State {
        const now = Date.now();
        return { val, ack: true, ts: now, lc: now, from: `system.adapter.${this.adapter.namespace}` };
    }
}
