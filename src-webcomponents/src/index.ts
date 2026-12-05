/**
 * `<iob-firetv-remote>`: a remote control for one Fire TV of the adapter firetv, for every host of web components
 * (vis-2, devices, Aura, admin).
 *
 * A key writes a state of the device with ack=false, like a script: the navigation keys and Back/Home/Menu their
 * `keys.*` state, Power `swapPower`, the media and volume keys their key code into `sendKeyCode`. The status line
 * shows the name of the device object and the states `online`, `on` and `audioPlaying`. So the adapter needs no
 * command of its own; only the list of devices in the settings comes from it (`sendTo` command `getDevices`).
 */
import { defineWebComponent, IobWebComponent } from '@iobroker/web-components/element';
import { ADAPTER, KEY_CODES, TAG } from './constants.ts';
import { WORDS } from './i18n.ts';
import { icon, type IconName } from './icons.ts';
import { STYLES } from './styles.ts';

interface RemoteSettings {
    [key: string]: string | number | boolean | undefined;
    /** e.g. `firetv.0` */
    instance?: string;
    /** The id of the device object below the instance: the normalized IP, e.g. `192_168_1_5` */
    device?: string;
    showStatus?: boolean;
}

/** A key: the state of the device it writes and the value */
interface Key {
    state: string;
    value: ioBroker.StateValue;
    icon: IconName;
    label: keyof typeof WORDS;
}

const KEYS = {
    power: { state: 'swapPower', value: true, icon: 'power', label: 'power' },
    up: { state: 'keys.up', value: true, icon: 'up', label: 'up' },
    down: { state: 'keys.down', value: true, icon: 'down', label: 'down' },
    left: { state: 'keys.left', value: true, icon: 'left', label: 'left' },
    right: { state: 'keys.right', value: true, icon: 'right', label: 'right' },
    back: { state: 'keys.back', value: true, icon: 'back', label: 'back' },
    home: { state: 'keys.home', value: true, icon: 'home', label: 'home' },
    menu: { state: 'keys.menu', value: true, icon: 'menu', label: 'menu' },
    rewind: { state: 'sendKeyCode', value: KEY_CODES.MEDIA_REWIND, icon: 'rewind', label: 'rewind' },
    playPause: { state: 'sendKeyCode', value: KEY_CODES.MEDIA_PLAY_PAUSE, icon: 'playPause', label: 'playPause' },
    forward: { state: 'sendKeyCode', value: KEY_CODES.MEDIA_FAST_FORWARD, icon: 'forward', label: 'forward' },
    volumeDown: { state: 'sendKeyCode', value: KEY_CODES.VOLUME_DOWN, icon: 'volumeDown', label: 'volumeDown' },
    mute: { state: 'sendKeyCode', value: KEY_CODES.VOLUME_MUTE, icon: 'mute', label: 'mute' },
    volumeUp: { state: 'sendKeyCode', value: KEY_CODES.VOLUME_UP, icon: 'volumeUp', label: 'volumeUp' },
} satisfies Record<string, Key>;

type KeyName = keyof typeof KEYS;

/** OK is the key `keys.enter`, with a text instead of an icon */
const OK_KEY = { state: 'keys.enter', value: true };

/** The keys below the pad, row by row */
const GRID_KEYS: KeyName[] = [
    'back',
    'home',
    'menu',
    'rewind',
    'playPause',
    'forward',
    'volumeDown',
    'mute',
    'volumeUp',
];

/** The id of the device object, e.g. `firetv.0.192_168_1_5`, or undefined without a device */
function deviceBase(settings: RemoteSettings): string | undefined {
    if (!settings.device) {
        return undefined;
    }
    const instance = String(settings.instance || `${ADAPTER}.0`).replace(/^system\.adapter\./, '');
    return `${instance}.${settings.device}`;
}

class FireTvRemote extends IobWebComponent<RemoteSettings> {
    readonly #shadow: ShadowRoot;
    /** The parts that change, after the remote was built */
    #parts: {
        root: HTMLElement;
        status: HTMLElement;
        dot: HTMLElement;
        name: HTMLElement;
        badge: HTMLElement;
    } | null = null;
    /** The language the labels were built in */
    #lang = '';

    public constructor() {
        super();
        this.#shadow = this.attachShadow({ mode: 'open' });
        this.#shadow.addEventListener('click', event => this.#onClick(event));
    }

    protected override getStateIds(settings: RemoteSettings): string[] {
        const base = deviceBase(settings);
        return base ? [`${base}.online`, `${base}.on`, `${base}.audioPlaying`] : [];
    }

    /** The device object, for its name */
    protected override getObjectIds(settings: RemoteSettings): string[] {
        const base = deviceBase(settings);
        return base ? [base] : [];
    }

    protected override render(): void {
        const base = deviceBase(this.settings);
        if (!base && !this.editMode) {
            this.#parts = null;
            this.#shadow.innerHTML = `<style>${STYLES}</style><div class="root"><div class="empty"></div></div>`;
            this.#shadow.querySelector('.empty')!.textContent = this.text(WORDS.selectDevice);
            return;
        }
        if (!this.#parts || this.#lang !== this.systemLang) {
            this.#build();
        }
        const parts = this.#parts!;

        const val = (state: string): ioBroker.StateValue | undefined =>
            base ? this.states[`${base}.${state}`]?.val : undefined;
        const offline = val('online') === false;
        const on = val('on') === true;

        parts.root.classList.toggle('edit', this.editMode);
        parts.root.classList.toggle('unavailable', offline);
        parts.status.classList.toggle('compact', this.settings.showStatus === false);
        parts.dot.classList.toggle('on', on && !offline);
        parts.dot.classList.toggle('offline', offline);
        parts.dot.title = this.text(offline ? WORDS.offline : on ? WORDS.on : WORDS.off);

        const object = base ? this.objects[base] : null;
        parts.name.textContent = this.text(object?.common?.name) || this.settings.device || this.text(WORDS.name);
        parts.badge.classList.toggle('offline', offline);
        parts.badge.textContent = offline
            ? this.text(WORDS.offline)
            : val('audioPlaying') === true
              ? this.text(WORDS.playing)
              : '';
    }

    /** The static part of the remote, with the labels in the language of the system */
    #build(): void {
        this.#lang = this.systemLang;
        const button = (name: KeyName, className: string): string => {
            const label = this.#escape(this.text(WORDS[KEYS[name].label]));
            return `<button type="button" class="${className}" data-key="${name}" title="${label}" aria-label="${label}">${icon(KEYS[name].icon)}</button>`;
        };
        const ok = this.#escape(this.text(WORDS.ok));
        this.#shadow.innerHTML = `<style>${STYLES}</style>
<div class="root"><div class="remote">
    <div class="status"><span class="dot"></span><span class="name"></span><span class="badge"></span>${button('power', 'power')}</div>
    <div class="pad">
        ${button('up', 'arrow up')}${button('left', 'arrow left')}
        <button type="button" class="ok" data-key="ok" title="${ok}" aria-label="${ok}">${ok}</button>
        ${button('right', 'arrow right')}${button('down', 'arrow down')}
    </div>
    <div class="keys">${GRID_KEYS.map(name => button(name, 'key')).join('')}</div>
</div></div>`;
        const part = (selector: string): HTMLElement => this.#shadow.querySelector<HTMLElement>(selector)!;
        this.#parts = {
            root: part('.root'),
            status: part('.status'),
            dot: part('.dot'),
            name: part('.name'),
            badge: part('.badge'),
        };
    }

    #onClick(event: Event): void {
        const base = deviceBase(this.settings);
        if (this.editMode || !base) {
            return;
        }
        const target = event.target instanceof Element ? event.target.closest<HTMLElement>('button[data-key]') : null;
        const name = target?.dataset.key;
        const key = name === 'ok' ? OK_KEY : name && name in KEYS ? KEYS[name as KeyName] : undefined;
        if (key) {
            // the adapter resets the `keys.*` states and `swapPower` to false itself
            this.setState(`${base}.${key.state}`, key.value).catch(() => {
                // the status line shows when the device is not reachable
            });
        }
    }

    #escape(text: string): string {
        return text.replace(/[&<>"]/g, char => `&#${char.charCodeAt(0)};`);
    }
}

defineWebComponent(TAG, FireTvRemote);
