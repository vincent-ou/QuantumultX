/* Spotify 歌词 — 歌词补全与双语翻译，无官方歌词时网易云/LRCLIB 补、翻译走网易云译文或 Google 翻译（配合 Spotify.snippet 使用）
 * 清理整理：Muse — 2026-12-29 由 Reukix 的 Surge 模块转 Quantumult X 原生；参数写死歌词开/中文翻译开，存储改 $prefs、请求改 $task.fetch、二进制改 bodyBytes；翻译只送非空去重行、行数对不上拆半重试；alternatives 语言码改 z1（旧版实证，zh 不显示）；网易云译文优先、Google/MyMemory 兜底；响应带修正后的 status/headers（只回 bodyBytes 时原 Content-Encoding/Content-Type 残留会让 App 解析失败、歌词消失）
 * 原作者：Reukix
 * 适配版本：2026.12.24.1（模块版本，2026-12-24）
 * [mitm] hostname = spclient.wg.spotify.com, *spclient.spotify.com, *-spclient.wg.spotify.com
 */

// Spotify lyrics: one response pipeline, native wire format, independent cache.
(() => {
  const KEY = "Spotify.Lyrics.v1";
  const DAY = 86400000;
  const MAX_LINES = 500;
  const now = () => Date.now();
  const args = { Lyrics: "true", Translate: "true", TargetLanguage: "zh-CN" }; // QX 版写死：歌词补全开、中文翻译开
  const enabled = args.Lyrics !== "false";
  const translate = args.Translate !== "false";
  const target = /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(args.TargetLanguage || "") ? args.TargetLanguage : "zh-CN";
  const url = String($request.url || "");
  const deadline = now() + (/\/scrollsita\//.test(url) ? 3500 : 15000);

  function bytes(value) {
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (typeof value === "string") return utf8(value);
    throw new Error("unsupported body");
  }
  function utf8(value) {
    const out = [];
    for (const character of String(value)) {
      let c = character.codePointAt(0);
      if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
      if (c < 128) out.push(c);
      else if (c < 2048) out.push(192 | c >> 6, 128 | c & 63);
      else if (c < 65536) out.push(224 | c >> 12, 128 | c >> 6 & 63, 128 | c & 63);
      else out.push(240 | c >> 18, 128 | c >> 12 & 63, 128 | c >> 6 & 63, 128 | c & 63);
    }
    return new Uint8Array(out);
  }
  function text(value) {
    if (value.length > 131072) throw new Error("oversized text");
    return decodeURIComponent(Array.from(value, c => "%" + c.toString(16).padStart(2, "0")).join(""));
  }
  function join(parts) {
    const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
  }
  function integer(value) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error("invalid integer");
    const out = [];
    do { const b = value % 128; value = Math.floor(value / 128); out.push(b | (value ? 128 : 0)); } while (value);
    return new Uint8Array(out);
  }
  const blob = (n, value) => join([integer(n * 8 + 2), integer(value.length), value]);
  const string = (n, value) => blob(n, utf8(value));
  const scalar = (n, value) => join([integer(n * 8), integer(value)]);
  function int32(n, value) {
    const encoded = integer(value >>> 0);
    if (value >= 0) return join([integer(n * 8), encoded]);
    // Negative int32 values are sign-extended to a ten-byte protobuf varint.
    encoded[4] |= 0xf0;
    return join([integer(n * 8), encoded, new Uint8Array([255, 255, 255, 255, 1])]);
  }
  function fields(input) {
    let offset = 0;
    function read(limit) {
      let value = 0;
      for (let i = 0; i < limit; i++) {
        if (offset >= input.length) throw new Error("truncated protobuf");
        const b = input[offset++];
        if (i === 9 && b > 1) throw new Error("scalar overflow");
        value += (b & 127) * 2 ** (7 * i);
        if (b < 128) return value;
      }
      throw new Error("invalid varint");
    }
    const result = [];
    while (offset < input.length) {
      const start = offset, tag = read(5), number = Math.floor(tag / 8), wire = tag % 8;
      if (!number || tag > 0xffffffff) throw new Error("invalid tag");
      let payload, value;
      if (wire === 0) value = read(10);
      else if (wire === 1 || wire === 5) offset += wire === 1 ? 8 : 4;
      else if (wire === 2) {
        const length = read(5);
        if (length > input.length - offset) throw new Error("invalid length");
        payload = input.subarray(offset, offset + length); offset += length;
      } else throw new Error("unsupported protobuf wire");
      if (offset > input.length) throw new Error("truncated field");
      result.push({ number, wire, value, payload, raw: input.subarray(start, offset) });
    }
    return result;
  }
  const one = (list, n, wire = 2) => list.find(f => f.number === n && f.wire === wire);
  const str = (list, n) => { const f = one(list, n); return f ? text(f.payload) : ""; };
  function mapMessage(input, visit) {
    return join(fields(input).map(f => {
      const value = visit(f);
      return value === undefined ? f.raw : blob(f.number, value);
    }));
  }
  function base62(gid) {
    const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ", digits = Array.from(gid);
    let output = "";
    while (digits.some(Boolean)) {
      let carry = 0;
      for (let i = 0; i < digits.length; i++) {
        const n = carry * 256 + digits[i]; digits[i] = Math.floor(n / 62); carry = n % 62;
      }
      output = alphabet[carry] + output;
    }
    return output.padStart(22, "0");
  }
  function cache() {
    try {
      const value = JSON.parse($prefs.valueForKey(KEY) || "{}");
      return value.version === 1 && value.tracks && typeof value.tracks === "object" ? value : { version: 1, tracks: {}, cooldowns: {} };
    } catch (_) { return { version: 1, tracks: {}, cooldowns: {} }; }
  }
  function save(change) {
    try {
      const value = cache(); change(value);
      const ids = Object.keys(value.tracks).sort((a, b) => (value.tracks[b].updated || 0) - (value.tracks[a].updated || 0));
      let size = 0;
      for (const [i, id] of ids.entries()) {
        size += JSON.stringify(value.tracks[id]).length;
        if (i >= 40 || size > 500000) delete value.tracks[id];
      }
      $prefs.setValueForKey(JSON.stringify(value), KEY);
    } catch (_) { console.log("Spotify lyrics: cache write skipped"); }
  }
  function storeTrack(id, update) {
    save(value => { value.tracks[id] = { ...(value.tracks[id] || {}), ...update, updated: now() }; });
  }
  function available(id) {
    const entry = cache().tracks[id];
    return entry?.expires > now() && entry.result?.lines?.some(line => line.words.trim());
  }
  function header(headers, name) {
    const key = Object.keys(headers || {}).find(k => k.toLowerCase() === name);
    return key ? headers[key] : "";
  }
  function http(address, vendor) {
    return new Promise((resolve, reject) => {
      if (now() >= deadline || (cache().cooldowns?.[vendor] || 0) > now()) return reject(new Error("lookup deferred"));
      const headers = { "User-Agent": "Spotify-Lyrics/1.0", Accept: "application/json,text/html" };
      if (vendor === "netease") headers.Referer = "https://music.163.com/";
      // Construct fresh headers: never forward Spotify tokens, cookies or device IDs.
      $task.fetch({ url: address, method: "GET", headers, timeout: Math.max(1000, Math.min(4000, deadline - now())) }).then(response => {
        const body = response.body;
        const status = Number(response?.status || response?.statusCode);
        if (status === 429 || status === 503) {
          const retry = String(header(response.headers, "retry-after"));
          const seconds = /^\d+$/.test(retry) ? Number(retry) : Math.max(0, (Date.parse(retry) - now()) / 1000);
          save(value => { value.cooldowns = value.cooldowns || {}; value.cooldowns[vendor] = now() + (Number.isFinite(seconds) ? Math.max(1, seconds) : 60) * 1000 + 500; });
        }
        if (!response || status !== 200) return reject(new Error("lookup unavailable"));
        try { resolve(typeof body === "string" ? body : text(bytes(body))); } catch (e) { reject(e); }
      }).catch(() => reject(new Error("lookup unavailable")));
    });
  }
  const json = async (address, vendor) => JSON.parse(await http(address, vendor));
  const normalize = value => String(value || "").normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
  function matched(info, title, artists, durationMs) {
    return normalize(info.title) === normalize(title)
      && artists.some(artist => normalize(artist) === normalize(info.artists[0]))
      && (!info.durationMs || (Number.isFinite(durationMs) && Math.abs(info.durationMs - durationMs) <= 3000));
  }
  function cleanLines(lines) {
    if (lines.length > MAX_LINES) throw new Error("too many lines");
    return lines.filter(line => line.words.trim()).sort((a, b) => a.start - b.start).map((line, i, all) => ({
      ...line, end: line.end || (all[i + 1]?.start > line.start ? all[i + 1].start : 0),
    }));
  }
  function lrc(input, plain = false) {
    if (typeof input !== "string" || input.length > 100000) return [];
    const lines = [], offset = Number(/\[offset:([+-]?\d+)\]/i.exec(input)?.[1] || 0);
    for (const row of input.split(/\r?\n/)) {
      const times = [...row.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
      const words = row.replace(/\[[^\]]*\]/g, "").trim();
      if (!words) continue;
      if (times.length) for (const t of times) lines.push({ start: Math.max(0, Number(t[1]) * 60000 + Number(t[2]) * 1000 + Number((t[3] || "").padEnd(3, "0")) + offset), words, syllables: [] });
      else if (plain && !/^\s*\[[a-z]+:/i.test(row)) lines.push({ start: 0, words, syllables: [] });
    }
    return cleanLines(lines);
  }
  function yrc(input) {
    if (typeof input !== "string" || input.length > 100000) return [];
    const lines = [];
    for (const row of input.split(/\r?\n/)) {
      const time = /^\[(\d+),(\d+)\]/.exec(row);
      if (!time) continue;
      const body = row.slice(time[0].length), markers = [...body.matchAll(/\((\d+),(\d+),\d+\)/g)];
      const parts = markers.map((marker, i) => [marker[0], marker[1], marker[2], body.slice(marker.index + marker[0].length, markers[i + 1]?.index ?? body.length)]);
      if (!parts.length) continue;
      lines.push({ start: Number(time[1]), end: Number(time[1]) + Number(time[2]), words: parts.map(p => p[3]).join(""), syllables: parts.filter(p => p[3].length).map(p => ({ startTimeMs: String(p[1]), numChars: p[3].length })) });
    }
    return cleanLines(lines);
  }
  function meaningful(lines) {
    return lines.length && !(lines.length === 1 && /^\s*(?:纯音乐[，,\s]*(?:请欣赏)?|\[?instrumental\]?)\s*$/i.test(lines[0].words));
  }
  async function infoFor(id) {
    const saved = cache().tracks[id]?.info;
    if (saved?.title && saved?.artists?.length) return saved;
    const html = await http("https://open.spotify.com/embed/track/" + id, "spotify-public");
    const match = /<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
    if (!match) return null;
    const entity = JSON.parse(match[1])?.props?.pageProps?.state?.data?.entity;
    if (entity?.id !== id || entity.uri !== "spotify:track:" + id || !entity.name || !entity.artists?.[0]?.name) return null;
    const info = { id, title: entity.name, artists: entity.artists.map(a => a.name).filter(Boolean), album: entity.album?.name || entity.albumName || "", durationMs: Number(entity.duration) || 0 };
    storeTrack(id, { info }); return info;
  }
  async function netease(info) {
    const search = await json("https://music.163.com/api/cloudsearch/pc?type=1&limit=5&offset=0&s=" + encodeURIComponent(info.title + " " + info.artists[0]), "netease");
    if (search.code !== 200) throw new Error("search unavailable");
    const songs = (search.result?.songs || []).filter(song => matched(info, song.name, (song.ar || song.artists || []).map(a => a.name), Number(song.dt || song.duration)));
    for (const song of songs.slice(0, 2)) {
      const result = await json("https://music.163.com/api/song/lyric?id=" + song.id + "&lv=-1&yv=-1&tv=-1", "netease");
      if (result.code !== 200 || result.nolyric || result.uncollected) continue;
      const words = yrc(result.yrc?.lyric), lines = words.length ? words : lrc(result.lrc?.lyric);
      if (!meaningful(lines)) continue;
      const translated = lrc(result.tlyric?.lyric), alternatives = [];
      if (/^zh(?:-|$)/i.test(target) && translated.length) {
        const aligned = lines.map(line => translated.find(t => Math.abs(t.start - line.start) <= 150)?.words || "");
        if (aligned.some(Boolean)) alternatives.push({ language: "z1", lines: aligned });
      }
      return { sync: words.length ? 2 : 1, lines, provider: "NeteaseMusic", providerId: String(song.id), alternatives };
    }
    return null;
  }
  async function lrclib(info) {
    const query = "track_name=" + encodeURIComponent(info.title) + "&artist_name=" + encodeURIComponent(info.artists[0]);
    let record;
    try { record = await json("https://lrclib.net/api/get?" + query + (info.album ? "&album_name=" + encodeURIComponent(info.album) : "") + (info.durationMs ? "&duration=" + Math.round(info.durationMs / 1000) : ""), "lrclib"); } catch (_) {
      const found = await json("https://lrclib.net/api/search?" + query, "lrclib");
      record = (Array.isArray(found) ? found : []).filter(r => !r.instrumental && matched(info, r.trackName, [r.artistName, ...String(r.artistName).split(/\s*[;&,/]\s*/)], Number(r.duration) * 1000)).sort((a, b) => Number(Boolean(b.syncedLyrics)) - Number(Boolean(a.syncedLyrics)))[0];
    }
    if (!record || record.instrumental || !matched(info, record.trackName, [record.artistName, ...String(record.artistName).split(/\s*[;&,/]\s*/)], Number(record.duration) * 1000)) return null;
    const synced = lrc(record.syncedLyrics), lines = synced.length ? synced : lrc(record.plainLyrics, true);
    return meaningful(lines) ? { sync: synced.length ? 1 : 0, lines, provider: "LRCLIB", providerId: String(record.id), alternatives: [] } : null;
  }
  async function external(id) {
    const entry = cache().tracks[id];
    if (entry?.expires > now()) return entry.result || null;
    const info = await infoFor(id);
    if (!info) return null;
    let complete = true;
    for (const provider of [netease, lrclib]) {
      try {
        const result = await provider(info);
        if (result) { storeTrack(id, { result, expires: now() + 7 * DAY }); return result; }
      } catch (_) { complete = false; }
    }
    if (complete) storeTrack(id, { result: null, expires: now() + 15 * 60000 });
    return null;
  }
  const languageKey = lang => /^(?:zh(?:-|$)|z1$)/i.test(lang) ? "zh" : String(lang).toLowerCase();
  // Spotify/Musixmatch 用 z1 表示简体中文（旧版百度歌词脚本实证），写 zh App 不显示翻译。
  const altLanguage = () => languageKey(target) === "zh" ? "z1" : languageKey(target);
  async function translations(id, lines, alternatives) {
    if (!translate || alternatives.some(a => languageKey(a.language) === languageKey(target))) return null;
    const source = lines.map(line => line.words).join("\n"), saved = cache().tracks[id]?.translations?.[target];
    if (saved?.source === source && saved.expires > now()) return saved.lines;
    // Only non-empty, de-duplicated lines go to Google: blank lyric lines are
    // swallowed in its response, which used to fail the line-count check and
    // drop the whole translation.
    const unique = [...new Set(lines.map(line => line.words).filter(words => words.trim()))];
    if (!unique.length || unique.some(words => words.length > 900)) return null;
    const groups = []; let group = [], length = 0;
    for (const words of unique) {
      if ((length + words.length > 900 || group.length >= 40) && group.length) { groups.push(group); group = []; length = 0; }
      group.push(words); length += words.length + 1;
    }
    if (group.length) groups.push(group);
    if (groups.length > 5) return null;
    async function googleChunk(chunk) {
      const data = await json("https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=" + encodeURIComponent(target) + "&dt=t&q=" + encodeURIComponent(chunk.join("\n")), "google");
      const translated = data?.[0]?.map(row => row?.[0] || "").join("").replace(/\r/g, "").trimEnd().split("\n");
      if (translated.length === chunk.length) return translated;
      if (chunk.length === 1) return [translated.join(" ").trim() || chunk[0]];
      const half = Math.ceil(chunk.length / 2);
      return [...await googleChunk(chunk.slice(0, half)), ...await googleChunk(chunk.slice(half))];
    }
    const finish = output => {
      if (!output || output.every((line, i) => line === lines[i].words)) return null;
      storeTrack(id, { translations: { ...(cache().tracks[id]?.translations || {}), [target]: { source, lines: output, expires: now() + 7 * DAY } } });
      return output;
    };
    // 1) 网易云译文优先：快且有现成译文，按原文包含关系/时间轴对齐到官方行。
    if (languageKey(target) === "zh") {
      try {
        const result = await external(id);
        const alt = result?.alternatives?.find(a => languageKey(a.language) === "zh");
        if (result && alt) {
          let covered = 0, total = 0;
          const output = lines.map(line => {
            if (!line.words.trim()) return line.words;
            total++;
            const key = normalize(line.words);
            let index = result.lines.findIndex(row => normalize(row.words) === key);
            if (index < 0 && key.length >= 4) index = result.lines.findIndex(row => { const other = normalize(row.words); return other.length >= 4 && (other.includes(key) || key.includes(other)); });
            if (index < 0 && line.start) {
              let best = 2000;
              result.lines.forEach((row, i) => { const diff = Math.abs(row.start - line.start); if (diff < best) { best = diff; index = i; } });
            }
            const translated = index >= 0 ? alt.lines[index] : "";
            if (translated && translated.trim() && translated !== line.words) { covered++; return translated; }
            return line.words;
          });
          if (total && covered / total >= 0.5) { const done = finish(output); if (done) return done; }
        }
      } catch (_) { console.log("Spotify lyrics: netease translation unavailable"); }
    }
    // 2) Google：走代理节点时常被 sorry 页拦截（302），失败走兜底。
    try {
      const byWords = new Map();
      for (const chunk of groups) {
        const translated = await googleChunk(chunk);
        chunk.forEach((words, i) => byWords.set(words, translated[i]));
      }
      const output = finish(lines.map(line => line.words.trim() ? (byWords.get(line.words) ?? line.words) : line.words));
      if (output) return output;
    } catch (_) { console.log("Spotify lyrics: google translation unavailable, trying fallbacks"); }
    // 3) MyMemory：免 key，单请求限长，分小块逐块翻；耗时长，剩时不足直接放弃保原歌词。
    if (deadline - now() < 6000) return null;
    try {
      const byWords = new Map();
      let chunk = [], length = 0;
      const chunks = [];
      for (const words of unique) {
        if ((length + words.length > 320 || chunk.length >= 12) && chunk.length) { chunks.push(chunk); chunk = []; length = 0; }
        chunk.push(words); length += words.length + 1;
      }
      if (chunk.length) chunks.push(chunk);
      for (const part of chunks) {
        const data = await json("https://api.mymemory.translated.net/get?q=" + encodeURIComponent(part.join("\n")) + "&langpair=" + encodeURIComponent("en|" + target), "mymemory");
        const translated = String(data?.responseData?.translatedText || "");
        if (!translated || /MYMEMORY WARNING|INVALID|QUERY LENGTH LIMIT/i.test(translated)) throw new Error("mymemory unavailable");
        const rows = translated.replace(/\r/g, "").trimEnd().split("\n");
        if (rows.length !== part.length) throw new Error("mymemory line mismatch");
        part.forEach((words, i) => byWords.set(words, rows[i]));
      }
      const output = finish(lines.map(line => line.words.trim() ? (byWords.get(line.words) ?? line.words) : line.words));
      if (output) return output;
    } catch (_) { console.log("Spotify lyrics: mymemory translation unavailable"); }
    return null;
  }
  function nativeTrack(track, expectedId) {
    const list = fields(track), gid = one(list, 1)?.payload;
    if (gid?.length !== 16) return track;
    const id = base62(gid);
    if (expectedId && id !== expectedId) return track;
    const title = str(list, 2), artists = list.filter(f => f.number === 4 && f.wire === 2).map(f => str(fields(f.payload), 2)).filter(Boolean);
    if (!title || !artists.length) return track;
    const album = one(list, 3), duration = one(list, 7, 0)?.value;
    storeTrack(id, { info: { id, title, artists, album: album ? str(fields(album.payload), 2) : "", durationMs: Number.isSafeInteger(duration) ? Math.floor(duration / 2) : 0 } });
    if (!available(id) || one(list, 18, 0)?.value === 1) return track;
    return join([...list.filter(f => !(f.number === 18 && f.wire === 0)).map(f => f.raw), scalar(18, 1)]);
  }
  function metadata(input) {
    const classic = /\/metadata\/4\/track\/([a-f0-9]{32})(?:[?#]|$)/i.exec(url);
    if (classic) {
      const gid = one(fields(input), 1)?.payload;
      if (gid?.length !== 16 || Array.from(gid, b => b.toString(16).padStart(2, "0")).join("") !== classic[1].toLowerCase()) return input;
      return nativeTrack(input);
    }
    return mapMessage(input, array => {
      if (array.number !== 2 || array.wire !== 2 || one(fields(array.payload), 2, 0)?.value !== 10) return;
      return mapMessage(array.payload, entry => {
        if (entry.number !== 3 || entry.wire !== 2) return;
        const match = /^spotify:track:([A-Za-z0-9]{22})$/.exec(str(fields(entry.payload), 2));
        if (!match) return;
        return mapMessage(entry.payload, any => {
          if (any.number !== 3 || any.wire !== 2) return;
          return mapMessage(any.payload, f => f.number === 2 && f.wire === 2 ? nativeTrack(f.payload, match[1]) : undefined);
        });
      });
    });
  }
  function playerState(input) {
    return mapMessage(input, state => {
      if (state.number !== 3 || state.wire !== 2) return;
      return mapMessage(state.payload, track => {
        if (track.number !== 7 || track.wire !== 2) return;
        const list = fields(track.payload), match = /^spotify:track:([A-Za-z0-9]{22})$/.exec(str(list, 1));
        if (!match || !available(match[1])) return;
        const isFlag = f => f.number === 3 && f.wire === 2 && str(fields(f.payload), 1) === "has_lyrics";
        if (list.some(f => isFlag(f) && str(fields(f.payload), 2) === "true")) return;
        return join([...list.filter(f => !isFlag(f)).map(f => f.raw), blob(3, join([string(1, "has_lyrics"), string(2, "true")]))]);
      });
    });
  }
  async function scroll(input) {
    const top = fields(input), wrapper = top.filter(f => f.number === 1 && f.wire === 2);
    if (wrapper.length !== 1) return input;
    const kept = [], list = fields(wrapper[0].payload); let hasLyrics = false;
    for (const f of list) {
      if (f.number === 1 && f.wire === 2) {
        const section = fields(f.payload);
        if (section.some(s => s.number === 30 && s.wire === 2)) continue;
        if (section.some(s => s.number === 5 && s.wire === 2)) hasLyrics = true;
      }
      kept.push(f.raw);
    }
    const id = /\/scrollsita\/v1\/scroll\/spotify:track:([A-Za-z0-9]{22})(?:[?#]|$)/.exec(url)?.[1];
    if (enabled && id && !hasLyrics) {
      try {
        if (await external(id)) kept.unshift(blob(1, join([blob(5, string(1, "spotify:track:" + id)), blob(23, string(1, "spotify:section:0JQ5DB6s3cssW5Bo6cGq21"))])));
      } catch (_) { console.log("Spotify lyrics: card lookup unavailable"); }
    }
    return join(top.map(f => f === wrapper[0] ? blob(1, join(kept)) : f.raw));
  }
  function readLyrics(input) {
    const top = fields(input), lyric = one(top, 1);
    if (!lyric) return null;
    const list = fields(lyric.payload), lineFields = list.filter(f => f.number === 2 && f.wire === 2);
    if (lineFields.length > MAX_LINES) return null;
    const lines = lineFields.map(f => { const row = fields(f.payload); return { start: one(row, 1, 0)?.value || 0, words: str(row, 2) }; });
    const alternatives = list.filter(f => f.number === 9 && f.wire === 2).map(f => { const row = fields(f.payload); return { language: str(row, 1), lines: row.filter(x => x.number === 2 && x.wire === 2).map(x => text(x.payload)) }; });
    return { top, lyric, list, lines, alternatives };
  }
  const alternative = value => blob(9, join([string(1, value.language), ...value.lines.map(line => string(2, line))]));
  function encodeLyrics(result) {
    return join([
      scalar(1, result.sync),
      ...result.lines.map(line => blob(2, join([scalar(1, line.start), string(2, line.words), ...(line.syllables || []).map(s => blob(3, join([scalar(1, Number(s.startTimeMs)), scalar(2, s.numChars)])))]))),
      string(3, result.provider), string(4, result.providerId), string(5, result.provider),
      scalar(8, Number(result.alternatives.length > 0)), ...result.alternatives.map(alternative),
    ]);
  }
  function response(body, status, format) {
    const headers = { ...($response.headers || {}) };
    for (const key of Object.keys(headers)) if (["content-length", "content-encoding", "transfer-encoding", "content-type", "cache-control", "etag"].includes(key.toLowerCase())) delete headers[key];
    headers["Content-Type"] = format === "json" ? "application/json; charset=utf-8" : "application/x-protobuf";
    headers["Cache-Control"] = "private, no-store";
    const bodyBytes = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
    // 必须带修正后的 headers：只回 bodyBytes 时原响应的 Content-Encoding /
    // Content-Type / Content-Length 残留，App 按旧头解析新 body 会失败、歌词消失。
    return { status: "HTTP/1.1 " + status + (status === 200 ? " OK" : ""), headers, bodyBytes };
  }
  async function lyrics(input, status, id) {
    const accept = header($request.headers, "accept"), contentType = header($response.headers, "content-type");
    let format = /[?&]format=json(?:&|$)/.test(url) || /application\/json/i.test(accept) || (status === 200 && /application\/json/i.test(contentType)) ? "json" : "proto";
    let document, native;
    if (status === 200) {
      const parseJson = () => {
        document = JSON.parse(text(input));
        const lines = document.lyrics?.lines;
        if (Array.isArray(lines) && lines.length <= MAX_LINES && lines.some(line => String(line.words || "").trim())) return { lines: lines.map(line => ({ start: Number(line.startTimeMs) || 0, words: String(line.words || "") })), alternatives: document.lyrics.alternatives || [] };
        return null;
      };
      try { native = format === "json" ? parseJson() : readLyrics(input); } catch (_) { native = null; }
      if (!native) {
        // Accept 头可能误导格式判断，另一种格式再试一次，别整首放弃。
        try {
          const other = format === "json" ? readLyrics(input) : parseJson();
          if (other?.lines?.some(line => line.words.trim())) { native = other; format = format === "json" ? "proto" : "json"; }
        } catch (_) { /* keep native null */ }
      }
      if (native && !native.lines.some(line => line.words.trim())) native = null;
    }
    if (native) {
      let translated;
      try { translated = await translations(id, native.lines, native.alternatives); } catch (_) { console.log("Spotify lyrics: translation unavailable"); }
      if (!translated) return {};
      const extra = { language: altLanguage(), lines: native.lines.map((line, i) => String(translated[i] ?? line.words ?? "")) };
      if (format === "json") {
        document.lyrics.alternatives = [...native.alternatives, extra]; document.lyrics.showTranslation = true;
        return response(utf8(JSON.stringify(document)), 200, format);
      }
      const payload = join([...native.list.filter(f => !(f.number === 8 && f.wire === 0)).map(f => f.raw), scalar(8, 1), alternative(extra)]);
      return response(join(native.top.map(f => f === native.lyric ? blob(1, payload) : f.raw)), 200, format);
    }
    const result = await external(id);
    if (!result) return {};
    // Clone cached data so a request with translation disabled cannot erase it.
    const output = { ...result, alternatives: translate ? [...result.alternatives] : [] };
    if (translate) {
      try { const translated = await translations(id, result.lines, output.alternatives); if (translated) output.alternatives.push({ language: altLanguage(), lines: translated }); }
      catch (_) { console.log("Spotify lyrics: translation unavailable"); }
    }
    if (format === "json") return response(utf8(JSON.stringify({ lyrics: {
      syncType: ["UNSYNCED", "LINE_SYNCED", "SYLLABLE_SYNCED"][output.sync],
      lines: output.lines.map(line => ({ startTimeMs: String(line.start), words: line.words, syllables: line.syllables || [], endTimeMs: String(line.end || 0) })),
      provider: output.provider, providerLyricsId: output.providerId, providerDisplayName: output.provider, alternatives: output.alternatives, showTranslation: output.alternatives.length > 0,
    }, colors: { background: -16777216, text: -1, highlightText: -1 }, hasVocalRemoval: false })), 200, format);
    const colors = join([int32(1, -16777216), int32(2, -1), int32(3, -1)]);
    return response(join([blob(1, encodeLyrics(output)), blob(2, colors), scalar(3, 0)]), 200, format);
  }
  (async () => {
    try {
      if (!/^https:\/\/(?:[A-Za-z0-9-]+-)?spclient(?:\.wg)?\.spotify\.com(?::443)?\//.test(url)) return $done({});
      const status = Number($response.status || $response.statusCode);
      const input = $response.bodyBytes !== undefined ? bytes($response.bodyBytes) : ($response.body === undefined ? new Uint8Array() : bytes($response.body));
      const id = /\/color-lyrics\/v2\/track\/([A-Za-z0-9]{22})(?:\/image\/[^/?#]+)?\/?(?:[?#]|$)/.exec(url)?.[1];
      if (enabled && id && (status === 200 || status === 404) && $request.method === "GET") return $done(await lyrics(input, status, id));
      if (status !== 200) return $done({});
      let output;
      if (/\/scrollsita\//.test(url)) output = await scroll(input);
      else if (enabled && /\/(?:extended-metadata\/|metadata\/4\/track\/)/.test(url)) output = metadata(input);
      else if (enabled && /\/connect-state\/v1\/devices\//.test(url)) output = playerState(input);
      const changed = output && (output.length !== input.length || output.some((b, i) => b !== input[i]));
      $done(changed ? response(output, 200, "proto") : {});
    } catch (_) {
      console.log("Spotify lyrics: response kept after lookup or format error");
      $done({});
    }
  })();
})();
