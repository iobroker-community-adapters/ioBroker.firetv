/**
 * The styles in the shadow root. The remote fills the box of the host and scales with it: `--u` is the size of one
 * key with its gap, taken from the container (never measured). Upright it is one column - status, pad, keys; from an
 * aspect ratio of 1.1 the pad and the keys stand side by side.
 *
 * Colors and font come from the theme of the host (`--iob-*`, set by the base class); the background stays
 * transparent.
 */
export const STYLES = `
:host {
    display: block;
    width: 100%;
    height: 100%;
}
.root {
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    container-type: size;
    color: var(--iob-text, inherit);
    font-family: var(--iob-font-family, inherit);
    user-select: none;
    -webkit-user-select: none;
    -webkit-tap-highlight-color: transparent;
}
.root.edit {
    /* the host selects and moves the element in its editor */
    pointer-events: none;
}
.remote {
    /* upright: 3.3 units wide, 7.4 units high */
    --u: min(29cqw, 13cqh);
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    display: grid;
    grid-template-areas: 'status' 'pad' 'keys';
    align-content: center;
    justify-content: center;
    justify-items: center;
    gap: calc(var(--u) * 0.25);
    padding: calc(var(--u) * 0.15);
}
@container (aspect-ratio > 11 / 10) {
    .remote {
        /* side by side: 6.55 units wide, 4.15 units high */
        --u: min(14.8cqw, 23.5cqh);
        grid-template-areas: 'status status' 'pad keys';
        align-items: center;
    }
}
.status {
    grid-area: status;
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 0.15);
    font-size: calc(var(--u) * 0.24);
    line-height: 1.2;
}
.status.compact {
    justify-content: flex-end;
}
.status.compact .dot,
.status.compact .name,
.status.compact .badge {
    display: none;
}
.dot {
    flex: none;
    width: calc(var(--u) * 0.16);
    height: calc(var(--u) * 0.16);
    border-radius: 50%;
    background: var(--iob-divider);
}
.dot.on {
    background: var(--iob-success);
}
.dot.offline {
    background: var(--iob-error);
}
.name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
}
.badge {
    flex: none;
    color: var(--iob-text-secondary);
    font-size: 0.85em;
    white-space: nowrap;
}
.badge.offline {
    color: var(--iob-error);
}
button {
    appearance: none;
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    border: none;
    outline: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: inherit;
    font: inherit;
    cursor: pointer;
    background: transparent;
    transition:
        transform 0.08s,
        background-color 0.15s;
}
button svg {
    width: 55%;
    height: 55%;
}
button:hover {
    background-color: color-mix(in srgb, currentColor 15%, transparent);
}
button:active {
    transform: scale(0.92);
}
button:focus-visible {
    box-shadow: 0 0 0 2px var(--iob-primary);
}
.power {
    flex: none;
    width: calc(var(--u) * 0.62);
    height: calc(var(--u) * 0.62);
    margin-left: auto;
    border-radius: 50%;
    color: var(--iob-error);
    background-color: color-mix(in srgb, currentColor 12%, transparent);
}
.pad {
    grid-area: pad;
    width: calc(var(--u) * 3);
    height: calc(var(--u) * 3);
    border-radius: 50%;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    grid-template-rows: repeat(3, minmax(0, 1fr));
    grid-template-areas: '. up .' 'left ok right' '. down .';
    background-color: color-mix(in srgb, currentColor 7%, transparent);
}
.pad .arrow {
    width: 100%;
    height: 100%;
    border-radius: 50%;
}
.pad .up {
    grid-area: up;
}
.pad .down {
    grid-area: down;
}
.pad .left {
    grid-area: left;
}
.pad .right {
    grid-area: right;
}
.pad .ok {
    grid-area: ok;
    place-self: center;
    width: calc(var(--u) * 0.95);
    height: calc(var(--u) * 0.95);
    border-radius: 50%;
    color: var(--iob-primary-contrast);
    background-color: var(--iob-primary);
    font-size: calc(var(--u) * 0.26);
    font-weight: 600;
}
.pad .ok:hover {
    background-color: color-mix(in srgb, var(--iob-primary) 85%, white);
}
.keys {
    grid-area: keys;
    display: grid;
    grid-template-columns: repeat(3, var(--u));
    grid-auto-rows: var(--u);
    place-items: center;
}
.key {
    width: calc(var(--u) * 0.82);
    height: calc(var(--u) * 0.82);
    border-radius: 50%;
    background-color: color-mix(in srgb, currentColor 9%, transparent);
}
.unavailable .pad,
.unavailable .keys {
    opacity: 0.45;
}
.empty {
    box-sizing: border-box;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1em;
    text-align: center;
    color: var(--iob-text-secondary);
    font-size: max(12px, 5cqmin);
}
`;
