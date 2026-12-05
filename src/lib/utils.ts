import { lstatSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { Keycode } from 'adbkit';
import type { FireTvDeviceConfig } from './types';

export const IS_WIN = process.platform === 'win32';

/** Install location of "Minimal ADB and Fastboot" on Windows, tried when the configured path does not exist */
export const DEFAULT_MINIMAL_ADB_AND_FASTBOOT = 'C:/Program Files (x86)/Minimal ADB and Fastboot/adb.exe';

/** Shortcuts for `startApp` / `stopApp` (compared in lower case) */
export const KNOWN_APP_PATHS: ReadonlyMap<string, string> = new Map([
    ['kodi', 'org.xbmc.kodi/.Splash'],
    ['xbmc', 'org.xbmc.kodi/.Splash'],
    ['netflix', 'com.netflix.ninja'],
    ['tvnow', 'de.cbc.tvnow.firetv/de.cbc.tvnowfiretv.MainActivity'],
    ['nowtv', 'de.cbc.tvnow.firetv/de.cbc.tvnowfiretv.MainActivity'],
    ['zdf', 'com.zdf.android.mediathek'],
    ['ard', 'com.daserste.daserste'],
    ['daserste', 'com.daserste.daserste'],
]);

/** An element of a key sequence in quotes is sent as text: `"Hello"`. (The `|` in the class is a legacy typo, kept.) */
export const RE_INPUT_KEY = /^["'](.*)["|']$/;

const NAME_REPLACEMENTS: Readonly<Record<string, string>> = {
    ä: 'ae',
    ü: 'ue',
    ö: 'oe',
    Ä: 'Ae',
    Ö: 'Oe',
    Ü: 'Ue',
    ß: 'ss',
    ' ': '_',
    '.': '_',
};

/** Builds an object id fragment from an IP or name: `192.168.1.5` -> `192_168_1_5` */
export function normalizedName(name: string): string {
    return name.replace(/[\u00e4\u00fc\u00f6\u00c4\u00d6\u00dc\u00df .]/g, char => NAME_REPLACEMENTS[char]);
}

/**
 * Integer value like the JS operator `~~`: `'4000'` -> 4000, `'DOWN'` -> 0, `' 66 '` -> 66.
 * Used to tell delays and key codes from key names in key sequences.
 */
export function toInt(value: unknown): number {
    return ~~(value as number);
}

/** Resolves a key of a key sequence: a number, `ENTER`, `KEYCODE_ENTER` or a D-pad direction like `LEFT` */
export function getKeyValue(key: string): number | undefined {
    const val = toInt(key);
    if (val) {
        return val;
    }
    key = key.replace(/"|'|\s/g, '').toUpperCase();

    return Keycode[key] ?? Keycode[`KEYCODE_DPAD_${key}`] ?? Keycode[`KEYCODE_${key}`];
}

/** `input text` needs the blanks as `%s` */
export function normalizeInputText(text: string): string {
    return text.replace(/\s/g, '%s');
}

/** True if the path is a file. Symbolic links are not followed (`lstat`). */
export function existFile(fileName: string | undefined): boolean {
    try {
        return lstatSync(fileName as string).isFile();
    } catch {
        return false;
    }
}

/** Looks for the adb executable in all directories of PATH whose name contains "adb" */
export function findAdbInPath(): string | undefined {
    const exe = IS_WIN ? 'adb.exe' : 'adb';
    for (const dir of (process.env.PATH || '').split(delimiter)) {
        if (dir.toLowerCase().includes('adb')) {
            const fileName = join(dir, exe);
            if (existFile(fileName)) {
                return fileName;
            }
        }
    }
    return undefined;
}

/**
 * Removes devices whose IP appeared earlier in the list, in place.
 *
 * @returns true if a device was removed
 */
export function removeDuplicateIps(devices: FireTvDeviceConfig[]): boolean {
    const oldLength = devices.length;
    for (let i = 0; i < devices.length; i++) {
        for (let j = i + 1; j < devices.length; j++) {
            if (devices[j].ip === devices[i].ip) {
                devices.splice(j, 1);
                j--;
            }
        }
    }
    return oldLength !== devices.length;
}
