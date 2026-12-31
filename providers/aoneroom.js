(function () {
  "use strict";

  var SITE = "https://123moviesfree.club";
  var PLAY = SITE + "/wefeed-h5api-bff/subject/play";
  var CAPTION = "https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/caption";
  var H5_PROXIES = [
    "https://justnet-h5-vercel.vercel.app/api/h5",
    "https://justnet-h5-vercel-eu.vercel.app/api/h5"
  ];
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";
  var TMDB_KEY = "90b2cae8d7161e8ba0f3836240d7d352";
  var TIMEOUT = 15000;
  var MAX_STREAMS = 8;
  var MAX_SUBS = 30;
  var MAX_CANDS = 4;

  function fetchTimeout(url, options, timeout) {
    timeout = timeout || TIMEOUT;
    var timer = null;
    var p = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error("Timeout")); }, timeout);
    });
    return Promise.race([fetch(url, options || {}), p]).then(function (res) {
      if (timer) clearTimeout(timer);
      return res;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function fetchJson(url, headers) {
    return fetchTimeout(url, { headers: headers }).then(function (r) {
      return r.ok ? r.json() : null;
    }, function () { return null; }).then(function (j) { return j || null; }, function () { return null; });
  }

  // justnet ile ayni proxy deseni: once Vercel proxy'leri (NBSP'yi sunucuda
  // ekler), basarisizsa dogrudan NBSP'li istek. Iki proxy de code===0 sartiyla.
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
      return fetchJson(proxyBase + "?" + query, { "Accept": "application/json" }).then(function (payload) {
        if (payload && payload.code === 0) return payload;
        return tryProxy();
      });
    }
    return tryProxy().then(function (payload) {
      if (payload) return payload;
      return fetchJson(directUrl, {
        "User-Agent": UA,
        "Accept": "application/json",
        "Origin": SITE,
        "x-fetch-thief": "everyday\u00A0",
        "Referer": SITE + "/movies/" + detailPath
      });
    });
  }

  // --- NetMirror embed akisi (justnet ile ayni): /watch-tmdb token ->
  // /api/embed-tmdb dogrudan akislar. Aoneroom play ucu artik misafire yalniz
  // 23 sn onizleme dondugu icin birincil yol budur; play asagida yedek kalir.
  var NM_BASES = ["https://netmirror.ltd", "https://netmirrors.vip", "https://netmirror.film"];
  var NM_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Mobile Safari/537.36";

  function nmHeaders(base) {
    return { "User-Agent": NM_UA, "Referer": base + "/", "Accept": "application/json, text/plain, */*" };
  }

  function fetchJsonNm(url, headers) {
    return fetchTimeout(url, { headers: headers }).then(function (r) {
      return r.ok ? r.text() : "";
    }, function () { return ""; }).then(function (body) {
      body = String(body || "").trim();
      if (!body || body.charAt(0) === "<") return null;
      try { return JSON.parse(body); } catch (e) { return null; }
    }).then(null, function () { return null; });
  }

  function getNmToken(base, contentId) {
    return fetchTimeout(base + "/watch-tmdb/" + contentId, {
      method: "GET",
      headers: { "User-Agent": NM_UA, "Accept": "text/html, */*" }
    }).then(function (r) { return r && r.ok ? r.text() : ""; }, function () { return ""; }).then(function (html) {
      var m = String(html || "").match(/data-et="([^"]+)"/);
      return m ? m[1] : "";
    }).then(null, function () { return ""; });
  }

  function resolveNmEmbed(contentId, isTv, s, e) {
    function tryBase(index) {
      if (index >= NM_BASES.length) return Promise.resolve(null);
      var base = NM_BASES[index];
      var type = isTv ? "tv" : "movie";
      var qs = isTv ? "se=" + encodeURIComponent(s) + "&ep=" + encodeURIComponent(e) : "";
      var embedBase = base + "/api/embed-tmdb/" + contentId + "?type=" + type + (qs ? "&" + qs : "");
      var headers = nmHeaders(base);
      return getNmToken(base, contentId).then(function (et) {
        if (!et) return tryBase(index + 1);
        function attempt(token, retries) {
          var embedUrl = embedBase + (token ? "&et=" + encodeURIComponent(token) : "");
          return fetchJsonNm(embedUrl, headers).then(function (embed) {
            if (embed && embed.needToken && retries > 0) {
              return getNmToken(base, contentId).then(function (fresh) {
                if (!fresh || fresh === token) return tryBase(index + 1);
                return attempt(fresh, retries - 1);
              });
            }
            if (!embed || embed.ok !== true) return tryBase(index + 1);
            return { base: base, embed: embed };
          });
        }
        return attempt(et, 2);
      });
    }
    return tryBase(0);
  }

  function nmTier(height) {
    var m = String(height == null ? "" : height).match(/\d+/);
    var px = m ? parseInt(m[0], 10) : 0;
    if (px >= 2160) return "2160p";
    if (px >= 720) return px >= 1080 ? "1080p" : "720p";
    return "";
  }

  function extractNmStreams(payload) {
    if (!payload || payload.ok !== true) return [];
    var entries = [];
    var raw = Array.isArray(payload.streams) ? payload.streams : [];
    for (var i = 0; i < raw.length; i++) {
      var it = raw[i];
      if (it && typeof it === "object") entries.push({ url: it.url, height: it.resolution != null ? it.resolution : it.resolutions, size: it.size });
    }
    if (!entries.length && payload.mp4) entries.push({ url: payload.mp4, height: payload.resolution, size: 0 });
    if (!entries.length && payload.m3u8) entries.push({ url: payload.m3u8, height: payload.resolution || 1080, size: 0 });
    var out = [], seen = {};
    for (var j = 0; j < entries.length; j++) {
      var url = String(entries[j].url || "");
      var q = nmTier(entries[j].height);
      if (url.indexOf("http") !== 0 || !q || seen[url]) continue;
      seen[url] = 1;
      var sz = Number(entries[j].size);
      out.push({ url: url, quality: q, size: isFinite(sz) && sz > 0 ? (sz / 1073741824).toFixed(1) + " GB" : "" });
    }
    out.sort(function (a, b) { return qRank(b.quality) - qRank(a.quality); });
    return out;
  }

  function extractNmSubtitles(payload, base) {
    var raw = (payload && Array.isArray(payload.captions)) ? payload.captions : [];
    var out = [], seen = {};
    for (var i = 0; i < raw.length && out.length < MAX_SUBS; i++) {
      var c = raw[i];
      if (!c || !c.url) continue;
      var path = String(c.url);
      var url = path.indexOf("http") === 0 ? path : base + (path.charAt(0) === "/" ? path : "/" + path);
      if (seen[url]) continue;
      seen[url] = 1;
      var label = String(c.name || c.lang || c.language || "und");
      var code = String(c.lang || c.language || "und");
      out.push({ url: url, language: code, name: label, lang: label });
    }
    return out;
  }

  function qRank(q) {
    q = String(q || "").toLowerCase();
    if (q === "auto") return 2.5;
    if (/2160|4k|uhd/.test(q)) return 5;
    if (/1440|2k/.test(q)) return 4;
    if (/1080|fhd/.test(q)) return 3;
    if (/720|hd/.test(q)) return 2;
    if (/480|sd/.test(q)) return 1;
    return 0.5;
  }

  function pad(n) { return (n < 10 ? "0" : "") + n; }

  function slugify(t) {
    var s = String(t || "").toLowerCase();
    var map = {
      "\u0131": "i", "\u0130": "i", "\u015f": "s", "\u011f": "g",
      "\u00fc": "u", "\u00f6": "o", "\u00e7": "c", "\u00e2": "a",
      "\u00ee": "i", "\u00fb": "u"
    };
    var out = "", i, ch;
    for (i = 0; i < s.length; i++) {
      ch = s.charAt(i);
      out += map[ch] || ch;
    }
    if (typeof out.normalize === "function") {
      try { out = out.normalize("NFKD").replace(/[\u0300-\u036f]/g, ""); } catch (e) {}
    }
    return out
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function tmdbLookup(tmdbId, isTv) {
    var path = isTv ? "/tv/" : "/movie/";
    return fetchTimeout("https://api.themoviedb.org/3" + path + tmdbId + "?api_key=" + TMDB_KEY + "&language=en-US", {
      headers: { "User-Agent": UA, Accept: "application/json" }
    }).then(function (r) { return r.ok ? r.json() : null; }, function () { return null; });
  }

  function grabList(q) {
    return fetchTimeout(SITE + "/search-result?keyword=" + q, {
      headers: { "User-Agent": UA, Accept: "text/html", Referer: SITE + "/" }
    }).then(function (r) { return r.ok ? r.text() : ""; }, function () { return ""; }).then(function (html) {
      var out = [], seen = {}, m = null;
      var re = /href="\/detail\/([^"?]+)\?id=(\d+)/g;
      while ((m = re.exec(html)) && out.length < 28) {
        if (seen[m[1]]) continue;
        seen[m[1]] = 1;
        out.push({ slug: m[1], id: m[2] });
      }
      return out;
    });
  }

  function findCandidates(title, year) {
    return grabList(encodeURIComponent(title)).then(function (list) {
      if (list.length || !year) return list;
      return grabList(encodeURIComponent(title + " " + year));
    }).then(function (list) {
      var want = slugify(title);
      var wantAlt = slugify(String(title || "").replace(/^the\s+/i, ""));
      if (!want) return [];
      list = list.filter(function (x) {
        return x.slug === want || x.slug.indexOf(want + "-") === 0 ||
          (wantAlt && (x.slug === wantAlt || x.slug.indexOf(wantAlt + "-") === 0));
      });
      if (!list.length) return [];
      list.sort(function (a, b) {
        var pa = a.slug.indexOf(want) === 0 ? 0 : 1;
        var pb = b.slug.indexOf(want) === 0 ? 0 : 1;
        if (pa !== pb) return pa - pb;
        var ya = a.slug.indexOf(String(year)) >= 0 ? 0 : 1;
        var yb = b.slug.indexOf(String(year)) >= 0 ? 0 : 1;
        if (ya !== yb) return ya - yb;
        return a.slug.length - b.slug.length;
      });
      return list.slice(0, MAX_CANDS);
    });
  }

  function play(slug, id, isTv, s, e) {
    var u = PLAY + "?subjectId=" + id + "&detailPath=" + slug + (isTv ? "&se=" + s + "&ep=" + e : "");
    return fetchH5("play", {
      subjectId: id,
      detailPath: slug,
      se: isTv ? s : "",
      ep: isTv ? e : ""
    }, u, slug).then(function (j) {
      return (j && j.data) ? j.data : null;
    });
  }

  function captionsFor(slug, subjectId, mediaId) {
    var u = CAPTION + "?format=MP4&id=" + mediaId + "&subjectId=" + subjectId + "&detailPath=" + slug;
    return fetchH5("caption", {
      format: "MP4",
      id: mediaId,
      subjectId: subjectId,
      detailPath: slug
    }, u, slug).then(function (j) {
      var out = [];
      var list = (j && j.data && j.data.captions) || [];
      list.forEach(function (c) {
        if (c && c.url && out.length < MAX_SUBS) {
          // Nuvio "language" (ve gorunen "name") bekler; eski istemciler icin "lang" da yazilir.
          var code = c.lan || c.lanName || "und";
          var label = c.lanName || c.lan || "und";
          out.push({ url: c.url, language: code, name: label, lang: label });
        }
      });
      return out;
    });
  }

  function qFromRes(r) {
    var m = String(r || "").match(/\d{3,4}/);
    if (m) return m[0] + "p";
    if (/4k|2160/i.test(String(r || ""))) return "2160p";
    return "Auto";
  }

  function getStreams(tmdbId, mediaType, season, episode) {
    var tag = "[aoneroom]";
    var isTv = mediaType === "tv";
    var s = season || 1;
    var e = episode || 1;
    var display = "";
    var title = "";
    var year = "";

    function tryNmFlow() {
      return resolveNmEmbed(tmdbId, isTv, s, e).then(function (res) {
        if (!res) return [];
        var entries = extractNmStreams(res.embed);
        if (!entries.length) return [];
        var subs = extractNmSubtitles(res.embed, res.base);
        return entries.slice(0, MAX_STREAMS).map(function (en) {
          var bits = [en.quality];
          if (en.size) bits.push(en.size);
          if (subs.length) bits.push(subs.length + " subs");
          var isHls = /\.m3u8/.test(en.url);
          return {
            name: "123Movies - " + en.quality,
            title: display + "\n" + bits.join(" - "),
            url: en.url,
            quality: en.quality,
            isM3u8: isHls,
            type: isHls ? "hls" : "mp4",
            headers: { Referer: SITE + "/", "User-Agent": UA },
            subtitles: subs,
            provider: "aoneroom"
          };
        });
      }).then(null, function () { return []; });
    }

    return tmdbLookup(tmdbId, isTv).then(function (info) {
      if (info) {
        title = info.title || info.name || "";
        year = String(info.release_date || info.first_air_date || "").slice(0, 4);
        display = title;
        if (display && year) display += " (" + year + ")";
      }
      if (!display) display = "TMDB " + tmdbId;
      if (isTv) display += " S" + pad(s) + "E" + pad(e);
      if (!title) return null;
      return tryNmFlow().then(function (nmStreams) {
        if (nmStreams && nmStreams.length) {
          console.log(tag + " Found " + nmStreams.length + " streams (NetMirror embed)");
          return { nmStreams: nmStreams };
        }
        return findCandidates(title, year).then(function (cands) { return { cands: cands }; });
      });
    }).then(function (result) {
      if (result && result.nmStreams) return result.nmStreams;
      var cands = result && result.cands;
      if (!cands || !cands.length) { console.log(tag + " No candidates"); return null; }
      var idx = 0;
      function tryNext() {
        if (idx >= cands.length) return Promise.resolve(null);
        var c = cands[idx++];
        return play(c.slug, c.id, isTv, s, e).then(function (data) {
          var usable = [];
          var seenU = {};
          if (data) {
            // Play kilitliyken sunucu filmin yerine 23 saniyelik fragmani doner;
            // resolutions bos + kisa sureli akislar fragmandir, film sayma.
            function isPreview(x) {
              var d = Number(x && x.duration);
              return isFinite(d) && d > 0 && d <= 30;
            }
            (data.streams || []).forEach(function (x) {
              // 720p ve ustu cozunurlukler (480p ve alti elenir).
              if (x && x.url && !isPreview(x) && !seenU[x.url] && qRank(qFromRes(x.resolutions)) >= 2) { seenU[x.url] = 1; usable.push(x); }
            });
            (data.hls || []).forEach(function (x) {
              if (x && x.url && !isPreview(x) && !seenU[x.url] && qRank(qFromRes(x.resolutions)) >= 2) { seenU[x.url] = 1; x._hls = 1; usable.push(x); }
            });
          }
          if (!usable.length) return tryNext();
          return { c: c, usable: usable };
        });
      }
      return tryNext();
    }).then(function (hit) {
      if (Array.isArray(hit)) return hit; // NetMirror embed akisindan hazir stream'ler
      if (!hit) { console.log(tag + " No streams"); return []; }
      var capP = (hit.usable[0] && hit.usable[0].id) ? captionsFor(hit.c.slug, hit.c.id, hit.usable[0].id) : Promise.resolve([]);
      return capP.then(function (subs) {
        var out = hit.usable.map(function (x) {
          var q = qFromRes(x.resolutions);
          var bits = [q];
          if (x.codecName) {
            var cn = String(x.codecName).toLowerCase();
            bits.push(cn === "h264" ? "H.264" : (cn === "hevc" || cn === "h265" ? "HEVC" : String(x.codecName).toUpperCase()));
          }
          if (x.size) bits.push((Number(x.size) / 1073741824).toFixed(1) + " GB");
          if (x.duration) bits.push(Math.round(Number(x.duration) / 60) + " min");
          if (subs.length) bits.push(subs.length + " subs");
          var isHls = !!x._hls || /\.m3u8/.test(String(x.url));
          return {
            name: "123Movies - " + q,
            title: display + "\n" + bits.join(" - "),
            url: x.url,
            quality: q,
            isM3u8: isHls,
            type: isHls ? "hls" : "mp4",
            headers: { Referer: SITE + "/", "User-Agent": UA },
            subtitles: subs,
            provider: "aoneroom"
          };
        });
        out.sort(function (a, b) { return qRank(b.quality) - qRank(a.quality); });
        out = out.slice(0, MAX_STREAMS);
        console.log(tag + " Found " + out.length + " streams");
        return out;
      });
    }).catch(function (err) {
      console.log(tag + " Error: " + (err && err.message));
      return [];
    });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { getStreams: getStreams };
  } else {
    this.getStreams = getStreams;
  }
})();
