/*
 * koddo - Koddo (koddo.to) saglayicisi - Nuvio plugini
 *
 * Akis:
 *   1) TMDB -> Turkce/Ingilizce basliklar -> koddo /v1/search/{q} -> baslik detayi
 *      -> embed_ref (XOR [17,43,91,7] + id) cozulur, TMDB id birebir dogrulanir.
 *   2) Koddo'nun kendi kaynaklari:
 *        - Glendale HLS: /api/player-gate/status?t=... -> grant (Cloudflare Turnstile
 *          dogrulamasi isteyen site tarafinda; grant donerse /c/v2/{grant}/master.m3u8
 *          dogrulanip eklenir, donmezse sessizce gecilir).
 *        - Indirme dosyalari: /api/title-downloads/... (R2 / workers.dev uzerinden
 *          Range istegiyle erisilebilen MKV/MP4 dosyalari; Cloudflare challenge
 *          arkasindaki 111477.xyz host'lari elenir).
 *   3) Yalnizca Koddo'nun (koddo.to) kendi kaynaklari doner; baska sitelerin
 *      cozuculeri (VidRock/VidCloud/VixSrc/123Movies/DiziBal) bu dosyada yoktur.
 *
 * Hermes/QuickJS uyumlu: ES5 + Promise, harici bagimlilik yok.
 */
(function () {
  "use strict";

  var SITE = "https://koddo.to";
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";
  var TAG = "[koddo]";
  var TMDB_KEYS = ["439c478a771f35c05022f9feabcca01c", "90b2cae8d7161e8ba0f3836240d7d352"];
  var REF_KEY = [17, 43, 91, 7];
  var PRIMARY_HOSTS = ["arachnidly.click","exogenous.click","openarachnid.click","theexogenous.click","tryarachnid.click","tryexogenous.click","usearachnid.click","useexogenous.click","galaxyapp.click","galaxyhq.click","galaxyly.click","getgalaxy.click","getnebula.click","nebulaapp.click","getstellar.click","meetgalaxy.click","meetstellar.click","nebulahq.click","opengalaxy.click","opennebula.click","openstellar.click","nebulaly.click","stellarlabs.click","stellarhub.click","stellarhq.click","stellarapp.click","stellarly.click","thegalaxy.click","thenebula.click","thestellar.click","trygalaxy.click","trystellar.click","usegalaxy.click","usenebula.click","usestellar.click","trynebula.click","amass.cyou","amassapp.cfd","amassapp.cyou","amasses.cfd","amasses.cyou","amssapp.cfd","amssapp.cyou","elongat.cfd","elongat.cyou","elongatapp.cfd","elongatapp.cyou","elongate.cfd","elongate.cyou","elongateapp.cfd","elongateapp.cyou","elongates.cfd","elongates.cyou","garmonbozi.cfd","garmonbozi.cyou","garmonbozia.cfd","garmonbozia.cyou","garmonboziaapp.cfd","garmonboziaapp.cyou","garmonboziapp.cfd","garmonboziapp.cyou","garmonbozias.cfd","garmonbozias.cyou","getamass.cfd","getamass.cyou","getelongate.cfd","getelongate.cyou","getgarmonbozia.cfd","getgarmonbozia.cyou","getgranular.cfd","getgranular.cyou","getschwifty.cfd","getschwifty.cyou","getshakespeare.cfd","getshakespeare.cyou","getshwifty.cyou","granular.cfd","granular.cyou","granularapp.cfd","granularapp.cyou","granulars.cfd","granulars.cyou","granulr.cfd","granulr.cyou","granulrapp.cfd","granulrapp.cyou","meetamass.cfd","meetamass.cyou","meetelongate.cfd","meetelongate.cyou","meetgarmonbozia.cfd","meetgarmonbozia.cyou","meetgranular.cfd","meetgranular.cyou","meetschwifty.cfd","meetschwifty.cyou","meetshakespeare.cfd","meetshakespeare.cyou","meetshwifty.cyou","openamass.cfd","openamass.cyou","openelongate.cfd","openelongate.cyou","opengarmonbozia.cfd","opengarmonbozia.cyou","opengranular.cfd","opengranular.cyou","openschwifty.cfd","openschwifty.cyou","openshakespeare.cfd","openshakespeare.cyou","openshwifty.cyou","schwfty.cfd","schwfty.cyou","schwftyapp.cfd","schwftyapp.cyou","schwifties.cfd","schwifties.cyou","schwifty.cfd","schwifty.cyou","schwiftyapp.cfd","schwiftyapp.cyou","shakespear.cfd","shakespear.cyou","shakespearapp.cfd","shakespearapp.cyou","shakespeareapp.cfd","shakespeareapp.cyou","shakespeares.cfd","shakespeares.cyou","shwfty.cyou","shwftyapp.cyou","shwifties.cyou","shwifty.cyou","shwiftyapp.cyou","theamass.cfd","theamass.cyou","theelongate.cfd","theelongate.cyou","thegarmonbozia.cfd","thegarmonbozia.cyou","thegranular.cfd","thegranular.cyou","theschwifty.cfd","theschwifty.cyou","theshakespeare.cfd","theshakespeare.cyou","theshwifty.cyou","useamass.cfd","useamass.cyou","useelongate.cfd","useelongate.cyou","usegarmonbozia.cfd","usegarmonbozia.cyou","usegranular.cfd","usegranular.cyou","useschwifty.cfd","useschwifty.cyou","useshakespeare.cfd","useshakespeare.cyou","useshwifty.cyou","getexogenous.click","meetnebula.click","quazar.click","arachnidapp.click","getarachnid.click","meetarachnid.click","thearachnid.click","arachnid.click","orbital-streaming.com","african-streaming.com","glendale-plumbing.com"];
  var SRC_RANK = { native: 0, download: 1 };

  function fetchTimeout(url, options, timeout) {
    timeout = timeout || 8000;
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

  function pAll(list) {
    return Promise.all(list.map(function (p) {
      return Promise.resolve(p).then(function (v) { return { ok: true, v: v }; }, function () { return { ok: false, v: null }; });
    }));
  }

  function pad2(n) { return (n < 10 ? "0" : "") + n; }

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

  function qualityFromHeight(h) {
    h = Number(h) || 0;
    if (h >= 2160) return "2160p";
    if (h >= 1440) return "1440p";
    if (h >= 1080) return "1080p";
    if (h >= 720) return "720p";
    if (h >= 480) return "480p";
    if (h > 0) return "360p";
    return "Auto";
  }

  function formatBytes(b) {
    b = Number(b) || 0;
    if (b >= 1073741824) return (b / 1073741824).toFixed(1) + " GB";
    if (b >= 1048576) return Math.round(b / 1048576) + " MB";
    return "";
  }

  /* ---- meta etiketleri: API tags + dosya adindan kodek/HDR/ses ---- */

  var META_RULES = [
    [/(?:^|[\s._\-\[\]()])(?:dv|dovi|dolby[ ._-]?vision)(?:$|[\s._\-\[\]()])/i, "DV"],
    [/hdr10\+/i, "HDR10+"],
    [/hdr10/i, "HDR10"],
    [/(?:^|[\s._\-\[\]()])hdr(?:$|[\s._\-\[\]()])/i, "HDR"],
    [/hevc|h[ ._]?265|x265/i, "HEVC"],
    [/avc|h[ ._]?264|x264/i, "H.264"],
    [/(?:^|[\s._\-\[\]()])av1(?:$|[\s._\-\[\]()])/i, "AV1"],
    [/atmos/i, "Atmos"],
    [/dts/i, "DTS"],
    [/10[ ._]?bit/i, "10bit"],
    [/(?:ddp|eac3|dd\+)[ ._]?([257])[ ._]?1/i, function (m) { return "DDP " + m[1] + ".1"; }],
    [/(?:^|[\s._\-\[\]()])(?:ac3|dd)[ ._]?([257])[ ._]?1/i, function (m) { return "AC3 " + m[1] + ".1"; }]
  ];

  // API'nin tags alanini dosya adindan cikarilan kodek/HDR/ses ipuclariyla birlestirir.
  function metaTokens(f) {
    var out = [], seen = {};
    function add(value) {
      var token = String(value == null ? "" : value).replace(/^\s+|\s+$/g, "");
      if (!token) return;
      var key = token.toLowerCase();
      if (seen[key]) return;
      seen[key] = 1;
      out.push(token);
    }
    var tags = (f && f.tags) || [];
    for (var i = 0; i < tags.length; i++) add(tags[i]);
    var url = String((f && f.url) || "").split("?")[0].split("#")[0];
    var name = url.substring(url.lastIndexOf("/") + 1);
    try { name = decodeURIComponent(name); } catch (err) {}
    for (var j = 0; j < META_RULES.length; j++) {
      var m = META_RULES[j][0].exec(name);
      if (!m) continue;
      add(typeof META_RULES[j][1] === "function" ? META_RULES[j][1](m) : META_RULES[j][1]);
    }
    return out;
  }

  function tmdbKey() {
    if (typeof TMDB_API_KEY !== "undefined" && TMDB_API_KEY) return String(TMDB_API_KEY);
    if (typeof globalThis !== "undefined" && globalThis && globalThis.TMDB_API_KEY) return String(globalThis.TMDB_API_KEY);
    return TMDB_KEYS[0];
  }

  function tmdbRequest(tmdbId, isTv, lang, settings) {
    var keys = [];
    function add(k) { k = String(k || ""); if (k && keys.indexOf(k) < 0) keys.push(k); }
    if (settings && settings.tmdbApiKey) add(settings.tmdbApiKey);
    if (typeof TMDB_API_KEY !== "undefined") add(TMDB_API_KEY);
    if (typeof globalThis !== "undefined" && globalThis && globalThis.TMDB_API_KEY) add(globalThis.TMDB_API_KEY);
    TMDB_KEYS.forEach(add);

    function attempt(i) {
      if (i >= keys.length) return Promise.resolve(null);
      var url = "https://api.themoviedb.org/3/" + (isTv ? "tv" : "movie") + "/" + encodeURIComponent(tmdbId) +
        "?api_key=" + keys[i] + "&language=" + lang + "&append_to_response=alternative_titles";
      return fetchTimeout(url, { headers: { "User-Agent": UA, Accept: "application/json" } }, 8000)
        .then(function (r) { return r.ok ? r.json() : null; }, function () { return null; })
        .then(function (d) {
          if (d && !d.status_code) return d;
          return attempt(i + 1);
        });
    }
    return attempt(0);
  }

  function tmdbInfo(tmdbId, isTv, settings) {
    return pAll([
      tmdbRequest(tmdbId, isTv, "tr-TR", settings),
      tmdbRequest(tmdbId, isTv, "en-US", settings)
    ]).then(function (res) {
      var tr = (res[0] && res[0].ok && res[0].v) || null;
      var en = (res[1] && res[1].ok && res[1].v) || null;
      var base = tr || en || {};
      var titles = [], seen = {};
      function add(t) {
        t = String(t || "").replace(/^\s+|\s+$/g, "");
        if (!t) return;
        var k = t.toLowerCase();
        if (seen[k]) return;
        seen[k] = 1;
        titles.push(t);
      }
      [tr, en].forEach(function (d) {
        if (!d) return;
        add(d.title); add(d.name); add(d.original_title); add(d.original_name);
      });
      [tr, en].forEach(function (d) {
        if (!d || !d.alternative_titles) return;
        var alts = (isTv ? d.alternative_titles.results : d.alternative_titles.titles) || [];
        alts.forEach(function (a) { if (a && a.title && a.iso_3166_1 === "TR") add(a.title); });
      });
      [tr, en].forEach(function (d) {
        if (!d || !d.alternative_titles) return;
        var alts = (isTv ? d.alternative_titles.results : d.alternative_titles.titles) || [];
        alts.forEach(function (a) { if (a && a.title) add(a.title); });
      });
      return {
        title: base.title || base.name || "",
        year: String(base.release_date || base.first_air_date || "").slice(0, 4),
        titles: titles.slice(0, 10)
      };
    });
  }

  function decodeEmbedRef(arr, id) {
    if (!arr || typeof arr.length !== "number" || !arr.length || typeof id !== "string") return "";
    var s = "", i, n;
    for (i = 0; i < arr.length; i++) {
      n = Number(arr[i]);
      if (!isFinite(n)) return "";
      s += String.fromCharCode(n ^ REF_KEY[i % 4] ^ id.charCodeAt(i % id.length));
    }
    var m = /^([1-9][0-9]*):([a-z0-9]{8})$/.exec(s);
    if (!m || m[2] !== id) return "";
    return m[1];
  }

  function normText(s) {
    s = String(s || "").toLowerCase();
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
    return out.replace(/[^a-z0-9]+/g, " ").replace(/^\s+|\s+$/g, "");
  }

  function scoreCandidate(c, q, info) {
    var nr = normText(c && c.name), nq = normText(q), sc = 0;
    if (nr && nq) {
      if (nr === nq) sc += 30;
      else if (nr.indexOf(nq) === 0) sc += 18;
      else if (nr.indexOf(nq) >= 0) sc += 8;
    }
    var cy = Number(c && c.year) || 0, iy = Number(info && info.year) || 0;
    if (cy && iy) {
      if (cy === iy) sc += 10;
      else if (Math.abs(cy - iy) <= 1) sc += 4;
      else sc -= 6;
    }
    return sc;
  }

  function koddoMatch(tmdbId, isTv, info, settings) {
    var kind = isTv ? "series" : "movie";
    var queries = ((info && info.titles) || []).slice(0, 6);
    if (!queries.length) return Promise.resolve(null);

    return pAll(queries.map(function (q) {
      var url = SITE + "/v1/search/" + encodeURIComponent(q) + "?lang=tr";
      return fetchTimeout(url, { headers: { "User-Agent": UA, Accept: "application/json", Referer: SITE + "/" } }, 7000)
        .then(function (r) { return r.ok ? r.json() : null; }, function () { return null; });
    })).then(function (res) {
      var cands = [], byId = {};
      res.forEach(function (r, idx) {
        var j = (r && r.ok && r.v) || null;
        var list = (j && j.results) || [];
        var q = queries[idx];
        list.forEach(function (c) {
          if (!c || typeof c.id !== "string" || c.kind !== kind) return;
          if (!/^[a-z0-9]{6,12}$/.test(c.id)) return;
          var sc = scoreCandidate(c, q, info);
          if (byId[c.id]) {
            if (sc > byId[c.id].score) byId[c.id].score = sc;
            return;
          }
          var item = { id: c.id, name: c.name || "", year: c.year, kind: kind, score: sc };
          byId[c.id] = item;
          cands.push(item);
        });
      });
      cands.sort(function (a, b) { return b.score - a.score; });
      cands = cands.slice(0, 8);
      if (!cands.length) return null;

      return pAll(cands.map(function (c) {
        var path = "/v1/" + (isTv ? "series/" : "movies/") + encodeURIComponent(c.id) + "?lang=tr";
        return fetchTimeout(SITE + path, { headers: { "User-Agent": UA, Accept: "application/json", Referer: SITE + "/" } }, 7000)
          .then(function (r) { return r.ok ? r.json() : null; }, function () { return null; })
          .then(function (d) {
            if (!d || !d.embed_ref) return null;
            var dec = decodeEmbedRef(d.embed_ref, c.id);
            if (dec && dec === String(tmdbId)) {
              return { id: c.id, kind: kind, name: d.name || c.name, year: d.year || c.year, score: c.score };
            }
            return null;
          });
      })).then(function (hits) {
        var found = [];
        hits.forEach(function (h) {
          if (h && h.ok && h.v) found.push(h.v);
        });
        if (!found.length) return null;
        found.sort(function (a, b) { return b.score - a.score; });
        return found[0];
      });
    });
  }

  function buildDisplay(match, info, isTv, s, e, tmdbId) {
    var name = (match && match.name) || (info && info.title) || ("TMDB " + tmdbId);
    var year = (match && match.year) || (info && info.year) || "";
    var d = name + (year ? " (" + year + ")" : "");
    if (isTv) d += " S" + pad2(s) + "E" + pad2(e);
    return d;
  }

  function pickHost(token) {
    var h = 5381, i;
    for (i = 0; i < token.length; i++) h = ((h * 33) ^ token.charCodeAt(i)) >>> 0;
    return PRIMARY_HOSTS[h % PRIMARY_HOSTS.length];
  }

  /* ---- yardimci: URL / playlist dogrulama ---- */

  function resolveUrl(base, rel) {
    rel = String(rel || "").replace(/^\s+|\s+$/g, "");
    if (/^https?:\/\//i.test(rel)) return rel;
    var m = /^(https?:\/\/[^\/]+)/i.exec(String(base || ""));
    var origin = m ? m[1] : "";
    if (rel.charAt(0) === "/") return origin + rel;
    var clean = String(base || "").split("#")[0].split("?")[0];
    return clean.slice(0, clean.lastIndexOf("/") + 1) + rel;
  }

  function firstVariant(txt) {
    var lines = String(txt || "").split(/\r?\n/), armed = false, i, l;
    for (i = 0; i < lines.length; i++) {
      l = lines[i].replace(/^\s+|\s+$/g, "");
      if (!l) continue;
      if (l.indexOf("#EXT-X-STREAM-INF") === 0) { armed = true; continue; }
      if (armed && l.charAt(0) !== "#") return l;
    }
    return "";
  }

  function hasSegment(txt) {
    var lines = String(txt || "").split(/\r?\n/), i, l;
    for (i = 0; i < lines.length; i++) {
      l = lines[i].replace(/^\s+|\s+$/g, "");
      if (l && l.charAt(0) !== "#") return true;
    }
    return false;
  }

  function firstSegment(txt) {
    var lines = String(txt || "").split(/\r?\n/), i, l;
    for (i = 0; i < lines.length; i++) {
      l = lines[i].replace(/^\s+|\s+$/g, "");
      if (l && l.charAt(0) !== "#") return l;
    }
    return "";
  }

  function checkFirstSegment(txt, playlistUrl, headers) {
    var seg = firstSegment(txt);
    if (!seg) return Promise.resolve(false);
    var segUrl = resolveUrl(playlistUrl, seg);
    return fetchTimeout(segUrl, { headers: headers, redirect: "follow" }, 6000).then(function (r) {
      if (!r.ok) return false;
      var ct = String(r.headers.get("content-type") || "").toLowerCase();
      if (ct.indexOf("text/html") >= 0 || ct.indexOf("application/json") >= 0) return false;
      var cl = parseInt(r.headers.get("content-length") || "0", 10);
      if (cl > 0 && cl < 400) return false;
      return true;
    }, function () { return false; });
  }

  function validateHls(url, headers, depth, strict) {
    depth = depth || 0;
    var hdr = headers || { "User-Agent": UA };
    return fetchTimeout(url, { headers: hdr, redirect: "follow" }, 7000).then(function (r) {
      if (!r.ok) return false;
      return r.text().then(function (txt) {
        txt = String(txt || "");
        if (txt.indexOf("#EXTM3U") !== 0) return false;
        if (txt.indexOf("#EXT-X-STREAM-INF") >= 0) {
          if (depth > 0) return true;
          var child = firstVariant(txt);
          if (!child) return false;
          return validateHls(resolveUrl(r.url || url, child), hdr, 1, strict);
        }
        if (!firstSegment(txt)) return false;
        if (strict) return checkFirstSegment(txt, r.url || url, hdr);
        return true;
      }, function () { return false; });
    }, function () { return false; });
  }

  function probeDirect(url) {
    return fetchTimeout(url, { headers: { "User-Agent": UA, "Range": "bytes=0-11" }, redirect: "follow" }, 6000)
      .then(function (r) {
        if (r.status !== 206) return false;
        var ct = String(r.headers.get("content-type") || "").toLowerCase();
        if (ct.indexOf("text/html") >= 0 || ct.indexOf("application/json") >= 0) return false;
        var cr = String(r.headers.get("content-range") || "");
        return cr.indexOf("bytes 0-") === 0;
      }, function () { return false; });
  }

  /* ---- Koddo Glendale HLS (Turnstile grant'i donerse) ---- */

  function gateAttempt(token, display) {
    var headers = { "User-Agent": UA, Accept: "application/json", Referer: SITE + "/", Origin: SITE };
    var url = SITE + "/api/player-gate/status?t=" + encodeURIComponent(token);
    return fetchTimeout(url, { headers: headers }, 5000).then(function (r) {
      if (!r.ok) return null;
      return r.json();
    }, function () { return null; }).then(function (j) {
      if (!j || j.ok !== true || !j.grant) return [];
      var grant = String(j.grant);
      var host = String(j.host || "").replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
      if (!host) host = pickHost(token);
      var master;
      if (/^https?:\/\//i.test(grant)) master = grant;
      else if (grant.charAt(0) === "/") master = "https://" + host + grant;
      else master = "https://" + host + "/c/v2/" + encodeURIComponent(grant) + "/master.m3u8";
      var mh = { "User-Agent": UA, Referer: SITE + "/", Origin: SITE };
      return validateHls(master, mh).then(function (ok) {
        if (!ok) return [];
        return [{
          name: "Koddo - Glendale HLS",
          title: display + "\nKoddo Glendale HLS",
          url: master,
          quality: "Auto",
          isM3u8: true,
          type: "hls",
          language: "tr",
          provider: "koddo",
          headers: mh,
          subtitles: [],
          _src: "native"
        }];
      });
    }).catch(function () { return []; });
  }

  /* ---- Koddo indirme dosyalari (R2 / workers.dev) ---- */

  function koddoDownloads(match, isTv, s, e, display) {
    var path = "/api/title-downloads/" + (isTv
      ? "series/" + encodeURIComponent(match.id) + "?s=" + s + "&e=" + e
      : "movie/" + encodeURIComponent(match.id));
    return fetchTimeout(SITE + path, { headers: { "User-Agent": UA, Accept: "application/json", Referer: SITE + "/" } }, 7000)
      .then(function (r) { return r.ok ? r.json() : null; }, function () { return null; })
      .then(function (j) {
        var files = (j && j.files) || [];
        var seen = {}, list = [];
        files.forEach(function (f) {
          if (!f || typeof f.url !== "string") return;
          var m = /^https?:\/\/([^\/]+)/i.exec(f.url);
          if (!m) return;
          var host = m[1].toLowerCase();
          if (host.indexOf("111477.") >= 0) return;
          var key = String(f.height || 0) + "|" + String(f.bytes || 0) + "|" + (f.tags || []).join(",");
          if (seen[key]) return;
          seen[key] = 1;
          list.push(f);
        });
        list = list.slice(0, 10);
        if (!list.length) return [];
        return pAll(list.map(function (f) {
          return probeDirect(f.url).then(function (ok) { return ok ? f : null; });
        })).then(function (res) {
          var valid = [];
          res.forEach(function (r) { if (r && r.ok && r.v) valid.push(r.v); });
          // Hepsi elendiyse (or. Range desteklemeyen sunucu) dogrulanmamis liste doner.
          if (!valid.length) valid = list.slice();
          valid.sort(function (a, b) {
            var d = qRank(qualityFromHeight(Number(b.height) || 0)) - qRank(qualityFromHeight(Number(a.height) || 0));
            if (d) return d;
            return Number(b.bytes || 0) - Number(a.bytes || 0);
          });
          valid = valid.slice(0, 8);
          return valid.map(function (f, idx) {
            var q = qualityFromHeight(Number(f.height) || 0);
            var tags = metaTokens(f);
            var size = formatBytes(Number(f.bytes) || 0);
            var ext = "MKV";
            var em = /\.([a-z0-9]{2,4})(?:$|[?#])/i.exec(String(f.url));
            if (em) ext = em[1].toUpperCase();
            var bits = [tags.join(" "), size, ext + " (Koddo indirme)"].filter(function (x) { return !!x; });
            return {
              name: "Koddo - " + q + (tags.length ? " " + tags.join(" ") : ""),
              title: display + "\n" + bits.join(" | "),
              url: f.url,
              quality: q,
              size: size,
              isM3u8: false,
              type: "direct",
              provider: "koddo",
              headers: { "User-Agent": UA },
              subtitles: [],
              _src: "download",
              _order: idx
            };
          });
        });
      }).catch(function () { return []; });
  }

  /* ---- orkestrasyon ---- */

  function srcRank(x) {
    var r = SRC_RANK[x && x._src];
    return typeof r === "number" ? r : 90;
  }

  function getStreams(tmdbId, mediaType, season, episode, settings) {
    var isTv = String(mediaType || "").toLowerCase() === "tv" || String(mediaType || "").toLowerCase() === "series";
    var s = Math.max(1, parseInt(season, 10) || 1);
    var e = Math.max(1, parseInt(episode, 10) || 1);
    var idStr = String(tmdbId == null ? "" : tmdbId).replace(/^\s+|\s+$/g, "");
    if (!idStr) return Promise.resolve([]);

    var internalP = tmdbInfo(idStr, isTv, settings).then(function (info) {
      return koddoMatch(idStr, isTv, info, settings).then(function (match) {
        if (!match) return [];
        var display = buildDisplay(match, info, isTv, s, e, idStr);
        var token = isTv ? match.id + "." + s + "." + e : match.id;
        return pAll([
          gateAttempt(token, display),
          koddoDownloads(match, isTv, s, e, display)
        ]).then(function (res) {
          var out = [];
          res.forEach(function (r) {
            var arr = (r && r.ok && r.v) || [];
            arr.forEach(function (x) { out.push(x); });
          });
          return out;
        });
      });
    }, function () { return []; });

    return internalP.then(function (internal) {
      var all = [];
      internal.forEach(function (x) { all.push(x); });

      var seenUrl = {}, uniq = [];
      all.forEach(function (x) {
        if (!x || !x.url) return;
        var u = String(x.url);
        if (seenUrl[u]) return;
        seenUrl[u] = 1;
        uniq.push(x);
      });

      return pAll(uniq.map(function (x) {
        var isHls = x.isM3u8 === true || x.type === "hls" || /\.m3u8(\?|$)/i.test(String(x.url));
        if (isHls) {
          return validateHls(x.url, x.headers, 0, x._mustValidate === true).then(function (ok) { return ok ? x : null; });
        }
        if (x._mustValidate) {
          return probeDirect(x.url).then(function (ok) { return ok ? x : null; });
        }
        return Promise.resolve(x);
      })).then(function (checked) {
        var out = [];
        checked.forEach(function (c) { if (c && c.ok && c.v) out.push(c.v); });
        // Dogrulama hepsini elediyse (or. Range desteklemeyen sunucu) dogrulanmamis liste doner.
        if (!out.length) out = uniq.slice();
        out.sort(function (a, b) {
          var qa = qRank(a.quality), qb = qRank(b.quality);
          if (qa !== qb) return qb - qa;
          var sa = srcRank(a), sb = srcRank(b);
          if (sa !== sb) return sa - sb;
          return (a._order || 0) - (b._order || 0);
        });
        out = out.slice(0, 20);
        out.forEach(function (x) {
          try { delete x._src; } catch (er) { x._src = undefined; }
          try { delete x._order; } catch (er) { x._order = undefined; }
          try { delete x._mustValidate; } catch (er) { x._mustValidate = undefined; }
          if (!x.provider) x.provider = "koddo";
        });
        return out;
      });
    }).catch(function (err) {
      console.log(TAG + " Hata: " + (err && err.message));
      return [];
    });
  }

  function onSettings() {
    return [];
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { getStreams: getStreams, onSettings: onSettings };
  } else {
    this.getStreams = getStreams;
    this.onSettings = onSettings;
  }
})();
