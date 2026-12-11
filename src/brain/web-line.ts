/* The web manager's door as one text line for the SETLISTS screen. Pure. */

/** `info` = host `web_info()` ("<port>|<pin>", null while the server is off) -> "PIN 4711  WEB :7750" ('' when off). */
export function webLine(info: string | null): string {
    if (!info) return '';
    const [port, pin] = info.split('|');
    return 'PIN ' + pin + '  WEB :' + port;
}
