function getStreams(tmdbId, mediaType, season, episode) {
    var PROVIDER = "Cinejoy";
    var BASE_URL = "https://cinejoy.pk";
    var API_BASE = "https://api2.wing.st";
    var USER_AGENT = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
    var IS_TV = typeof setTimeout === "undefined" && typeof TextEncoder === "undefined" && typeof crypto === "undefined";
    var IS_SMART = String(fetch).indexOf("__nuvioNativeFetch") !== -1;
    var BLOCKING = IS_TV && !IS_SMART;
    var HEADERS = {
        "User-Agent": USER_AGENT,
        "Referer": BASE_URL + "/",
        "Origin": BASE_URL,
        "Accept": "*/*"
    };
    var SERVERS = ["Light", "Nebula", "Solara", "Polaris"];
    var QUALITY_RANK = { "2160p": 2, "1080p": 1 };
    var FIELD_P = [65535, 65535, 65535, 65535, 65535, 65535, 0, 0, 0, 0, 0, 0, 1, 0, 65535, 65535];
    var SHA256_K = [
        1116352408, 1899447441, 3049323471, 3921009573, 961987163, 1508970993, 2453635748, 2870763221,
        3624381080, 310598401, 607225278, 1426881987, 1925078388, 2162078206, 2614888103, 3248222580,
        3835390401, 4022224774, 264347078, 604807628, 770255983, 1249150122, 1555081692, 1996064986,
        2554220882, 2821834349, 2952996808, 3210313671, 3336571891, 3584528711, 113926993, 338241895,
        666307205, 773529912, 1294757372, 1396182291, 1695183700, 1986661051, 2177026350, 2456956037,
        2730485921, 2820302411, 3259730800, 3345764771, 3516065817, 3600352804, 4094571909, 275423344,
        430227734, 506948616, 659060556, 883997877, 958139571, 1322822218, 1537002063, 1747873779,
        1955562222, 2024104815, 2227730452, 2361852424, 2428436474, 2756734187, 3204031479, 3329325298
    ];
    var SBOX = [];

    mediaType = String(mediaType || "").toLowerCase().trim();
    if (mediaType === "series" || mediaType === "show" || mediaType === "other") mediaType = "tv";

    function runAll(list, fn) {
        var results = new Array(list.length);
        var next = 0;
        var workers = [];
        var width = BLOCKING ? 1 : IS_SMART ? 4 : list.length;

        function worker() {
            var i = next;
            if (i >= list.length) return Promise.resolve();
            next += 1;
            return Promise.resolve()
                .then(function () { return fn(list[i]); })
                .then(function (r) { results[i] = r; }, function () { results[i] = null; })
                .then(worker);
        }

        while (workers.length < width && workers.length < list.length) workers.push(worker());
        return Promise.all(workers).then(function () { return results; });
    }

    function buildQuery() {
        var isTv = mediaType === "tv";
        if (!/^\d+$/.test(String(tmdbId)) || !(Number(tmdbId) > 0)) return null;
        if (!isTv && mediaType !== "movie") return null;
        if (isTv && !(/^\d+$/.test(String(season)) && /^\d+$/.test(String(episode)) && Number(episode) > 0)) return null;
        return {
            kind: isTv ? "series" : "movie",
            payload: isTv
                ? { tmdb: String(Number(tmdbId)), season: String(Number(season) || 1), episode: String(Number(episode)) }
                : { tmdb: String(Number(tmdbId)) }
        };
    }

    function fetchServers() {
        return Promise.resolve().then(function () {
            return fetch(API_BASE + "/servers", { headers: HEADERS });
        }).then(function (res) {
            return res.ok ? res.json() : null;
        }).then(function (data) {
            var list = data && Array.isArray(data.servers) ? data.servers : [];
            var names = [];
            list.forEach(function (server) {
                var name = String((server && server.name) || "").trim();
                if (server && server.status === "ok" && /^[A-Za-z0-9_-]{1,40}$/.test(name) && names.indexOf(name) === -1) names.push(name);
            });
            return names;
        }).then(null, function () {
            return [];
        });
    }

    function fetchText(url) {
        return Promise.resolve().then(function () {
            return fetch(url, { headers: HEADERS });
        }).then(function (res) {
            return res && res.ok ? res.text() : "";
        }).then(null, function () {
            return "";
        });
    }

    function toBytes(text) {
        var out = [];
        for (var i = 0; i < text.length; i++) out.push(text.charCodeAt(i) & 255);
        return out;
    }

    function fromHex(text) {
        var out = [];
        for (var i = 0; i < text.length; i += 2) out.push(parseInt(text.substr(i, 2), 16));
        return out;
    }

    function decodeUtf8(bytes) {
        var out = "";
        var i = 0;
        while (i < bytes.length) {
            var c = bytes[i++];
            var extra = c >= 240 ? 3 : c >= 224 ? 2 : c >= 192 ? 1 : 0;
            if (extra) c &= 63 >> extra;
            for (var j = 0; j < extra; j++) c = (c << 6) | (bytes[i++] & 63);
            if (c > 65535) {
                c -= 65536;
                out += String.fromCharCode(55296 + (c >> 10), 56320 + (c & 1023));
            } else {
                out += String.fromCharCode(c);
            }
        }
        return out;
    }

    function rotr(x, n) {
        return (x >>> n) | (x << (32 - n));
    }

    function sha256(bytes) {
        var h = [1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225];
        var data = bytes.slice();
        var w = [];
        var out = [];
        var i, t;
        data.push(128);
        while (data.length % 64 !== 56) data.push(0);
        var high = Math.floor(bytes.length / 536870912);
        var low = (bytes.length * 8) >>> 0;
        data.push(high >>> 24 & 255, high >>> 16 & 255, high >>> 8 & 255, high & 255);
        data.push(low >>> 24, low >>> 16 & 255, low >>> 8 & 255, low & 255);
        for (i = 0; i < data.length; i += 64) {
            for (t = 0; t < 64; t++) {
                w[t] = t < 16
                    ? (data[i + t * 4] << 24) | (data[i + t * 4 + 1] << 16) | (data[i + t * 4 + 2] << 8) | data[i + t * 4 + 3]
                    : ((rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10)) + w[t - 7]
                        + (rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3)) + w[t - 16]) | 0;
            }
            var v = h.slice();
            for (t = 0; t < 64; t++) {
                var first = (v[7] + (rotr(v[4], 6) ^ rotr(v[4], 11) ^ rotr(v[4], 25)) + ((v[4] & v[5]) ^ (~v[4] & v[6])) + SHA256_K[t] + w[t]) | 0;
                var second = ((rotr(v[0], 2) ^ rotr(v[0], 13) ^ rotr(v[0], 22)) + ((v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]))) | 0;
                v.pop();
                v.unshift((first + second) | 0);
                v[4] = (v[4] + first) | 0;
            }
            for (t = 0; t < 8; t++) h[t] = (h[t] + v[t]) | 0;
        }
        for (i = 0; i < 8; i++) out.push(h[i] >>> 24, h[i] >>> 16 & 255, h[i] >>> 8 & 255, h[i] & 255);
        return out;
    }

    function hmac(key, message) {
        var block = key.length > 64 ? sha256(key) : key;
        var inner = [];
        var outer = [];
        for (var i = 0; i < 64; i++) {
            inner.push((block[i] || 0) ^ 54);
            outer.push((block[i] || 0) ^ 92);
        }
        return sha256(outer.concat(sha256(inner.concat(message))));
    }

    function xtime(a) {
        return ((a << 1) ^ (a & 128 ? 27 : 0)) & 255;
    }

    function buildSbox() {
        var p = 1;
        var q = 1;
        do {
            p = p ^ xtime(p);
            q ^= q << 1;
            q ^= q << 2;
            q ^= q << 4;
            q &= 255;
            if (q & 128) q ^= 9;
            SBOX[p] = (q ^ (q << 1 | q >> 7) ^ (q << 2 | q >> 6) ^ (q << 3 | q >> 5) ^ (q << 4 | q >> 4) ^ 99) & 255;
        } while (p !== 1);
        SBOX[0] = 99;
    }

    function expandKey(key) {
        var w = key.slice();
        var rcon = 1;
        for (var i = 32; i < 240; i += 4) {
            var t = w.slice(i - 4, i);
            if (i % 32 === 0) {
                t = [SBOX[t[1]] ^ rcon, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]];
                rcon = xtime(rcon);
            } else if (i % 32 === 16) {
                t = [SBOX[t[0]], SBOX[t[1]], SBOX[t[2]], SBOX[t[3]]];
            }
            for (var j = 0; j < 4; j++) w.push(w[i - 32 + j] ^ t[j]);
        }
        return w;
    }

    function encryptBlock(keys, input) {
        var s = [];
        var i, c, round;
        for (i = 0; i < 16; i++) s.push(input[i] ^ keys[i]);
        for (round = 1; round <= 14; round++) {
            var t = [];
            for (i = 0; i < 16; i++) t.push(SBOX[s[(i + (i % 4) * 4) % 16]]);
            if (round < 14) {
                for (c = 0; c < 16; c += 4) {
                    var all = t[c] ^ t[c + 1] ^ t[c + 2] ^ t[c + 3];
                    var head = t[c];
                    for (i = 0; i < 4; i++) t[c + i] ^= all ^ xtime(t[c + i] ^ (i < 3 ? t[c + i + 1] : head));
                }
            }
            for (i = 0; i < 16; i++) s[i] = t[i] ^ keys[round * 16 + i];
        }
        return s;
    }

    function toWords(bytes, offset) {
        var out = [];
        for (var i = 0; i < 16; i += 4) {
            out.push((bytes[offset + i] << 24) | (bytes[offset + i + 1] << 16) | (bytes[offset + i + 2] << 8) | bytes[offset + i + 3]);
        }
        return out;
    }

    function ghash(h, data) {
        var y = [0, 0, 0, 0];
        for (var at = 0; at < data.length; at += 16) {
            var x = toWords(data, at);
            var v = h.slice();
            var z = [0, 0, 0, 0];
            for (var i = 0; i < 128; i++) {
                if (((x[i >> 5] ^ y[i >> 5]) >>> (31 - (i & 31))) & 1) {
                    z[0] ^= v[0];
                    z[1] ^= v[1];
                    z[2] ^= v[2];
                    z[3] ^= v[3];
                }
                var carry = v[3] & 1;
                v[3] = (v[3] >>> 1) | (v[2] << 31);
                v[2] = (v[2] >>> 1) | (v[1] << 31);
                v[1] = (v[1] >>> 1) | (v[0] << 31);
                v[0] = (v[0] >>> 1) ^ (carry ? 0xe1000000 : 0);
            }
            y = z;
        }
        return y;
    }

    function pad16(bytes) {
        var out = bytes.slice();
        while (out.length % 16) out.push(0);
        return out;
    }

    function ctr(keys, nonce, data) {
        var out = [];
        var stream;
        for (var i = 0; i < data.length; i++) {
            if (i % 16 === 0) {
                var n = i / 16 + 2;
                stream = encryptBlock(keys, nonce.concat([n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255]));
            }
            out.push(data[i] ^ stream[i % 16]);
        }
        return out;
    }

    function gcmTag(keys, nonce, sealed, aad) {
        var h = toWords(encryptBlock(keys, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 0);
        var bits = [aad.length * 8, sealed.length * 8];
        var lengths = [];
        for (var i = 0; i < 2; i++) lengths.push(0, 0, 0, 0, bits[i] >>> 24, bits[i] >>> 16 & 255, bits[i] >>> 8 & 255, bits[i] & 255);
        var y = ghash(h, pad16(aad).concat(pad16(sealed), lengths));
        var mask = encryptBlock(keys, nonce.concat([0, 0, 0, 1]));
        var tag = [];
        for (i = 0; i < 16; i++) tag.push(((y[i >> 2] >>> (24 - 8 * (i % 4))) & 255) ^ mask[i]);
        return tag;
    }

    function fieldFix(limbs, carry) {
        var i, value, borrow;
        while (carry < 0) {
            value = 0;
            for (i = 0; i < 16; i++) {
                value += limbs[i] + FIELD_P[i];
                limbs[i] = value & 65535;
                value >>= 16;
            }
            carry += value;
        }
        for (; ;) {
            var diff = [];
            borrow = 0;
            for (i = 0; i < 16; i++) {
                value = limbs[i] - FIELD_P[i] + borrow;
                diff.push(value & 65535);
                borrow = value >> 16;
            }
            if (carry + borrow < 0) return limbs;
            carry += borrow;
            limbs = diff;
        }
    }

    function fieldAdd(a, b, sign) {
        var out = [];
        var carry = 0;
        for (var i = 0; i < 16; i++) {
            var value = a[i] + sign * b[i] + carry;
            out.push(value & 65535);
            carry = value >> 16;
        }
        return fieldFix(out, carry);
    }

    function add(a, b) {
        return fieldAdd(a, b, 1);
    }

    function sub(a, b) {
        return fieldAdd(a, b, -1);
    }

    function mul(a, b) {
        var a0 = a[0], a1 = a[1], a2 = a[2], a3 = a[3], a4 = a[4], a5 = a[5], a6 = a[6], a7 = a[7], a8 = a[8], a9 = a[9], a10 = a[10], a11 = a[11], a12 = a[12], a13 = a[13], a14 = a[14], a15 = a[15];
        var b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3], b4 = b[4], b5 = b[5], b6 = b[6], b7 = b[7], b8 = b[8], b9 = b[9], b10 = b[10], b11 = b[11], b12 = b[12], b13 = b[13], b14 = b[14], b15 = b[15];
        return reduce([
            a0 * b0,
            a0 * b1 + a1 * b0,
            a0 * b2 + a1 * b1 + a2 * b0,
            a0 * b3 + a1 * b2 + a2 * b1 + a3 * b0,
            a0 * b4 + a1 * b3 + a2 * b2 + a3 * b1 + a4 * b0,
            a0 * b5 + a1 * b4 + a2 * b3 + a3 * b2 + a4 * b1 + a5 * b0,
            a0 * b6 + a1 * b5 + a2 * b4 + a3 * b3 + a4 * b2 + a5 * b1 + a6 * b0,
            a0 * b7 + a1 * b6 + a2 * b5 + a3 * b4 + a4 * b3 + a5 * b2 + a6 * b1 + a7 * b0,
            a0 * b8 + a1 * b7 + a2 * b6 + a3 * b5 + a4 * b4 + a5 * b3 + a6 * b2 + a7 * b1 + a8 * b0,
            a0 * b9 + a1 * b8 + a2 * b7 + a3 * b6 + a4 * b5 + a5 * b4 + a6 * b3 + a7 * b2 + a8 * b1 + a9 * b0,
            a0 * b10 + a1 * b9 + a2 * b8 + a3 * b7 + a4 * b6 + a5 * b5 + a6 * b4 + a7 * b3 + a8 * b2 + a9 * b1 + a10 * b0,
            a0 * b11 + a1 * b10 + a2 * b9 + a3 * b8 + a4 * b7 + a5 * b6 + a6 * b5 + a7 * b4 + a8 * b3 + a9 * b2 + a10 * b1 + a11 * b0,
            a0 * b12 + a1 * b11 + a2 * b10 + a3 * b9 + a4 * b8 + a5 * b7 + a6 * b6 + a7 * b5 + a8 * b4 + a9 * b3 + a10 * b2 + a11 * b1 + a12 * b0,
            a0 * b13 + a1 * b12 + a2 * b11 + a3 * b10 + a4 * b9 + a5 * b8 + a6 * b7 + a7 * b6 + a8 * b5 + a9 * b4 + a10 * b3 + a11 * b2 + a12 * b1 + a13 * b0,
            a0 * b14 + a1 * b13 + a2 * b12 + a3 * b11 + a4 * b10 + a5 * b9 + a6 * b8 + a7 * b7 + a8 * b6 + a9 * b5 + a10 * b4 + a11 * b3 + a12 * b2 + a13 * b1 + a14 * b0,
            a0 * b15 + a1 * b14 + a2 * b13 + a3 * b12 + a4 * b11 + a5 * b10 + a6 * b9 + a7 * b8 + a8 * b7 + a9 * b6 + a10 * b5 + a11 * b4 + a12 * b3 + a13 * b2 + a14 * b1 + a15 * b0,
            a1 * b15 + a2 * b14 + a3 * b13 + a4 * b12 + a5 * b11 + a6 * b10 + a7 * b9 + a8 * b8 + a9 * b7 + a10 * b6 + a11 * b5 + a12 * b4 + a13 * b3 + a14 * b2 + a15 * b1,
            a2 * b15 + a3 * b14 + a4 * b13 + a5 * b12 + a6 * b11 + a7 * b10 + a8 * b9 + a9 * b8 + a10 * b7 + a11 * b6 + a12 * b5 + a13 * b4 + a14 * b3 + a15 * b2,
            a3 * b15 + a4 * b14 + a5 * b13 + a6 * b12 + a7 * b11 + a8 * b10 + a9 * b9 + a10 * b8 + a11 * b7 + a12 * b6 + a13 * b5 + a14 * b4 + a15 * b3,
            a4 * b15 + a5 * b14 + a6 * b13 + a7 * b12 + a8 * b11 + a9 * b10 + a10 * b9 + a11 * b8 + a12 * b7 + a13 * b6 + a14 * b5 + a15 * b4,
            a5 * b15 + a6 * b14 + a7 * b13 + a8 * b12 + a9 * b11 + a10 * b10 + a11 * b9 + a12 * b8 + a13 * b7 + a14 * b6 + a15 * b5,
            a6 * b15 + a7 * b14 + a8 * b13 + a9 * b12 + a10 * b11 + a11 * b10 + a12 * b9 + a13 * b8 + a14 * b7 + a15 * b6,
            a7 * b15 + a8 * b14 + a9 * b13 + a10 * b12 + a11 * b11 + a12 * b10 + a13 * b9 + a14 * b8 + a15 * b7,
            a8 * b15 + a9 * b14 + a10 * b13 + a11 * b12 + a12 * b11 + a13 * b10 + a14 * b9 + a15 * b8,
            a9 * b15 + a10 * b14 + a11 * b13 + a12 * b12 + a13 * b11 + a14 * b10 + a15 * b9,
            a10 * b15 + a11 * b14 + a12 * b13 + a13 * b12 + a14 * b11 + a15 * b10,
            a11 * b15 + a12 * b14 + a13 * b13 + a14 * b12 + a15 * b11,
            a12 * b15 + a13 * b14 + a14 * b13 + a15 * b12,
            a13 * b15 + a14 * b14 + a15 * b13,
            a14 * b15 + a15 * b14,
            a15 * b15,
            0
        ]);
    }

    function square(a) {
        var a0 = a[0], a1 = a[1], a2 = a[2], a3 = a[3], a4 = a[4], a5 = a[5], a6 = a[6], a7 = a[7], a8 = a[8], a9 = a[9], a10 = a[10], a11 = a[11], a12 = a[12], a13 = a[13], a14 = a[14], a15 = a[15];
        var d0 = 2 * a0, d1 = 2 * a1, d2 = 2 * a2, d3 = 2 * a3, d4 = 2 * a4, d5 = 2 * a5, d6 = 2 * a6, d7 = 2 * a7, d8 = 2 * a8, d9 = 2 * a9, d10 = 2 * a10, d11 = 2 * a11, d12 = 2 * a12, d13 = 2 * a13, d14 = 2 * a14;
        return reduce([
            a0 * a0,
            d0 * a1,
            d0 * a2 + a1 * a1,
            d0 * a3 + d1 * a2,
            d0 * a4 + d1 * a3 + a2 * a2,
            d0 * a5 + d1 * a4 + d2 * a3,
            d0 * a6 + d1 * a5 + d2 * a4 + a3 * a3,
            d0 * a7 + d1 * a6 + d2 * a5 + d3 * a4,
            d0 * a8 + d1 * a7 + d2 * a6 + d3 * a5 + a4 * a4,
            d0 * a9 + d1 * a8 + d2 * a7 + d3 * a6 + d4 * a5,
            d0 * a10 + d1 * a9 + d2 * a8 + d3 * a7 + d4 * a6 + a5 * a5,
            d0 * a11 + d1 * a10 + d2 * a9 + d3 * a8 + d4 * a7 + d5 * a6,
            d0 * a12 + d1 * a11 + d2 * a10 + d3 * a9 + d4 * a8 + d5 * a7 + a6 * a6,
            d0 * a13 + d1 * a12 + d2 * a11 + d3 * a10 + d4 * a9 + d5 * a8 + d6 * a7,
            d0 * a14 + d1 * a13 + d2 * a12 + d3 * a11 + d4 * a10 + d5 * a9 + d6 * a8 + a7 * a7,
            d0 * a15 + d1 * a14 + d2 * a13 + d3 * a12 + d4 * a11 + d5 * a10 + d6 * a9 + d7 * a8,
            d1 * a15 + d2 * a14 + d3 * a13 + d4 * a12 + d5 * a11 + d6 * a10 + d7 * a9 + a8 * a8,
            d2 * a15 + d3 * a14 + d4 * a13 + d5 * a12 + d6 * a11 + d7 * a10 + d8 * a9,
            d3 * a15 + d4 * a14 + d5 * a13 + d6 * a12 + d7 * a11 + d8 * a10 + a9 * a9,
            d4 * a15 + d5 * a14 + d6 * a13 + d7 * a12 + d8 * a11 + d9 * a10,
            d5 * a15 + d6 * a14 + d7 * a13 + d8 * a12 + d9 * a11 + a10 * a10,
            d6 * a15 + d7 * a14 + d8 * a13 + d9 * a12 + d10 * a11,
            d7 * a15 + d8 * a14 + d9 * a13 + d10 * a12 + a11 * a11,
            d8 * a15 + d9 * a14 + d10 * a13 + d11 * a12,
            d9 * a15 + d10 * a14 + d11 * a13 + a12 * a12,
            d10 * a15 + d11 * a14 + d12 * a13,
            d11 * a15 + d12 * a14 + a13 * a13,
            d12 * a15 + d13 * a14,
            d13 * a15 + a14 * a14,
            d14 * a15,
            a15 * a15,
            0
        ]);
    }

    function reduce(t) {
        var c = [];
        var i;
        var carry = 0;
        for (i = 0; i < 32; i++) {
            var value = t[i] + carry;
            carry = Math.floor(value / 65536);
            t[i] = value - carry * 65536;
        }
        for (i = 0; i < 16; i++) c.push(t[2 * i] + t[2 * i + 1] * 65536);
        var r = [
            c[0] + c[8] + c[9] - c[11] - c[12] - c[13] - c[14],
            c[1] + c[9] + c[10] - c[12] - c[13] - c[14] - c[15],
            c[2] + c[10] + c[11] - c[13] - c[14] - c[15],
            c[3] + 2 * c[11] + 2 * c[12] + c[13] - c[15] - c[8] - c[9],
            c[4] + 2 * c[12] + 2 * c[13] + c[14] - c[9] - c[10],
            c[5] + 2 * c[13] + 2 * c[14] + c[15] - c[10] - c[11],
            c[6] + 3 * c[14] + 2 * c[15] + c[13] - c[8] - c[9],
            c[7] + 3 * c[15] + c[8] - c[10] - c[11] - c[12] - c[13]
        ];
        var out = [];
        carry = 0;
        for (i = 0; i < 8; i++) {
            var word = r[i] + carry;
            carry = Math.floor(word / 4294967296);
            word -= carry * 4294967296;
            out.push(word % 65536, Math.floor(word / 65536));
        }
        return fieldFix(out, carry);
    }

    function isZero(a) {
        return !/[1-9]/.test(a.join(""));
    }

    function pointDouble(p) {
        if (!p) return null;
        var delta = square(p[2]);
        var gamma = mul(p[1], p[1]);
        var beta = mul(p[0], gamma);
        var base = mul(sub(p[0], delta), add(p[0], delta));
        var alpha = add(add(base, base), base);
        var beta4 = add(add(beta, beta), add(beta, beta));
        var x = sub(square(alpha), add(beta4, beta4));
        var z = sub(sub(square(add(p[1], p[2])), gamma), delta);
        var g = square(gamma);
        var g4 = add(add(g, g), add(g, g));
        return [x, sub(mul(alpha, sub(beta4, x)), add(g4, g4)), z];
    }

    function pointAdd(p, q) {
        if (!p) return q;
        if (!q) return p;
        var z1 = square(p[2]);
        var z2 = square(q[2]);
        var u1 = mul(p[0], z2);
        var s1 = mul(p[1], mul(q[2], z2));
        var h = sub(mul(q[0], z1), u1);
        var r = sub(mul(q[1], mul(p[2], z1)), s1);
        if (isZero(h)) return isZero(r) ? pointDouble(p) : null;
        var h2 = square(h);
        var h3 = mul(h, h2);
        var v = mul(u1, h2);
        var x = sub(sub(square(r), h3), add(v, v));
        return [x, sub(mul(r, sub(v, x)), mul(s1, h3)), mul(h, mul(p[2], q[2]))];
    }

    function toLimbs(bytes) {
        var out = [];
        for (var i = 30; i >= 0; i -= 2) out.push(bytes[i] * 256 + bytes[i + 1]);
        return out;
    }

    function fromLimbs(limbs) {
        var out = [];
        for (var i = 15; i >= 0; i--) out.push(limbs[i] >> 8, limbs[i] & 255);
        return out;
    }

    function pointMultiply(scalar, encoded) {
        var one = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        var table = [null, [toLimbs(encoded.slice(1, 33)), toLimbs(encoded.slice(33, 65)), one]];
        var result = null;
        var i, j;
        for (i = 2; i < 16; i++) table.push(pointAdd(table[i - 1], table[1]));
        for (i = 0; i < 64; i++) {
            for (j = 0; j < 4; j++) result = pointDouble(result);
            var nibble = (scalar[i >> 1] >> (i % 2 ? 0 : 4)) & 15;
            result = pointAdd(result, table[nibble]);
        }
        var inverse = one;
        for (i = 255; i >= 0; i--) {
            inverse = square(inverse);
            var limb = i < 16 ? FIELD_P[0] - 2 : FIELD_P[i >> 4];
            if ((limb >> (i % 16)) & 1) inverse = mul(inverse, result[2]);
        }
        var inverse2 = square(inverse);
        return [4].concat(fromLimbs(mul(result[0], inverse2)), fromLimbs(mul(result[1], mul(inverse2, inverse))));
    }

    function randomBytes() {
        var seed = [];
        for (var i = 0; i < 64; i++) seed.push(Math.floor(Math.random() * 256));
        return sha256(seed);
    }

    function buildSession() {
        var generator = fromHex("046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5");
        var scalar = randomBytes();
        scalar[0] &= 127;
        var publicKey = pointMultiply(scalar, generator);
        var shared = pointMultiply(scalar, fromHex("045c88a0ae33c683a4872590b04b22f4774a4fe1c6ecf74785c74a919a71207ca94f9e6b5a7854c3aa3b44ee46bc444fea694b9f23bcd80f864ecbef48c1ef6e14")).slice(1, 33);
        var prk = hmac(publicKey, shared);
        buildSbox();
        return {
            publicKey: publicKey,
            nonce: randomBytes().slice(0, 12),
            requestKeys: expandKey(hmac(prk, toBytes("lumen-gate-v2|c2s").concat([1]))),
            responseKeys: expandKey(hmac(prk, toBytes("lumen-gate-v2|s2c").concat([1])))
        };
    }

    function gateAad(publicKey, direction) {
        return toBytes("lumen-gate-v2").concat([0, direction, 2], publicKey);
    }

    function sealRequest(session, index, text) {
        var nonce = session.nonce.slice();
        nonce[11] ^= index;
        var sealed = ctr(session.requestKeys, nonce, toBytes(text));
        var tag = gcmTag(session.requestKeys, nonce, sealed, gateAad(session.publicKey, 1));
        return new Uint8Array([2, 2].concat(session.publicKey, nonce, sealed, tag));
    }

    function openResponse(session, raw) {
        if (raw.length < 28) return null;
        var nonce = raw.slice(0, 12);
        var sealed = raw.slice(12, raw.length - 16);
        var tag = gcmTag(session.responseKeys, nonce, sealed, gateAad(session.publicKey, 2));
        if (tag.join() !== raw.slice(raw.length - 16).join()) return null;
        return decodeUtf8(ctr(session.responseKeys, nonce, sealed));
    }

    function fetchLane(session, query, job) {
        var body = sealRequest(session, job.index, JSON.stringify({ path: "/" + job.name + "/" + query.kind, payload: query.payload }));
        return fetch(API_BASE + "/g", {
            method: "POST",
            headers: { "User-Agent": USER_AGENT, "Referer": BASE_URL + "/", "Origin": BASE_URL, "Content-Type": "text/plain;charset=UTF-8" },
            body: body
        }).then(function (res) {
            return res.ok && res.arrayBuffer ? res.arrayBuffer() : null;
        }).then(function (buffer) {
            if (!buffer) return [];
            var text = openResponse(session, Array.prototype.slice.call(new Uint8Array(buffer)));
            var envelope = text ? JSON.parse(text) : null;
            if (!envelope || !(envelope.status >= 200 && envelope.status < 300)) return [];
            return envelope.data && Array.isArray(envelope.data.stream) ? envelope.data.stream : [];
        });
    }

    function isDirectUrl(url) {
        var match = /^https?:\/\/(?:[^\/?#@]*@)?([^\/?#:]+|\[[^\]]*\])(?::\d*)?([^?#]*)/i.exec(url);
        if (!match) return false;
        var host = match[1].toLowerCase();
        if (host === "localhost" || /\.local$/.test(host) || host.charAt(0) === "[") return false;
        if (/^(0|10|127)\.\d+\.\d+\.\d+$|^192\.168\.\d+\.\d+$|^169\.254\.\d+\.\d+$|^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host)) return false;
        return match[2].toLowerCase().indexOf("/proxy/") === -1;
    }

    function toAbsoluteUrl(url, base) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
        var parts = /^(https?:)(\/\/[^\/?#]+)([^?#]*)/i.exec(base);
        if (!parts) return "";
        if (url.indexOf("//") === 0) return parts[1] + url;
        if (url.charAt(0) === "?") return parts[1] + parts[2] + parts[3] + url;
        var cut = url.search(/[?#]/);
        var path = cut === -1 ? url : url.slice(0, cut);
        if (path.charAt(0) !== "/") path = parts[3].slice(0, parts[3].lastIndexOf("/") + 1) + path;
        var out = [];
        var pieces = path.split("/");
        for (var i = 1; i < pieces.length; i++) {
            if (pieces[i] === "..") out.pop();
            else if (pieces[i] !== ".") out.push(pieces[i]);
        }
        if (/\/\.\.?$/.test(path)) out.push("");
        return parts[1] + parts[2] + "/" + out.join("/") + (cut === -1 ? "" : url.slice(cut));
    }

    function qualityOf(height) {
        if (height >= 2160) return "2160p";
        if (height >= 1080) return "1080p";
        return "";
    }

    function credibleHeight(height, codecs) {
        var match = /(?:^|,)\s*avc[13]\.[0-9a-f]{4,}([0-9a-f]{2})\s*(?:,|$)/i.exec(codecs);
        var level = match ? parseInt(match[1], 16) : 0;
        if (height < 2160 || !level || level >= 51) return height;
        return level >= 40 ? 1080 : 720;
    }

    function parseVariants(text, master) {
        var variants = [];
        var pending = null;
        if (text.indexOf("#EXTM3U") === -1) return variants;
        text.slice(0, 32768).split("\n").forEach(function (rawLine) {
            var line = rawLine.trim();
            if (line.indexOf("#EXT-X-STREAM-INF:") === 0) {
                var size = /RESOLUTION=(\d+)x(\d+)/i.exec(line);
                var codecs = /\bCODECS="([^"]*)"/i.exec(line);
                var bw = /\bBANDWIDTH=(\d+)/i.exec(line);
                var avgBw = /\bAVERAGE-BANDWIDTH=(\d+)/i.exec(line);
                pending = {
                    height: credibleHeight(size ? Math.max(Number(size[2]), Math.round(Number(size[1]) * 9 / 16)) : 0, codecs ? codecs[1] : ""),
                    videoOnly: /\bAUDIO="[^"]+"/i.test(line),
                    hdr: /VIDEO-RANGE=(PQ|HLG)/i.test(line),
                    bandwidth: bw ? parseInt(bw[1], 10) : 0,
                    avgBandwidth: avgBw ? parseInt(avgBw[1], 10) : 0,
                    codecs: codecs ? codecs[1] : ""
                };
            } else if (pending && line && line.charAt(0) !== "#") {
                pending.url = toAbsoluteUrl(line, master);
                variants.push(pending);
                pending = null;
            }
        });
        return variants;
    }

    function buildSubtitles(captions) {
        // Yalniz Turkce altyazilar: captions ayni stream'den geldigi icin
        // encode ile senkron olur. Diger diller elenir.
        var seen = {};
        var out = [];
        (Array.isArray(captions) ? captions : []).forEach(function (caption) {
            var url = String((caption && caption.url) || "").trim();
            var langRaw = String((caption && caption.language) || "").trim();
            var langLow = langRaw.toLowerCase();
            var isTr = langLow === "tr" || langLow === "tur" || langLow === "turkish" || langLow === "turkce" ||
                /t[\u00fcu]rk/i.test(langRaw) || /(?:^|[/_\-])tr(?:[/_\-.]|$)/i.test(url);
            if (!isDirectUrl(url) || !isTr || seen["$" + url]) return;
            seen["$" + url] = true;
            out.push({ url: url, language: "tr", name: langRaw || "Turkish", lang: langRaw || "Turkish" });
        });
        return out;
    }

    // Master'daki gomulu altyazi rendisyonlari (varsa): ayni encode'a ait
    // oldugu icin senkronu tamdir. URI cozunur; TR rendisyonlar alinir.
    function parseSubtitleRenditions(text, masterUrl) {
        var out = [];
        String(text || "").split("\n").forEach(function (rawLine) {
            var line = rawLine.trim();
            if (line.indexOf("#EXT-X-MEDIA:") !== 0 || !/TYPE=SUBTITLES/i.test(line)) return;
            var uri = /URI="([^"]+)"/i.exec(line);
            if (!uri) return;
            var lang = ((/LANGUAGE="([^"]+)"/i.exec(line)) || [])[1] || "";
            var name = ((/NAME="([^"]+)"/i.exec(line)) || [])[1] || "";
            var low = (lang + " " + name).toLowerCase();
            if (low === "tr" || low === "tur" || /t[üu]rk|turkish/.test(low)) {
                out.push({
                    url: toAbsoluteUrl(uri[1], masterUrl),
                    language: "tr",
                    name: name || lang || "Turkish",
                    lang: name || lang || "Turkish"
                });
            }
        });
        return out;
    }

    function codecLabelOf(codecs) {
        var c = String(codecs || "").toLowerCase();
        if (/\bav01\b/.test(c)) return "AV1";
        if (/\bhvc1\b|\bhev1\b/.test(c)) return "H.265";
        if (/\bavc[13]\b/.test(c)) return "H.264";
        if (/\bvp09\b/.test(c)) return "VP9";
        return "";
    }

    function sumExtinf(text) {
        var total = 0;
        var found = false;
        String(text || "").split("\n").forEach(function (line) {
            var m = /#EXTINF:([\d.]+)/.exec(line);
            if (m) { total += parseFloat(m[1]); found = true; }
        });
        return found ? total : 0;
    }

    function fmtSize(bytes) {
        if (!bytes || bytes <= 0) return "";
        if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(2).replace(/\.?0+$/, "") + " GB";
        return Math.round(bytes / 1048576) + " MB";
    }

    // Bitrate bilinmeyen medya playlist'lerinde ilk segmentin boyutu +
    // suresinden ortalama bitrate tahmini (Range probe).
    function probeBitrateFromMedia(text, mediaUrl) {
        var lines = String(text || "").split("\n");
        var segDur = 0;
        var segUrl = "";
        for (var i = 0; i < lines.length; i++) {
            var m = /#EXTINF:([\d.]+)/.exec(lines[i]);
            if (m) segDur = parseFloat(m[1]);
            var ln = lines[i].trim();
            if (ln && ln.charAt(0) !== "#" && segDur > 0) { segUrl = ln; break; }
        }
        if (!segUrl || !segDur) return Promise.resolve(0);
        var abs = toAbsoluteUrl(segUrl, mediaUrl);
        var headers = {};
        for (var k in HEADERS) headers[k] = HEADERS[k];
        headers.Range = "bytes=0-0";
        return fetch(abs, { headers: headers }).then(function (res) {
            var cr = res && res.headers && res.headers.get ? (res.headers.get("content-range") || "") : "";
            var total = /\/(\d+)$/.exec(cr);
            if (!total) return 0;
            if (res.body && res.body.cancel) { try { res.body.cancel(); } catch (e) {} }
            return parseInt(total[1], 10) * 8 / segDur;
        }).then(null, function () { return 0; });
    }

    // Mbps + tahmini boyut: bitrate (master BANDWIDTH veya segment probu) x
    // medya oynatma suresi (EXTINF toplami) / 8. Tek varyantli master
    // playlist'lerde (Polaris) once varyant cozunur, sonra medya cekilir.
    function enrichRow(row) {
        if (row.quality !== "1080p" && row.quality !== "2160p") return Promise.resolve(row);
        var mediaUrl = row._mediaUrl || row.url;
        function finishWithMedia(text, mUrl, bitrate) {
            var dur = sumExtinf(text);
            if (!dur) return Promise.resolve(row);
            var chain = bitrate ? Promise.resolve(bitrate) : probeBitrateFromMedia(text, mUrl);
            return chain.then(function (br) {
                if (br) {
                    row.mbps = br / 1000000;
                    row.sizeStr = fmtSize(br * dur / 8);
                }
                return row;
            });
        }
        return fetchText(mediaUrl).then(function (text) {
            var dur = sumExtinf(text);
            var bitrate = row.avgBandwidth || row.bandwidth || 0;
            if (dur) return finishWithMedia(text, mediaUrl, bitrate);
            var variants = parseVariants(text, mediaUrl);
            if (!variants.length) return row;
            variants.sort(function (a, b) { return b.height - a.height; });
            var v = variants[0];
            if (!row.codecLabel) row.codecLabel = codecLabelOf(v.codecs);
            var br2 = bitrate || v.avgBandwidth || v.bandwidth || 0;
            return fetchText(v.url).then(function (mt) {
                return finishWithMedia(mt, v.url, br2);
            }).then(null, function () { return row; });
        }).then(null, function () { return row; });
    }

    function enrichRows(rows) {
        return Promise.all(rows.map(enrichRow)).then(function () { return rows; });
    }

    function fetchRows(server, stream) {
        var url = String((stream && stream.playlist) || "").trim();
        var type = String((stream && stream.type) || "").trim().toLowerCase();
        if (!isDirectUrl(url) || (type !== "" && type !== "hls" && type !== "m3u8")) return Promise.resolve([]);
        var subtitles = buildSubtitles(stream.captions);
        var named = /\/(1080|2160)p\.m3u8(?:\?|$)/i.exec(url);
        if (named) return enrichRows([{ server: server, url: url, quality: named[1] + "p", subtitles: subtitles }]);
        return fetchText(url).then(function (text) {
            var rows = [];
            var best = 0;
            var dropped = false;
            var bestHdr = false;
            var bestVariant = null;
            // Gomulu TR rendisyon varsa ekle (API captions oncelikli kalir;
            // ayni encode'a ait oldugu icin ikisi de senkron).
            var effectiveSubs = subtitles.slice();
            parseSubtitleRenditions(text, url).forEach(function (rs) {
                if (!effectiveSubs.some(function (x) { return x.url === rs.url; })) effectiveSubs.push(rs);
            });
            function push(target, height, hdr, variant) {
                rows.push({
                    server: server, url: target, quality: qualityOf(height), hdr: hdr, subtitles: effectiveSubs,
                    bandwidth: variant && variant.bandwidth ? variant.bandwidth : 0,
                    avgBandwidth: variant && variant.avgBandwidth ? variant.avgBandwidth : 0,
                    codecLabel: variant ? codecLabelOf(variant.codecs) : "",
                    _mediaUrl: target
                });
            }
            parseVariants(text, url).sort(function (a, b) { return b.height - a.height; }).forEach(function (variant) {
                if (variant.height > best) {
                    best = variant.height;
                    bestHdr = variant.hdr;
                    bestVariant = variant;
                }
                if (variant.videoOnly) dropped = true;
                else push(variant.url, variant.height, variant.hdr, variant);
            });
            if (dropped) {
                push(url, best, bestHdr, bestVariant);
                if (bestVariant && rows.length) rows[rows.length - 1]._mediaUrl = bestVariant.url;
            }
            return enrichRows(rows);
        });
    }

    function rank(rows) {
        var seen = {};
        return rows.filter(function (row) {
            if (!QUALITY_RANK[row.quality] || !isDirectUrl(row.url) || seen["$" + row.url]) return false;
            seen["$" + row.url] = true;
            return true;
        }).map(function (row, index) {
            return { row: row, index: index };
        }).sort(function (a, b) {
            return QUALITY_RANK[b.row.quality] - QUALITY_RANK[a.row.quality] || a.index - b.index;
        }).map(function (item) {
            return item.row;
        });
    }

    function buildSortTag(position) {
        var bits = position.toString(2);
        while (bits.length < 20) bits = "0" + bits;
        return bits.split("").map(function (bit) {
            return bit === "1" ? "\uFEFF" : "\u200B";
        }).join("");
    }

    function toStream(row, position) {
        var label = (IS_SMART || (IS_TV && mediaType === "tv") ? "" : buildSortTag(position))
            + [PROVIDER, row.server, row.quality].join(" \u2022 ")
            + (row.hdr ? " \u2022 HDR" : "");
        var details = [];
        if (row.codecLabel) details.push(row.codecLabel);
        if (row.mbps) details.push("~" + row.mbps.toFixed(1) + " Mbps");
        if (row.sizeStr) details.push("~" + row.sizeStr);
        var stream = {
            name: label,
            title: details.length ? (label + "\n" + details.join(" \u2022 ")) : label,
            url: row.url,
            quality: row.quality,
            type: "hls",
            headers: HEADERS
        };
        if (row.subtitles.length) stream.subtitles = row.subtitles;
        return stream;
    }

    try {
        var query = buildQuery();
        if (!query) return Promise.resolve([]);

        var session = buildSession();
        var jobs = SERVERS.map(function (name, index) { return { name: name, index: index }; });

        function fetchServer(job) {
            return fetchLane(session, query, job).then(function (streams) {
                if (!IS_SMART) return runAll(streams, function (stream) { return fetchRows(job.name, stream); });
                return streams.reduce(function (chain, stream) {
                    return chain.then(function (lists) {
                        return fetchRows(job.name, stream).then(function (rows) { return lists.concat([rows]); });
                    });
                }, Promise.resolve([]));
            });
        }

        return runAll(BLOCKING ? jobs : [null].concat(jobs), function (job) {
            return job ? fetchServer(job) : fetchServers();
        }).then(function (results) {
            var listed = BLOCKING ? [] : results.shift() || [];
            var extra = listed.filter(function (name) { return SERVERS.indexOf(name) === -1; })
                .map(function (name, index) { return { name: name, index: SERVERS.length + index }; });
            return runAll(extra, fetchServer).then(function (more) {
                var rows = [];
                results.concat(more).forEach(function (lists) {
                    (lists || []).forEach(function (list) {
                        rows = rows.concat(list || []);
                    });
                });
                return rank(rows).map(toStream);
            });
        }).then(null, function () {
            return [];
        });
    } catch (e) {
        return Promise.resolve([]);
    }
}

module.exports = { getStreams: getStreams };
