/* Spotify 搜索去广告 — 改 browsita 搜索响应 field 6 tag 去广告（配合 Spotify.snippet 使用）
 * 清理整理：Muse — 2026-12-29 由 Reukix 的 Surge 模块转 Quantumult X 原生；二进制 body 改 QX bodyBytes
 * 原作者：Reukix
 * 适配版本：2026.12.24.1（模块版本，2026-12-24）
 * [mitm] hostname = spclient.wg.spotify.com, *spclient.spotify.com, *-spclient.wg.spotify.com
 */

let body = new Uint8Array($response.bodyBytes);

function readVarint(buffer, offset) {
    let result = 0;
    let shift = 0;
    let pos = offset;

    while (true) {
        const byte = buffer[pos];
        const value = byte & 0x7F;
        result |= value << shift;

        pos++;

        if ((byte & 0x80) === 0) break;

        shift += 7;
    }

    return {
        value: result,
        length: pos - offset
    };
}

function parseField6(buffer) {
    for (let i = 0; i < MAX; i++) {
        if (buffer[i] === 0x32) {

            const { value, length } = readVarint(buffer, i + 1);

            console.log("找到 field 6:");
            console.log(`位置: ${i}`);
            console.log(`长度: ${value}`);
            console.log(`varint字节数: ${length}`);

            if (value > 12000) {

                buffer[i] = 0x7A;
                console.log("更改tag值去除广告");
                return {
                    offset: i,
                    dataLength: value,
                    varintLength: length,
                    totalLength: 1 + length + value
                };
            }
        }
    }
    return null;
}

let MAX = 666;
try { parseField6(body); } catch (_) {}
$done({ bodyBytes: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) });