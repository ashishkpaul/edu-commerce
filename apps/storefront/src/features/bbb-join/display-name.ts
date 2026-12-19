export const DISPLAY_NAME_MIN = 2;
export const DISPLAY_NAME_MAX = 50;

/**
 * The same rule as the server: control characters and angle brackets removed, spaces collapsed, and a name that
 * is then too short or too long is refused rather than cut. The server checks again.
 */
export function cleanDisplayName(raw: string): string | null {
    const name = raw.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
    return name.length >= DISPLAY_NAME_MIN && name.length <= DISPLAY_NAME_MAX ? name : null;
}
