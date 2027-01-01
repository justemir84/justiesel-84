(function () {
  "use strict";

  var BASE = "https://vidly.pro";
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
  var TIMEOUT = 15000;
  var DECODE_KEY = "vY7#qL2!mZ9@wK4$";

  function fetchText(url, headers, timeout) {
    var h = { "User-Agent": UA };
    var k;
    if (headers) {
      for (k in headers) {
        if (Object.prototype.hasOwnProperty.call(headers, k)) h[k] = headers[k];
      }
    }
    var timer = null;
    var work = fetch(url, { headers: h });
    if (typeof setTimeout === "function") {
      var timeoutP = new Promise(function (_, reject) {
        timer = setTimeout(function () { reject(new Error("timeout")); }, timeout || TIMEOUT);
      });
      work = Promise.race([work, timeoutP]);
    }
    return work.then(function (res) {
      if (timer && typeof clearTimeout === "function") clearTimeout(timer);
      if (!res || !res.ok) return null;
      return res.text();
    }).catch(function () {
      if (timer && typeof clearTimeout === "function") clearTimeout(timer);
      return null;
    });
  }

  function fetchJson(url, headers) {
    return fetchText(url, headers).then(function (txt) {
      if (!txt) return null;
      try { return JSON.parse(txt); } catch (e) { return null; }
    });
  }

  // --- v1.* yanit cozumu: base64url + 12 bayt nonce + XOR akis (istemci tj() ile ayni) ---
  var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  function b64urlBytes(str) {
    var s = String(str).replace(/-/g, "+").replace(/_/g, "/");
    var out = [];
    var val = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (c === "=") break;
      var idx = B64.indexOf(c);
      if (idx === -1) continue;
      val = (val << 6) | idx;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out.push((val >> bits) & 255);
      }
    }
    return out;
  }

  function utf8Decode(bytes) {
    var out = "", i = 0;
    while (i < bytes.length) {
      var b = bytes[i];
      if (b < 0x80) { out += String.fromCharCode(b); i += 1; }
      else if (b < 0xe0 && i + 1 < bytes.length) { out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f)); i += 2; }
      else if (b < 0xf0 && i + 2 < bytes.length) { out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f)); i += 3; }
      else if (i + 3 < bytes.length) {
        var cp = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3f) << 12) | ((bytes[i + 2] & 0x3f) << 6) | (bytes[i + 3] & 0x3f);
        cp -= 0x10000;
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
        i += 4;
      } else { i += 1; }
    }
    return out;
  }

  function decodePayload(text) {
    if (!text || text.indexOf("v1.") !== 0) return null;
    var all = b64urlBytes(text.slice(3));
    if (all.length < 13) return null;
    var nonce = all.slice(0, 12);
    var data = all.slice(12);
    var words = [];
    for (var n = 0; n < 4; n++) {
      var s = (0x811c9dc5 ^ Math.imul(0x9e3779b9, n)) >>> 0;
      for (var i = 0; i < DECODE_KEY.length; i++) s = Math.imul(s ^ DECODE_KEY.charCodeAt(i), 0x1000193) >>> 0;
      for (var j = 0; j < nonce.length; j++) s = Math.imul(s ^ nonce[j], 0x1000193) >>> 0;
      words.push(s);
    }
    var w0 = words[0], w1 = words[1], w2 = words[2], w3 = words[3];
    var r = 0;
    for (var t = 0; t < data.length; t++) {
      if ((3 & t) === 0) {
        w2 >>>= 0; w3 >>>= 0;
        var x = ((w0 >>>= 0) + (w1 >>>= 0)) | 0;
        w0 = w1 ^ (w1 >>> 9);
        w1 = (w2 + (w2 << 3)) | 0;
        w3 = (w3 + 1) | 0;
        x = (x + w3) | 0;
        w2 = (((w2 << 21) | (w2 >>> 11)) + x) | 0;
        r = x >>> 0;
      }
      data[t] ^= (r >>> ((3 & t) * 8)) & 255;
    }
    try { return JSON.parse(utf8Decode(data)); } catch (e) { return null; }
  }

  function pagePath(isTv, tmdbId, s, e) {
    return isTv ? "/tv/" + tmdbId + "/" + s + "/" + e : "/movie/" + tmdbId;
  }

  function pageToken(isTv, tmdbId, s, e) {
    return fetchText(BASE + pagePath(isTv, tmdbId, s, e), { Accept: "text/html" }).then(function (html) {
      if (!html) return null;
      var m = /token\\?":\\?"([^"\\]+)/.exec(html);
      var tm = /<title>([^<]+)<\/title>/i.exec(html);
      var title = tm ? tm[1].replace(/\s*[·•�\-–—]\s*Vidly\s*$/i, "").replace(/\s*Vidly\s*$/i, "").trim() : "";
      return { token: m ? m[1] : null, title: title };
    });
  }

  function fetchSources(isTv, tmdbId, s, e, providerId, token) {
    var qs = "kind=" + (isTv ? "tv" : "movie") + "&provider=" + encodeURIComponent(providerId || "") +
      "&t=" + encodeURIComponent(token) + "&tmdb=" + encodeURIComponent(String(tmdbId));
    if (isTv) qs += "&s=" + s + "&e=" + e;
    return fetchText(BASE + "/api/sources?" + qs, { Accept: "application/json" }).then(function (txt) {
      if (!txt) return null;
      return decodePayload(txt.trim());
    });
  }

  function fetchTurkishSubs(isTv, tmdbId, s, e) {
    var qs = "kind=" + (isTv ? "tv" : "movie") + "&tmdb=" + encodeURIComponent(String(tmdbId));
    if (isTv) qs += "&s=" + s + "&e=" + e;
    return fetchJson(BASE + "/api/subtitles?" + qs, { Accept: "application/json" }).then(function (j) {
      var list = (j && j.subtitles) || [];
      var out = [];
      list.forEach(function (sub) {
        if (!sub || !sub.url || out.length >= 4) return;
        var lang = String(sub.lang || "").toLowerCase();
        var label = String(sub.label || "");
        if (lang === "tr" || lang === "tur" || /turk/i.test(label)) {
          out.push({ url: sub.url, language: "tr", lang: "tr", name: label || "Türkçe" });
        }
      });
      return out;
    });
  }

  function resolveUrl(baseUrl, ref) {
    if (!ref) return "";
    if (/^https?:\/\//i.test(ref)) return ref;
    var m = String(baseUrl || "").match(/^(https?:\/\/[^\/]+)/i);
    var origin = m ? m[1] : BASE;
    if (ref.charAt(0) === "/") return origin + ref;
    var dir = String(baseUrl).replace(/\/[^\/]*$/, "/");
    return dir + ref;
  }

  function parseMaster(text) {
    var out = { audios: [], subs: [], variants: [], hasTurkishAudio: false, maxHeight: 0 };
    var lines = String(text || "").split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line.indexOf("#EXT-X-MEDIA:") === 0) {
        if (/TYPE=SUBTITLES/i.test(line)) {
          var slm = /LANGUAGE="([^"]+)"/i.exec(line);
          var snm = /NAME="([^"]+)"/i.exec(line);
          var sum = /URI="([^"]+)"/i.exec(line);
          if (sum) out.subs.push({
            lang: slm ? slm[1].toLowerCase() : "",
            name: snm ? snm[1] : "",
            uri: sum[1]
          });
          continue;
        }
        if (!/TYPE=AUDIO/i.test(line)) continue;
        var lm = /LANGUAGE="([^"]+)"/i.exec(line);
        var nm = /NAME="([^"]+)"/i.exec(line);
        var lang = lm ? lm[1].toLowerCase() : "";
        var name = nm ? nm[1] : "";
        out.audios.push({ lang: lang, name: name });
        if (lang === "tr" || lang === "tur" || /türk|turk/i.test(name)) out.hasTurkishAudio = true;
      } else if (line.indexOf("#EXT-X-STREAM-INF") === 0) {
        var rm = /RESOLUTION=(\d+)x(\d+)/i.exec(line);
        var uri = "";
        for (var j = i + 1; j < Math.min(lines.length, i + 3); j++) {
          if (lines[j] && lines[j].trim() && lines[j].trim().charAt(0) !== "#") { uri = lines[j].trim(); break; }
        }
        var h = rm ? parseInt(rm[2], 10) || 0 : 0;
        if (h > out.maxHeight) out.maxHeight = h;
        out.variants.push({ height: h, uri: uri });
      }
    }
    return out;
  }

  function qualityLabel(height) {
    if (height >= 2160) return "2160p";
    if (height >= 1440) return "1440p";
    if (height >= 1080) return "1080p";
    if (height >= 720) return "720p";
    if (height >= 480) return "480p";
    if (height > 0) return height + "p";
    return "Auto";
  }

  function maxQualityOf(stream) {
    var best = "";
    var bestRank = -1;
    (stream.qualities || []).forEach(function (q) {
      var rank = qRank(String(q));
      if (rank > bestRank) { bestRank = rank; best = String(q); }
    });
    return best;
  }

  function qRank(q) {
    q = String(q || "").toLowerCase();
    if (/2160|4k/.test(q)) return 5;
    if (/1440/.test(q)) return 4;
    if (/1080/.test(q)) return 3;
    if (/720/.test(q)) return 2;
    if (/480/.test(q)) return 1;
    return 0;
  }

  // Master'daki gomulu TR altyazi rendisyonlari (ayni encode -> tam senkron).
  // API altyazilari (havuz, release farkina gore senkron kayabilir) bunlara
  // ek olarak korunur; kullanici oynatici menüsünden senkron olanı seçebilir.
  function renditionSubs(masterInfo, streamUrl) {
    var out = [];
    if (!masterInfo || !masterInfo.subs) return out;
    masterInfo.subs.forEach(function (s) {
      var isTr = s.lang === "tr" || s.lang === "tur" || /türk|turk/i.test(s.name || "");
      if (!isTr || !s.uri) return;
      out.push({
        url: resolveUrl(streamUrl, s.uri),
        language: "tr",
        lang: s.name || "Turkish",
        name: s.name || "Turkish"
      });
    });
    return out;
  }

  function mergeSubs(apiSubs, rendSubs) {
    var out = [], seen = {};
    (apiSubs || []).concat(rendSubs || []).forEach(function (s) {
      if (!s || !s.url || seen[s.url]) return;
      seen[s.url] = true;
      out.push(s);
    });
    return out;
  }

  function buildTitles(baseTitle, serverLabel, dubTag, maxQuality) {
    var name = "Vidly - " + serverLabel + (dubTag ? " • TR Dublaj" : "");
    var line2 = serverLabel;
    if (maxQuality) line2 += " • Maks " + maxQuality;
    if (dubTag) line2 += " • Türkçe Dublaj";
    return {
      name: name,
      title: (baseTitle || "Vidly") + "\n" + line2
    };
  }

  function getStreams(tmdbId, mediaType, season, episode) {
    var tag = "[Vidly]";
    var isTv = mediaType === "tv" || mediaType === "series";
    var s = (season === null || typeof season === "undefined" || season === "") ? 1 : (isNaN(parseInt(season, 10)) ? 1 : parseInt(season, 10));
    var e = (episode === null || typeof episode === "undefined" || episode === "") ? 1 : (isNaN(parseInt(episode, 10)) ? 1 : parseInt(episode, 10));
    if (!tmdbId) return Promise.resolve([]);

    return pageToken(isTv, tmdbId, s, e).then(function (page) {
      if (!page || !page.token) { console.log(tag + " token alinamadi"); return []; }
      var baseTitle = page.title;
      var jobs = [
        fetchSources(isTv, tmdbId, s, e, "orbit", page.token),
        fetchSources(isTv, tmdbId, s, e, "zephyr", page.token),
        fetchTurkishSubs(isTv, tmdbId, s, e)
      ];
      return Promise.all(jobs).then(function (res) {
        var edgeData = res[0], zephyrData = res[1], trSubs = res[2] || [];
        var out = [];
        var chain = Promise.resolve();

        function addStream(serverLabel, stream, masterInfo) {
          if (!stream || !stream.url) return;
          var maxQ = maxQualityOf(stream);
          var h = masterInfo && masterInfo.maxHeight ? masterInfo.maxHeight : 0;
          if (h && qRank(qualityLabel(h)) > qRank(maxQ)) maxQ = qualityLabel(h);
          if (!maxQ && stream.quality) maxQ = String(stream.quality);
          var dub = !!(masterInfo && masterInfo.hasTurkishAudio);
          var t = buildTitles(baseTitle, serverLabel, dub, maxQ);
          out.push({
            name: t.name,
            title: t.title,
            url: stream.url,
            quality: maxQ || "Auto",
            isM3u8: true,
            type: "hls",
            provider: "vidly",
            headers: { "User-Agent": UA, Referer: BASE + "/" },
            subtitles: mergeSubs(trSubs, renditionSubs(masterInfo, stream.url))
          });
        }

        // Edge (orbit): master'dan TR dublaj + maks cozunurluk.
        (edgeData && edgeData.streams || []).forEach(function (stream) {
          chain = chain.then(function () {
            return fetchText(stream.url, { Referer: BASE + "/" }).then(function (txt) {
              var info = txt ? parseMaster(txt) : null;
              addStream(stream.label || "Edge", stream, info);
            });
          });
        });

        // Zephyr: master'dan en yuksek varyanti dogrudan cek (Auto'ya birakma).
        chain = chain.then(function () {
          var streams = (zephyrData && zephyrData.streams) || [];
          var zchain = Promise.resolve();
          streams.forEach(function (stream) {
            zchain = zchain.then(function () {
              return fetchText(stream.url, { Referer: BASE + "/" }).then(function (txt) {
                var info = txt ? parseMaster(txt) : null;
                if (info && info.variants.length) {
                  var best = info.variants[0];
                  info.variants.forEach(function (v) { if (v.height > best.height) best = v; });
                  var variantUrl = resolveUrl(stream.url, best.uri);
                  var maxQ = qualityLabel(best.height);
                  var t = buildTitles(baseTitle, "Zephyr", false, maxQ);
                  out.push({
                    name: t.name,
                    title: t.title,
                    url: variantUrl,
                    quality: maxQ,
                    isM3u8: true,
                    type: "hls",
                    provider: "vidly",
                    headers: { "User-Agent": UA, Referer: BASE + "/" },
                    subtitles: mergeSubs(trSubs, renditionSubs(info, stream.url))
                  });
                } else {
                  addStream("Zephyr", stream, info);
                }
              });
            });
          });
          return zchain;
        });

        return chain.then(function () {
          console.log(tag + " streams:", out.length, "tr subs:", trSubs.length);
          return out;
        });
      });
    }).catch(function (err) {
      console.log(tag + " Hata: " + (err && err.message));
      return [];
    });
  }

  function onSettings() {
    return [];
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      getStreams: getStreams,
      onSettings: onSettings,
      _test: { decodePayload: decodePayload, parseMaster: parseMaster }
    };
  } else {
    this.getStreams = getStreams;
    this.onSettings = onSettings;
  }
})();
