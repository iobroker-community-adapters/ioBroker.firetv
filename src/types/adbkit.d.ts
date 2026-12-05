// Minimal typings for adbkit 2.x (the package ships none). Only what this adapter uses is declared.
// Every method of the client returns a Bluebird promise, which can be awaited like a native one.
declare module 'adbkit' {
    import type { EventEmitter } from 'node:events';
    import type { Readable } from 'node:stream';

    export interface ClientOptions {
        /** Host of the adb server */
        host?: string;
        /** Port of the adb server, default 5037 */
        port?: number;
        /** adb executable, used to start the server if it is not running */
        bin?: string;
    }

    export interface Device {
        /** Serial, `<ip>:<port>` for devices connected over TCP */
        id: string;
        /** `device`, `offline`, `unauthorized`, ... */
        type: string;
    }

    export interface Tracker extends EventEmitter {
        on(event: 'add' | 'remove', listener: (device: Device) => void): this;
        on(event: 'change', listener: (device: Device, oldDevice: Device) => void): this;
        on(event: 'end', listener: () => void): this;
        on(event: 'error', listener: (err: Error) => void): this;
        end(): this;
    }

    export interface Client {
        version(): Promise<number>;
        /** Resolves with the serial of the connected device, `<host>:<port>` */
        connect(host: string, port?: number | string): Promise<string>;
        disconnect(host: string, port?: number | string): Promise<string>;
        listDevices(): Promise<Device[]>;
        trackDevices(): Promise<Tracker>;
        getState(serial: string): Promise<string>;
        /** Flat object: the keys contain dots, like `dhcp.eth0.ipaddress` */
        getProperties(serial: string): Promise<Record<string, string>>;
        shell(serial: string, command: string): Promise<Readable>;
        reboot(serial: string): Promise<boolean>;
        screencap(serial: string): Promise<Readable>;
        framebuffer(serial: string, format?: string): Promise<Readable>;
        /** Resolves with the port the device listens on afterwards */
        tcpip(serial: string, port?: number): Promise<number>;
        waitForDevice(serial: string): Promise<string>;
    }

    export function createClient(options?: ClientOptions): Client;

    /** `KEYCODE_ENTER` -> 66, ... */
    export const Keycode: Readonly<Record<string, number>>;

    export const util: {
        readAll(stream: Readable): Promise<Buffer>;
    };
}
