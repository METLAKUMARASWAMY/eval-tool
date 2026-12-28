import { crc32, deflateRawSync } from "node:zlib";

export interface Entry { name: string; data?: string | Buffer; mode?: number; stored?: boolean }
/** A plain ZIP writer, so that a test can also make files that no normal program would make. */
export function zip(entries: Entry[] | Record<string, string | Buffer>): Buffer {
  const list = Array.isArray(entries) ? entries : Object.entries(entries).map(([name, data]) => ({ name, data }) as Entry);
  const parts: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const e of list) {
    const name = Buffer.from(e.name), data = Buffer.from(e.data ?? "");
    const body = e.stored ? data : deflateRawSync(data);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x800, 2); common.writeUInt16LE(e.stored ? 0 : 8, 4); common.writeUInt16LE(0x5c21, 8);
    common.writeUInt32LE(crc32(data), 10); common.writeUInt32LE(body.length, 14); common.writeUInt32LE(data.length, 18); common.writeUInt16LE(name.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(((e.mode ?? 0o100644) << 16) >>> 0, 6); tail.writeUInt32LE(at, 10);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), common, name, body]);
    central.push(Buffer.concat([Buffer.from("PK\x01\x02", "latin1"), Buffer.from([20, 3]), common, tail, name]));
    parts.push(local); at += local.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1"); end.writeUInt16LE(list.length % 65536, 8); end.writeUInt16LE(list.length % 65536, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, directory, end]);
}

/** A small Python project that is unlike that of any other word. `judges` scripts the fake server. */
export function project(word: string, judges = "", more: Record<string, string | Buffer> = {}): Buffer {
  const calls = Array.from({ length: 40 }, (_, n) => `    out.${word}_${n}(data.${word}${n * 7}, ${n})`).join("\n");
  return zip({ "README.md": `# ${word}\n${judges && `\nfake-judges: ${judges}\n`}`, "main.py": `def run(out, data):\n${calls}\n`, ...more });
}
