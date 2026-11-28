/* A JSON file that survives a torn write (power cut mid-save).
 *
 * The platform has no rename (src/platform/platform.ts: read, write, exists,
 * ensureDir, removeDir), so the write cannot be atomic. Instead the previous
 * good copy is kept as `<path>.bak` before the main file is rewritten: a write
 * torn in the main file leaves the .bak intact, and one torn in the .bak leaves
 * the main file untouched. A load that cannot parse the main file reads the
 * .bak. setlists.json and devices.json are the users. */

import { platform } from '../platform/index.js';

export interface FileIo {
    readFile(path: string): string | null;
    writeFile(path: string, content: string): boolean;
}

export const BAK = '.bak';

function parses(raw: string | null): raw is string {
    if (!raw) return false;
    try { JSON.parse(raw); return true; } catch { return false; }
}

/** The file's text: the main file when it parses, else the .bak, else null. */
export function safeRead(path: string, io: FileIo = platform): string | null {
    let main: string | null = null;
    try { main = io.readFile(path); } catch { /* none */ }
    if (parses(main)) return main;
    let bak: string | null = null;
    try { bak = io.readFile(path + BAK); } catch { /* none */ }
    return parses(bak) ? bak : main;
}

/** Keep the previous good copy as .bak, then write the new one. */
export function safeWrite(path: string, content: string, io: FileIo = platform): boolean {
    let prev: string | null = null;
    try { prev = io.readFile(path); } catch { /* none */ }
    if (parses(prev)) io.writeFile(path + BAK, prev);
    return io.writeFile(path, content);
}
