/**
 * JustNet - NetMirror (netmirror.ltd / netmirrors.vip / netmirror.film) saglayicisi - Nuvio
 *
 * Akis:
 *   /watch-tmdb/{tmdb} -> player-config data-et token
 *   -> /api/embed-tmdb/{tmdb} -> cr { c:[{sid,dp}] } (NetMirror katalog referansi)
 *   -> h5-api.aoneroom.com /subject/play -> MP4 (720p+) + /subject/caption altyazilar.
 *   Eski dogrudan embed yaniti (mode hls/proxy, streams[]/mp4/m3u8) da desteklenir.
 *   Dublajlar: /api/variants-tmdb -> yalniz Turkish/English dub (her biri ayri stream).
 *   Altyazilar: yalniz Turkce (tr / Turkce) altyazi donulur; diger diller elenir.
 *
 * Onemli:
 *   - Eski net78.cc / net79.cc aynalari kapandi; guncel aynalar sirayla denenir.
 *   - embed-tmdb artik mode:"none" + cr donduruyor; akis aoneroom play ucundan alinir.
 *   - play/caption istegi Referer: https://123moviesfree.club/movies/{detailPath} ister.
 *   - play/caption istegi "x-fetch-thief: everyday + U+00A0" basligi ister. OkHttp
 *     tabanli Nuvio runtime'i non-ASCII baslik degerini reddettigi icin bu iki istek
 *     H5_PROXIES uzerinden gonderilir; proxy basligi sunucu tarafinda ekler.
 *   - Medya (bcdnxw.hakunaymatata.com) Referer: https://123moviesfree.club/ ister (yoksa 429).
 *   - Filmlerde se/ep gonderilmez; dizilerde &se=&ep= zorunlu.
 *   - ES5/Promise (Hermes/QuickJS uyumlu): const/let, arrow, async/await, backtick yok.
 */
(function () {
  "use strict";

  var PROVIDER = "JustNet";
  var BASE_URLS = ["https://netmirror.ltd", "https://netmirrors.vip", "https://netmirror.film"];
  var NM_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Mobile Safari/537.36";
  var H5_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";
  var H5_API = "https://h5-api.aoneroom.com/wefeed-h5api-bff";
  var H5_PROXIES = [
    "https://justnet-h5-vercel.vercel.app/api/h5",
    "https://justnet-h5-vercel-eu.vercel.app/api/h5"
  ];
  var MEDIA_REFERER = "https://123moviesfree.club/";
  var STREAM_HEADERS = {
    "User-Agent": H5_UA,
    "Referer": MEDIA_REFERER
  };
  var TIMEOUT = 10000;
  var MAX_SUBS = 40;
  var LANGS = {
    arabic: "Arabic", bangla: "Bengali", bengali: "Bengali", chinese: "Chinese",
    english: "English", french: "French", german: "German", gujarati: "Gujarati",
    hindi: "Hindi", indonesian: "Indonesian", italian: "Italian", japanese: "Japanese",
    kannada: "Kannada", korean: "Korean", malayalam: "Malayalam", marathi: "Marathi",
    portuguese: "Portuguese", punjabi: "Punjabi", russian: "Russian", spanish: "Spanish",
    tamil: "Tamil", telugu: "Telugu", thai: "Thai", turkish: "Turkish",
    "türkçe": "Turkish", turkce: "Turkish", tr: "Turkish",
    en: "English", eng: "English",
    urdu: "Urdu", vietnamese: "Vietnamese"
  };

  function list(value) {
    return Array.isArray(value) ? value : [];
  }

  function isObject(value) {
    return !!value && typeof value === "object";
  }

  function fetchTimeout(url, options, timeout) {
    timeout = timeout || TIMEOUT;
    var timer = null;
    var guard = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error("Timeout")); }, timeout);
    });
    return Promise.race([fetch(url, options || {}), guard]).then(function (res) {
      if (timer) clearTimeout(timer);
      return res;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function fetchJson(url, options) {
    return fetchTimeout(url, options).then(function (res) {
      return res && res.ok ? res.text() : "";
    }).then(function (body) {
      body = String(body || "").trim();
      if (!body || body.charAt(0) === "<") return null;
      try {
        return JSON.parse(body);
      } catch (e) {
        return null;
      }
    }).catch(function () {
      return null;
    });
  }

  function nmHeaders(base) {
    return {
      "User-Agent": NM_UA,
      "Referer": base + "/",
      "Accept": "application/json, text/plain, */*"
    };
  }

  // Token, /watch-tmdb/{id} sayfasindaki player-config'in data-et alaninda.
  function getToken(base, contentId) {
    return fetchTimeout(base + "/watch-tmdb/" + contentId, {
      method: "GET",
      headers: { "User-Agent": NM_UA, "Accept": "text/html, */*" }
    }).then(function (res) {
      return res && res.ok ? res.text() : "";
    }).then(function (html) {
      var match = String(html || "").match(/data-et="([^"]+)"/);
      return match ? match[1] : "";
    }).catch(function () {
      return "";
    });
  }

  // Aynalari sirayla dener: token al -> embed-tmdb + variants-tmdb.
  function resolveEmbed(contentId, isTv, season, episode) {
    function tryBase(index) {
      if (index >= BASE_URLS.length) return Promise.resolve(null);
      var base = BASE_URLS[index];
      var type = isTv ? "tv" : "movie";
      var qs = isTv ? "se=" + encodeURIComponent(season) + "&ep=" + encodeURIComponent(episode) : "";
      var variantsUrl = base + "/api/variants-tmdb/" + type + "/" + contentId + (qs ? "?" + qs : "");
      var embedBase = base + "/api/embed-tmdb/" + contentId + "?type=" + type + (qs ? "&" + qs : "");
      var headers = nmHeaders(base);

      return getToken(base, contentId).then(function (et) {
        if (!et) return tryBase(index + 1);

        function attempt(token, retries) {
          var embedUrl = embedBase + (token ? "&et=" + encodeURIComponent(token) : "");
          return Promise.all([
            fetchJson(embedUrl, { headers: headers }),
            fetchJson(variantsUrl, { headers: headers })
          ]).then(function (results) {
            var embed = results[0];
            var variants = results[1];
            if (embed && embed.needToken && retries > 0) {
              return getToken(base, contentId).then(function (fresh) {
                if (!fresh || fresh === token) return tryBase(index + 1);
                return attempt(fresh, retries - 1);
              });
            }
            if (!embed || embed.ok !== true) return tryBase(index + 1);
            return {
              base: base,
              contentId: contentId,
              embed: embed,
              variants: variants,
              embedUrl: embedUrl
            };
          });
        }

        return attempt(et, 2);
      });
    }

    return tryBase(0);
  }

  function getTier(height) {
    var match = String(height == null ? "" : height).match(/\d+/);
    var pixels = match ? parseInt(match[0], 10) : 0;
    if (pixels >= 2160) return 2160;
    if (pixels >= 1080 && pixels < 1440) return 1080;
    if (pixels >= 720 && pixels < 1080) return 720;
    // 480p ve alti filtrelenir: 720p altindaki tier 0 doner, stream listesine girmez.
    return 0;
  }

  function buildSortPrefix(tier) {
    var idx = [2160, 1080, 720].indexOf(tier);
    if (idx < 0) idx = 0;
    var bits = idx.toString(2);
    while (bits.length < 20) bits = "0" + bits;
    var out = "";
    for (var i = 0; i < bits.length; i++) {
      out += bits.charAt(i) === "1" ? "\uFEFF" : "\u200B";
    }
    return out;
  }

  function formatFileSize(bytes) {
    var value = Number(bytes);
    if (!isFinite(value) || value <= 0) return "";
    var gigabytes = value / Math.pow(1024, 3);
    if (gigabytes >= 1) {
      return gigabytes.toFixed(2).replace(/\.?0+$/, "") + " GB";
    }
    return Math.round(value / (1024 * 1024)) + " MB";
  }

  function parseVariantLanguage(rawLanguage) {
    var raw = String(rawLanguage || "").trim();
    var match = raw.match(/^(.*)\s+dub$/i);
    if (!match) return "";
    var tokens = match[1].split(/[\s+,&\/|.:;_()\[\]{}-]+/);
    for (var i = 0; i < tokens.length; i++) {
      var mapped = LANGS[String(tokens[i]).toLowerCase()];
      if (mapped) return mapped;
    }
    return "";
  }

  function selectDubVariants(payload) {
    // Yalniz Turkce ve Ingilizce dublaj donulur; Turkce sirada onde.
    var preferred = ["Turkish", "English"];
    var variants = list(payload && payload.variants);
    var out = [];
    var seenSid = {};
    var seenLang = {};

    for (var i = 0; i < variants.length; i++) {
      var variant = variants[i];
      if (!isObject(variant) || variant.isOriginal === true) continue;
      var language = parseVariantLanguage(variant.language);
      if (preferred.indexOf(language) === -1) continue;
      var subjectId = String(variant.dubSubjectId || "");
      var detailPath = String(variant.detailPath || "");
      if (!subjectId || !detailPath) continue;
      if (seenSid[subjectId] || seenLang[language]) continue;
      seenSid[subjectId] = true;
      seenLang[language] = true;
      out.push({
        subjectId: subjectId,
        detailPath: detailPath,
        language: language,
        order: out.length
      });
    }

    out.sort(function (left, right) {
      var rankDiff = preferred.indexOf(left.language) - preferred.indexOf(right.language);
      return rankDiff !== 0 ? rankDiff : left.order - right.order;
    });
    return out.slice(0, preferred.length);
  }

  // Eski dogrudan embed cevabi (mode hls/proxy, streams[]/mp4/m3u8).
  function extractEmbedStreams(payload, language) {
    if (!payload || payload.ok !== true) return [];
    var raw = list(payload.streams);
    var entries = [];
    for (var i = 0; i < raw.length; i++) {
      var item = raw[i];
      if (!isObject(item)) continue;
      entries.push({
        url: item.url,
        height: item.resolution != null ? item.resolution : item.resolutions,
        size: item.size
      });
    }
    if (!entries.length && payload.mp4) {
      entries.push({ url: payload.mp4, height: payload.resolution, size: 0 });
    }
    if (!entries.length && payload.m3u8) {
      entries.push({ url: payload.m3u8, height: payload.resolution || 1080, size: 0 });
    }

    var out = [];
    for (var j = 0; j < entries.length; j++) {
      var entry = entries[j];
      var url = String(entry.url || "");
      var tier = getTier(entry.height);
      if (url.indexOf("http") !== 0 || !tier) continue;
      out.push({
        url: url,
        tier: tier,
        language: language || "Original",
        size: formatFileSize(entry.size)
      });
    }
    return out;
  }

  function isTurkishSubtitle(code, label) {
    var rawCode = String(code || "").trim().toLowerCase().replace(/_/g, "-");
    if (rawCode === "tr" || rawCode.indexOf("tr-") === 0 || rawCode === "tur" || rawCode === "turkish" ||
        rawCode === "türkçe" || rawCode === "turkce") {
      return true;
    }
    var rawLabel = String(label || "").trim().toLowerCase();
    return /t[üu]rk/.test(rawLabel) || rawLabel === "turkce";
  }

  function extractEmbedSubtitles(payload, base) {
    var captions = list(payload && payload.captions);
    var out = [];
    var seen = {};
    for (var i = 0; i < captions.length && out.length < MAX_SUBS; i++) {
      var caption = captions[i];
      if (!isObject(caption) || !caption.url) continue;
      var path = String(caption.url);
      var language = String(caption.lang || caption.language || caption.name || "Unknown");
      var name = String(caption.name || language);
      if (!isTurkishSubtitle(language, name)) continue;
      var url = path.indexOf("http") === 0
        ? path
        : base + (path.charAt(0) === "/" ? path : "/" + path);
      if (seen[url]) continue;
      seen[url] = true;
      out.push({ url: url, language: "tr", name: name, lang: name });
    }
    return out;
  }

  function extractAoneroomStreams(payload, language) {
    if (!payload || !isObject(payload.data)) return [];
    var data = payload.data;
    var entries = list(data.streams).concat(list(data.hls));
    var out = [];
    var seen = {};
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      if (!isObject(entry)) continue;
      var url = String(entry.url || "");
      if (url.indexOf("http") !== 0 || seen[url]) continue;
      var height = entry.resolutions != null ? entry.resolutions : entry.resolution;
      var tier = getTier(height);
      if (!tier) continue;
      seen[url] = true;
      out.push({
        url: url,
        tier: tier,
        language: language || "Original",
        size: formatFileSize(entry.size),
        _mediaId: entry.id ? String(entry.id) : ""
      });
    }
    return out;
  }

  // Dogrudan aoneroom istegi icin basliklar. "x-fetch-thief" degeri "everyday" +
  // U+00A0; basliksiz istekte aoneroom herkese 23 sn'lik onizleme dosyasi verir.
  function directH5Headers(detailPath) {
    return {
      "User-Agent": H5_UA,
      "Accept": "application/json",
      "Origin": "https://123moviesfree.club",
      "x-fetch-thief": "everyday\u00A0",
      "Referer": MEDIA_REFERER + "movies/" + detailPath
    };
  }

  // aoneroom play/download/caption JSON'unu once H5_PROXIES uzerinden alir.
  // Istemci istekleri tamamen ASCII basliklarla cikar; non-ASCII "x-fetch-thief"
  // degerini proxy upstream'e ekler. Proxy'ler erisilemezse dogrudan denenir.
  function fetchH5(op, params, directUrl, detailPath) {
    var query = "op=" + encodeURIComponent(op);
    for (var key in params) {
      if (!Object.prototype.hasOwnProperty.call(params, key)) continue;
      var value = params[key];
      if (value == null || value === "") continue;
      query += "&" + key + "=" + encodeURIComponent(String(value));
    }
    var index = 0;

    function tryProxy() {
      if (index >= H5_PROXIES.length) return Promise.resolve(null);
      var proxyBase = H5_PROXIES[index];
      index += 1;
      return fetchJson(proxyBase + "?" + query, {
        headers: { "Accept": "application/json" }
      }).then(function (payload) {
        if (payload && payload.code === 0) return payload;
        return tryProxy();
      });
    }

    return tryProxy().then(function (payload) {
      if (payload) return payload;
      return Promise.resolve().then(function () {
        return fetchJson(directUrl, { headers: directH5Headers(detailPath) });
      }).catch(function () {
        return null;
      });
    });
  }

  function fetchCaptions(subjectId, detailPath, mediaId) {
    if (!mediaId) return Promise.resolve([]);
    var directUrl = H5_API + "/subject/caption?format=MP4&id=" + encodeURIComponent(mediaId) +
      "&subjectId=" + encodeURIComponent(subjectId) +
      "&detailPath=" + encodeURIComponent(detailPath);
    return fetchH5("caption", {
      format: "MP4",
      id: mediaId,
      subjectId: subjectId,
      detailPath: detailPath
    }, directUrl, detailPath).then(function (payload) {
      var captions = list(payload && payload.data && payload.data.captions);
      var out = [];
      var seen = {};
      for (var i = 0; i < captions.length && out.length < MAX_SUBS; i++) {
        var caption = captions[i];
        if (!isObject(caption) || !caption.url) continue;
        var code = String(caption.lan || caption.lanName || "und");
        var label = String(caption.lanName || caption.lan || "und");
        // Senkron sorunu yasamamak icin kaynaktaki yalniz Turkce altyazilar donulur.
        if (!isTurkishSubtitle(code, label)) continue;
        var capUrl = String(caption.url);
        if (seen[capUrl]) continue;
        seen[capUrl] = true;
        // Nuvio "language" (ve gorunen "name") bekler; eski istemciler icin "lang" da yazilir.
        out.push({ url: capUrl, language: "tr", name: label, lang: label });
      }
      return out;
    });
  }

  // NetMirror embed'in verdigi subjectId/detailPath ile aoneroom play ucundan akis cozer.
  function resolvePlay(subjectId, detailPath, language, isTv, season, episode) {
    if (!subjectId || !detailPath) return Promise.resolve([]);
    var directUrl = H5_API + "/subject/play?subjectId=" + encodeURIComponent(subjectId) +
      "&detailPath=" + encodeURIComponent(detailPath) +
      (isTv ? "&se=" + encodeURIComponent(season) + "&ep=" + encodeURIComponent(episode) : "");
    return fetchH5("play", {
      subjectId: subjectId,
      detailPath: detailPath,
      se: isTv ? season : "",
      ep: isTv ? episode : ""
    }, directUrl, detailPath).then(function (payload) {
      var streams = extractAoneroomStreams(payload, language);
      if (!streams.length) return [];
      var mediaId = streams[0]._mediaId;
      return fetchCaptions(subjectId, detailPath, mediaId).then(function (subtitles) {
        for (var i = 0; i < streams.length; i++) {
          var stream = streams[i];
          delete stream._mediaId;
          if (subtitles.length) stream.subtitles = subtitles;
        }
        return streams;
      });
    });
  }

  function resolveRefs(refs, language, isTv, season, episode) {
    var clean = [];
    var raw = list(refs);
    for (var i = 0; i < raw.length && clean.length < 3; i++) {
      var ref = raw[i];
      if (isObject(ref) && ref.sid && ref.dp) {
        clean.push({ subjectId: String(ref.sid), detailPath: String(ref.dp) });
      }
    }
    var index = 0;

    function next() {
      if (index >= clean.length) return Promise.resolve([]);
      var ref = clean[index];
      index += 1;
      return resolvePlay(ref.subjectId, ref.detailPath, language, isTv, season, episode).then(function (streams) {
        return streams.length ? streams : next();
      });
    }

    return next();
  }

  function resolveDubVariant(result, variant, isTv, season, episode) {
    // Yeni akis: embed cr donduruyor -> varyant subjectId/detailPath ile play cagir.
    if (result.embed && result.embed.cr) {
      return resolvePlay(variant.subjectId, variant.detailPath, variant.language, isTv, season, episode);
    }
    // Eski akis: embed'e &dub=&dubdp= eklenerek dogrudan akis alinir.
    var dubUrl = result.embedUrl +
      "&dub=" + encodeURIComponent(variant.subjectId) +
      "&dubdp=" + encodeURIComponent(variant.detailPath);
    return fetchJson(dubUrl, { headers: nmHeaders(result.base) }).then(function (payload) {
      return extractEmbedStreams(payload, variant.language);
    });
  }

  function mergeStreamGroups(groups) {
    var byKey = {};
    var order = [];
    for (var g = 0; g < groups.length; g++) {
      var arr = list(groups[g]);
      for (var i = 0; i < arr.length; i++) {
        var stream = arr[i];
        if (!stream || !stream.url) continue;
        var key = String(stream.url).split("?")[0];
        var existing = byKey[key];
        if (!existing) {
          byKey[key] = stream;
          order.push(key);
        } else if (existing.language === "Original" && stream.language !== "Original") {
          byKey[key] = stream;
        }
      }
    }
    var out = [];
    for (var j = 0; j < order.length; j++) out.push(byKey[order[j]]);
    return out;
  }

  function returnStream(stream, subtitles) {
    var mainTitle = buildSortPrefix(stream.tier) + PROVIDER + " \u2022 " + stream.language;
    var quality = stream.tier + "P \u2022 " + (stream.size || stream.language);
    var result = {
      name: mainTitle,
      title: mainTitle,
      url: stream.url,
      quality: quality,
      type: String(stream.url).indexOf(".m3u8") !== -1 ? "hls" : "mp4",
      headers: STREAM_HEADERS
    };
    if (subtitles && subtitles.length) result.subtitles = subtitles;
    return result;
  }

  function getStreams(tmdbId, mediaType, season, episode) {
    var contentId = String(tmdbId == null ? "" : tmdbId);
    var isTv = String(mediaType || "").toLowerCase() === "tv";
    if (!/^\d+$/.test(contentId)) return Promise.resolve([]);
    if (isTv && (season == null || episode == null)) return Promise.resolve([]);
    var seasonNo = Number(season == null ? 1 : season);
    var episodeNo = Number(episode == null ? 1 : episode);
    if (!isFinite(seasonNo) || !isFinite(episodeNo)) return Promise.resolve([]);

    return resolveEmbed(contentId, isTv, seasonNo, episodeNo).then(function (result) {
      if (!result) return [];
      var embed = result.embed;
      var variants = result.variants;
      var legacySubtitles = extractEmbedSubtitles(embed, result.base);
      var legacyStreams = extractEmbedStreams(embed, "");

      var originalTask;
      if (legacyStreams.length) {
        originalTask = Promise.resolve(legacyStreams);
      } else {
        var refs = list(embed.cr && embed.cr.c);
        if (!refs.length && variants && variants.defaultSubjectId && variants.defaultDetailPath) {
          refs = [{ sid: variants.defaultSubjectId, dp: variants.defaultDetailPath }];
        }
        // Orijinal Ses varyantini yedek referans ekle: cr/default Hintce dublaj
        // konusuna isaret ediyorsa (yalniz 480p) orijinal konu kaciyordu.
        var allVariants = list(variants && variants.variants);
        for (var vi = 0; vi < allVariants.length; vi++) {
          var vv = allVariants[vi];
          if (!vv || vv.isOriginal !== true || !vv.dubSubjectId || !vv.detailPath) continue;
          var exists = false;
          for (var ri = 0; ri < refs.length; ri++) {
            if (refs[ri] && String(refs[ri].sid) === String(vv.dubSubjectId)) { exists = true; break; }
          }
          if (!exists) refs.push({ sid: vv.dubSubjectId, dp: vv.detailPath });
        }
        originalTask = resolveRefs(refs, "", isTv, seasonNo, episodeNo);
      }

      var dubTasks = selectDubVariants(variants).map(function (variant) {
        return resolveDubVariant(result, variant, isTv, seasonNo, episodeNo);
      });

      return Promise.all([originalTask, Promise.all(dubTasks)]).then(function (all) {
        var groups = [all[0]].concat(all[1]);
        var merged = mergeStreamGroups(groups);
        var out = [];
        for (var i = 0; i < merged.length; i++) {
          var stream = merged[i];
          out.push(returnStream(stream, stream.subtitles || legacySubtitles));
        }
        return out;
      });
    }).catch(function () {
      return [];
    });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { getStreams: getStreams };
  } else {
    this.getStreams = getStreams;
  }
})();
