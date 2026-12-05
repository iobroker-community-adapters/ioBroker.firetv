import { Keycode } from 'adbkit';
import type { FireTvStateDefinition } from './types';

/** `common.states` of `sendKeyCode`: all key codes of adbkit, `{ 66: 'ENTER', ... }` */
function buildKeyCodeStates(): Record<string, string> {
    const states: Record<string, string> = {};
    for (const name of Object.keys(Keycode)) {
        // strip `KEYCODE_`
        states[Keycode[name]] = name.substring(8);
    }
    return states;
}

/**
 * The states that are created under every device, in the order of creation. Existing objects are never changed.
 *
 * Unless defined here, `common.read` and `common.write` are true and `common.role` is `state`.
 */
export const STATE_DEFINITIONS: readonly FireTvStateDefinition[] = [
    { id: 'online', val: false, common: { write: false } },
    { id: 'startApp', val: '', common: { desc: 'start an application e.g.: com.netflix.ninja/.MainActivity' } },
    { id: 'stopApp', val: '', common: { desc: 'stops an application e.g.: com.netflix.ninja' } },
    { id: 'sendKeyCode', val: 0, common: { states: buildKeyCodeStates() } },
    {
        id: 'sendKeyCodeArray',
        val: '',
        common: {
            desc: 'Can be an array of keys and delays. e.g.: 4000, DOWN, 100, DOWN, DOWN, LEFT, ENTER, 5000, LEFT',
        },
    },
    { id: 'reboot', val: false, common: {} },
    { id: 'screencap', val: false, common: {} },
    { id: 'result', val: '', common: { write: false } },
    { id: 'swapPower', val: false, common: {} },
    { id: 'on', val: false, common: {} },
    { id: 'state', val: '', common: {} },
    { id: 'shell', val: '', common: { desc: 'send an adb shell command' } },
    { id: 'text', val: '', common: { desc: 'send "text" to the device' } },
    { id: 'sendevent', val: '', common: {} },
    { id: 'audioPlaying', val: false, common: { write: false } },
    { id: 'updatePower', val: false, common: { write: true, read: false, role: 'button' } },
    { id: 'updateAudio', val: false, common: { write: true, read: false, role: 'button' } },

    { id: 'keys.enter', val: false, common: { code: Keycode.KEYCODE_ENTER } },
    { id: 'keys.left', val: false, common: { code: Keycode.KEYCODE_DPAD_LEFT } },
    { id: 'keys.right', val: false, common: { code: Keycode.KEYCODE_DPAD_RIGHT } },
    { id: 'keys.up', val: false, common: { code: Keycode.KEYCODE_DPAD_UP } },
    { id: 'keys.down', val: false, common: { code: Keycode.KEYCODE_DPAD_DOWN } },
    { id: 'keys.home', val: false, common: { code: Keycode.KEYCODE_HOME } },
    { id: 'keys.back', val: false, common: { code: Keycode.KEYCODE_BACK } },
    { id: 'keys.menu', val: false, common: { code: Keycode.KEYCODE_MENU } },
    { id: 'keys.escape', val: false, common: { code: Keycode.KEYCODE_ESCAPE } },
];

/** Key codes of the states in the channel `keys`: `enter` -> 66 */
export const KEY_CODES: ReadonlyMap<string, number> = new Map(
    STATE_DEFINITIONS.filter(def => def.id.startsWith('keys.') && def.common.code !== undefined).map(def => [
        def.id.substring(5),
        def.common.code as number,
    ]),
);

/** The state object for a definition. The name is the last part of the id. */
export function buildStateObject(def: FireTvStateDefinition): ioBroker.SettableStateObject {
    return {
        type: 'state',
        common: {
            name: def.id.split('.').pop() as string,
            role: 'state',
            read: true,
            write: true,
            ...def.common,
            type: typeof def.val as ioBroker.CommonType,
        },
        native: {},
    };
}

/**
 * The device object. `common.type` and `common.role` look odd for a device, but the JS version created devices (and
 * the channel `keys`) like this, so new devices look like the existing ones.
 */
export function buildDeviceObject(name: string): ioBroker.SettableDeviceObject {
    return {
        type: 'device',
        common: { name, type: 'string', role: 'device' } as ioBroker.DeviceCommon,
        native: {},
    };
}

/** The channel object, see `buildDeviceObject()` */
export function buildChannelObject(name: string): ioBroker.SettableChannelObject {
    return {
        type: 'channel',
        common: { name, type: 'string', role: 'channel' } as ioBroker.ChannelCommon,
        native: {},
    };
}
