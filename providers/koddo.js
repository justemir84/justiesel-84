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
 *   3) Koddo'nun listeledigi alternatif sunucular icin TMDB tabanli calisan
 *      cozuculer paralel calisir: VidRock, VidCloud (vidy), VixSrc, 123Movies.
 *      Butun HLS adresleri oynatilabilirlik icin dogrulanir; baslik eslesmesi
 *      aoneroom'da slug ile siki kontrol edilir (yanlis film/dizi donmez).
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
  var SRC_RANK = { native: 0, download: 1, vidrock: 10, vidcloud: 20, vixsrc: 30, dizibal: 40, aoneroom: 50 };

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
          valid.sort(function (a, b) {
            var d = qRank(qualityFromHeight(Number(b.height) || 0)) - qRank(qualityFromHeight(Number(a.height) || 0));
            if (d) return d;
            return Number(b.bytes || 0) - Number(a.bytes || 0);
          });
          valid = valid.slice(0, 8);
          return valid.map(function (f, idx) {
            var q = qualityFromHeight(Number(f.height) || 0);
            var tags = (f.tags || []).filter(function (x) { return !!x; });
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

  /* ---- Harici TMDB tabanli cozuculer (asagida tanimli) ---- */

  /* ================= 123Movies (aoneroom) ================= */
var aoneroomResolver = (function () {
  "use strict";

  var SITE = "https://123moviesfree.club";
  var PLAY = SITE + "/wefeed-h5api-bff/subject/play";
  var CAPTION = "https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/caption";
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";
  var TMDB_KEY = tmdbKey();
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
      if (!want) return [];
      list = list.filter(function (x) {
        return x.slug === want || x.slug.indexOf(want + "-") === 0;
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
    return fetchTimeout(u, {
      headers: { "User-Agent": UA, Accept: "application/json", Referer: SITE + "/movies/" + slug }
    }).then(function (r) { return r.ok ? r.json() : null; }, function () { return null; }).then(function (j) {
      return (j && j.data) ? j.data : null;
    });
  }

  function captionsFor(slug, subjectId, mediaId) {
    var u = CAPTION + "?format=MP4&id=" + mediaId + "&subjectId=" + subjectId + "&detailPath=" + slug;
    return fetchTimeout(u, {
      headers: { "User-Agent": UA, Accept: "application/json", Referer: SITE + "/movies/" + slug }
    }).then(function (r) { return r.ok ? r.json() : null; }, function () { return null; }).then(function (j) {
      var out = [];
      var list = (j && j.data && j.data.captions) || [];
      list.forEach(function (c) {
        if (c && c.url && out.length < MAX_SUBS) {
          out.push({ url: c.url, lang: c.lanName || c.lan || "und" });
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
      return findCandidates(title, year);
    }).then(function (cands) {
      if (!cands || !cands.length) { console.log(tag + " No candidates"); return null; }
      var idx = 0;
      function tryNext() {
        if (idx >= cands.length) return Promise.resolve(null);
        var c = cands[idx++];
        return play(c.slug, c.id, isTv, s, e).then(function (data) {
          var usable = [];
          var seenU = {};
          if (data) {
            (data.streams || []).forEach(function (x) {
              // Sadece 1080p ve ustu cozunurlukler (720p ve alti elenir).
              if (x && x.url && !seenU[x.url] && qRank(qFromRes(x.resolutions)) >= 2) { seenU[x.url] = 1; usable.push(x); }
            });
            (data.hls || []).forEach(function (x) {
              if (x && x.url && !seenU[x.url] && qRank(qFromRes(x.resolutions)) >= 2) { seenU[x.url] = 1; x._hls = 1; usable.push(x); }
            });
          }
          if (!usable.length) return tryNext();
          return { c: c, usable: usable };
        });
      }
      return tryNext();
    }).then(function (hit) {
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

  return { getStreams: getStreams };
})();


  /* ================= VidRock ================= */
var vidrockResolver = (function () {
  "use strict";

  var SITE = "https://vidrock.net";
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";
  var TMDB_KEY = tmdbKey();
  var TIMEOUT = 15000;
  var MAX_STREAMS = 10;
  var AES_KEY_HEX = "7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f";
  var MEDIA_HEADERS = { "Referer": SITE + "/", "Origin": SITE, "User-Agent": UA, "Accept": "*/*" };

  /* ---- saf JS AES-256 (GCM/CTR cozum icin yalniz sifreleme yonu) ---- */
  var SBOX = [
    0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
    0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
    0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
    0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
    0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
    0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
    0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
    0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
    0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
    0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
    0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
    0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
    0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
    0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
    0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
    0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16
  ];
  var RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40];

  function mul(a, b) {
    var p = 0;
    for (var i = 0; i < 8; i++) {
      if (b & 1) p ^= a;
      var hi = a & 0x80;
      a = (a << 1) & 0xff;
      if (hi) a ^= 0x1b;
      b >>= 1;
    }
    return p;
  }

  function expandKey(key) {
    var w = new Array(60);
    var i;
    for (i = 0; i < 8; i++) {
      w[i] = ((key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3]) >>> 0;
    }
    for (i = 8; i < 60; i++) {
      var t = w[i - 1];
      if (i % 8 === 0) {
        t = (((SBOX[(t >>> 16) & 255] << 24) | (SBOX[(t >>> 8) & 255] << 16) | (SBOX[t & 255] << 8) | SBOX[(t >>> 24) & 255]) ^ (RCON[(i / 8) - 1] << 24)) >>> 0;
      } else if (i % 8 === 4) {
        t = ((SBOX[(t >>> 24) & 255] << 24) | (SBOX[(t >>> 16) & 255] << 16) | (SBOX[(t >>> 8) & 255] << 8) | SBOX[t & 255]) >>> 0;
      }
      w[i] = (w[i - 8] ^ t) >>> 0;
    }
    return w;
  }

  function addRoundKey(s, rk, round) {
    for (var c = 0; c < 4; c++) {
      var w = rk[round * 4 + c];
      s[c * 4] ^= (w >>> 24) & 255;
      s[c * 4 + 1] ^= (w >>> 16) & 255;
      s[c * 4 + 2] ^= (w >>> 8) & 255;
      s[c * 4 + 3] ^= w & 255;
    }
  }

  function subBytes(s) {
    for (var i = 0; i < 16; i++) s[i] = SBOX[s[i]];
  }

  function shiftRows(s) {
    for (var r = 1; r <= 3; r++) {
      var row = [s[r], s[4 + r], s[8 + r], s[12 + r]];
      for (var c = 0; c < 4; c++) s[c * 4 + r] = row[(c + r) % 4];
    }
  }

  function mixColumns(s) {
    for (var c = 0; c < 4; c++) {
      var a0 = s[c * 4], a1 = s[c * 4 + 1], a2 = s[c * 4 + 2], a3 = s[c * 4 + 3];
      s[c * 4] = mul(a0, 2) ^ mul(a1, 3) ^ a2 ^ a3;
      s[c * 4 + 1] = a0 ^ mul(a1, 2) ^ mul(a2, 3) ^ a3;
      s[c * 4 + 2] = a0 ^ a1 ^ mul(a2, 2) ^ mul(a3, 3);
      s[c * 4 + 3] = mul(a0, 3) ^ a1 ^ a2 ^ mul(a3, 2);
    }
  }

  function encryptBlock(rk, input) {
    var s = new Array(16);
    for (var i = 0; i < 16; i++) s[i] = input[i];
    addRoundKey(s, rk, 0);
    for (var round = 1; round <= 13; round++) {
      subBytes(s);
      shiftRows(s);
      mixColumns(s);
      addRoundKey(s, rk, round);
    }
    subBytes(s);
    shiftRows(s);
    addRoundKey(s, rk, 14);
    return s;
  }

  var B64C = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

  function b64ToBytes(str) {
    var s = String(str || "").replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/=]/g, "");
    while (s.length % 4) s += "=";
    var out = [], buf = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (ch === "=") break;
      var v = B64C.indexOf(ch);
      if (v < 0) continue;
      buf = (buf << 6) | v;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out.push((buf >>> bits) & 255);
      }
    }
    return new Uint8Array(out);
  }

  function hexToBytes(h) {
    var out = new Uint8Array(h.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
    return out;
  }

  function utf8Decode(b) {
    var s = "", i = 0;
    while (i < b.length) {
      var c = b[i++];
      if (c < 128) s += String.fromCharCode(c);
      else if (c > 191 && c < 224) s += String.fromCharCode(((c & 31) << 6) | (b[i++] & 63));
      else if (c > 223 && c < 240) s += String.fromCharCode(((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63));
      else {
        var cp = ((c & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
        cp -= 0x10000;
        s += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
      }
    }
    return s;
  }

  function aesGcmDecrypt(b64urlStr) {
    var key = hexToBytes(AES_KEY_HEX);
    var raw = b64ToBytes(b64urlStr);
    if (raw.length < 28) throw new Error("ciphertext too short");
    var ctLen = raw.length - 28;
    var rk = expandKey(key);
    var out = new Uint8Array(ctLen);
    var ctrBlock = new Uint8Array(16);
    for (var i = 0; i < 12; i++) ctrBlock[i] = raw[i];
    var ctr = 2;
    for (var off = 0; off < ctLen; off += 16) {
      ctrBlock[12] = (ctr >>> 24) & 255;
      ctrBlock[13] = (ctr >>> 16) & 255;
      ctrBlock[14] = (ctr >>> 8) & 255;
      ctrBlock[15] = ctr & 255;
      var ks = encryptBlock(rk, ctrBlock);
      var n = Math.min(16, ctLen - off);
      for (var j = 0; j < n; j++) out[off + j] = raw[12 + off + j] ^ ks[j];
      ctr = (ctr + 1) >>> 0;
    }
    return utf8Decode(out);
  }
  /* ---- AES sonu ---- */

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

  function pAll(list) {
    return Promise.all(list.map(function (p) {
      return p.then(function (v) { return { ok: true, v: v }; }, function () { return { ok: false, v: null }; });
    }));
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

  function qualityFromHeight(h) {
    if (h >= 2160) return "4K";
    if (h >= 1440) return "1440p";
    if (h >= 1080) return "1080p";
    if (h >= 720) return "720p";
    if (h >= 480) return "480p";
    if (h > 0) return "360p";
    return "Auto";
  }

  function normQuality(v) {
    var s = String(v || "").toLowerCase();
    if (!s) return "Auto";
    if (/2160|4k|uhd/.test(s)) return "4K";
    if (/1440/.test(s)) return "1440p";
    if (/1080/.test(s)) return "1080p";
    if (/720/.test(s)) return "720p";
    if (/480/.test(s)) return "480p";
    if (/360/.test(s)) return "360p";
    var n = parseInt(s, 10);
    if (n > 0) return qualityFromHeight(n);
    return "Auto";
  }

  function tmdbLookup(tmdbId, isTv) {
    var path = isTv ? "/tv/" : "/movie/";
    return fetchTimeout("https://api.themoviedb.org/3" + path + tmdbId + "?api_key=" + TMDB_KEY + "&language=en-US", {
      headers: { "User-Agent": UA, Accept: "application/json" }
    }).then(function (r) { return r.ok ? r.json() : null; }, function () { return null; });
  }

  function codecTag(cds, rng) {
    cds = String(cds || "").toLowerCase();
    var dv = /dvh[1e]|dvhe|dav1/.test(cds) ? "DV" : "";
    var v = dv ? "HEVC" : (/hvc1|hev1|hevc/.test(cds) ? "HEVC" : (/avc1|avc3|avc/.test(cds) ? "H.264" : (/av01/.test(cds) ? "AV1" : "")));
    var hdr = !dv && /^(PQ|HLG)$/i.test(String(rng || "")) ? "HDR" : "";
    var a = /ec-3|eac3|ddp/.test(cds) ? "DDP" : (/ac-3/.test(cds) ? "DD" : (/mp4a|aac/.test(cds) ? "AAC" : ""));
    return { v: v, tag: [v, dv || hdr, a].filter(function (x) { return !!x; }).join(" ") };
  }

  function probeInfo(url) {
    return fetchTimeout(url, { headers: MEDIA_HEADERS }).then(function (r) {
      return r.ok ? r.text() : "";
    }, function () { return ""; }).then(function (txt) {
      if (!txt || txt.indexOf("#EXTM3U") !== 0) return { q: "Auto", v: "", tag: "" };
      var maxH = 0;
      (txt.match(/RESOLUTION=\d+x(\d+)/g) || []).forEach(function (rs) {
        var h = Number((rs.match(/(\d+)$/) || [])[1]) || 0;
        if (h > maxH) maxH = h;
      });
      var bestLine = "";
      if (txt.indexOf("#EXT-X-STREAM-INF") !== -1) {
        var lines = txt.split(/\r?\n/), curLine = "", curH = -1, i;
        for (i = 0; i < lines.length; i++) {
          var line = lines[i].trim();
          if (line.indexOf("#EXT-X-STREAM-INF") === 0) {
            curLine = line;
          } else if (line && line.charAt(0) !== "#" && curLine) {
            var m = curLine.match(/RESOLUTION=\d+x(\d+)/);
            var hh = m ? parseInt(m[1], 10) : 0;
            if (hh >= curH) { curH = hh; bestLine = curLine; }
            curLine = "";
          }
        }
      }
      var cds = (bestLine.match(/CODECS="([^"]+)"/i) || [])[1] || "";
      var rng = (bestLine.match(/VIDEO-RANGE=([A-Z0-9]+)/i) || [])[1] || "";
      var ct = codecTag(cds, rng);
      return { q: maxH ? qualityFromHeight(maxH) : "Auto", v: ct.v, tag: ct.tag };
    });
  }

  function getStreams(tmdbId, mediaType, season, episode) {
    var tag = "[vidrock]";
    var isTv = mediaType === "tv";
    var s = season || 1;
    var e = episode || 1;
    var apiUrl = SITE + "/api/" + (isTv ? "tv/" + tmdbId + "/" + s + "/" + e : "movie/" + tmdbId);
    var display = "";

    return pAll([
      fetchTimeout(apiUrl, { headers: { "User-Agent": UA, Accept: "application/json", Referer: SITE + "/", "Origin": SITE } })
        .then(function (r) { return r.ok ? r.json() : null; }, function () { return null; }),
      tmdbLookup(tmdbId, isTv)
    ]).then(function (res) {
      var j = (res[0] && res[0].ok) ? res[0].v : null;
      var info = (res[1] && res[1].ok) ? res[1].v : null;
      if (info) {
        display = info.title || info.name || "";
        var y = String(info.release_date || info.first_air_date || "").slice(0, 4);
        if (display && y) display += " (" + y + ")";
      }
      if (!display) display = "TMDB " + tmdbId;
      if (isTv) display += " S" + (s < 10 ? "0" + s : s) + "E" + (e < 10 ? "0" + e : e);
      if (!j) return [];
      var cands = [];
      Object.keys(j).forEach(function (name) {
        var it = j[name] || {};
        if (!it.url) return;
        var dec = "";
        try { dec = aesGcmDecrypt(it.url); } catch (err) { dec = ""; }
        if (!dec) return;
        var t = dec.trim();
        if (t.charAt(0) === "[") {
          var arr = null;
          try { arr = JSON.parse(t); } catch (err) { arr = null; }
          if (arr && arr.length) {
            arr.forEach(function (it2) {
              if (!it2 || !it2.url) return;
              cands.push({ server: name, lang: it.language || "", url: it2.url, q: normQuality(it2.resolution), type: String(it.type || "").toLowerCase() });
            });
            return;
          }
        }
        if (t.indexOf("http") !== 0) return;
        cands.push({ server: name, lang: it.language || "", url: t, q: "", type: String(it.type || "").toLowerCase() });
      });
      var probes = cands.map(function (c) {
        if (c.q) return null;
        var isHls = c.type === "hls" || /\.m3u8(\?|$)/.test(c.url) || c.type === "";
        if (!isHls) { c.q = "Auto"; return null; }
        return probeInfo(c.url).then(function (info) {
          c.q = (info && info.q) || "Auto";
          if (info) { c.v = info.v; c.tag = info.tag; }
        }, function () { c.q = "Auto"; });
      }).filter(function (x) { return x; });
      return pAll(probes).then(function () { return cands; });
    }).then(function (cands) {
      var out = (cands || []).map(function (c) {
        var q = c.q || "Auto";
        var isHls = c.type === "hls" || /\.m3u8(\?|$)/.test(c.url);
        var lang = c.lang && c.lang !== "English" ? " (" + c.lang + ")" : "";
        var vtag = c.v ? " " + c.v : "";
        var ttag = c.tag ? " " + c.tag : "";
        return {
          name: "VidRock - " + c.server + lang + " " + q + vtag,
          title: display + "\n" + c.server + lang + " " + q + ttag,
          url: c.url,
          quality: q,
          isM3u8: isHls,
          type: isHls ? "hls" : "mp4",
          headers: MEDIA_HEADERS,
          subtitles: [],
          provider: "vidrock"
        };
      });
      out.sort(function (a, b) { return qRank(b.quality) - qRank(a.quality); });
      out = out.slice(0, MAX_STREAMS);
      console.log(tag + " Found " + out.length + " streams");
      return out;
    }).catch(function (err) {
      console.log(tag + " Error: " + (err && err.message));
      return [];
    });
  }

  return { getStreams: getStreams };
})();


  /* ================= VidCloud (vidy) ================= */
var vidcloudResolver = (function () {
  "use strict";

  var API = "https://api.wecollege.net";
  var REGIONS = ["miami", "boise", "seattle", "atlanta", "phoenix", "portland"];
  var REF = "https://www.vidy.st/";
  var UA = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36";
  var TMDB_KEY = tmdbKey();
  var TIMEOUT = 12000;

  var L = [1116352408, 1899447441, 3049323471, 3921009573, 961987163, 1508970993, 2453635748, 2870763221, 3624381080, 310598401, 607225278, 1426881987, 1925078388, 2162078206, 2614888103, 3248222580];
  var MAGIC = [109, 118, 109, 49];
  var seedCache = {};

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

  function rot(x, n) { x >>>= 0; n &= 31; if (n === 0) return x >>> 0; return (((x << n) | (x >>> (32 - n))) >>> 0); }
  function mmx(e) {
    e >>>= 0; e ^= e >>> 16; e = Math.imul(e, 2246822507) >>> 0; e ^= e >>> 13;
    e = Math.imul(e, 3266489909) >>> 0; e ^= e >>> 16; return e >>> 0;
  }
  function fnv(e) {
    var t = 2166136261, a;
    for (a = 0; a < e.length; a++) t = Math.imul(t ^ e.charCodeAt(a), 16777619) >>> 0;
    return mmx(t);
  }
  function kdf61(S1, N1) {
    var s = mmx((fnv(S1) ^ mmx((N1 >>> 0) ^ 2654435769)) >>> 0) >>> 0;
    var a = new Array(61), e2, t2;
    for (e2 = 0; e2 < 8; e2++) {
      t2 = s % 61;
      s = rot((s + 2654435769) >>> 0, 7 + (7 & e2));
      a[t2] = (s ^ mmx(s)) >>> 0;
      s = mmx((s + t2) >>> 0);
    }
    return { S: a, acc: mmx(2779096485 ^ s) >>> 0 };
  }
  function step(st, n) {
    var o = st.S, acc = st.acc, d = acc % 61, r = 0 - Number(d in o), i = o[d] >>> 0;
    var s = ((i ^ Math.imul(2654435769, n + 1) >>> 0) >>> 0);
    var l2 = ((((acc ^ s) >>> 0) | ((acc & s & r) >>> 0)) >>> 0);
    var l3 = (rot(((l2 + acc) >>> 0), 31 & d) ^ rot(acc, 31 & Math.imul(d, 7))) >>> 0;
    var nn = mmx((l3 + 2654435769) >>> 0);
    o[d] = nn >>> 0; st.acc = nn; return nn >>> 0;
  }
  function keystream(st, len) {
    var o = new Array(len), n = 0, e = 0, t;
    while (e < len) {
      t = step(st, n++);
      o[e++] = 255 & t;
      if (e < len) o[e++] = (t >>> 8) & 255;
      if (e < len) o[e++] = (t >>> 16) & 255;
      if (e < len) o[e++] = (t >>> 24) & 255;
    }
    return o;
  }

  var B64C = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

  function b64decode(str) {
    str = String(str).replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/=]/g, "");
    while (str.length % 4) str += "=";
    var out = [], i, e0, e1, e2, e3;
    for (i = 0; i < str.length; i += 4) {
      e0 = B64C.indexOf(str.charAt(i)); e1 = B64C.indexOf(str.charAt(i + 1));
      e2 = str.charAt(i + 2) === "=" ? 0 : B64C.indexOf(str.charAt(i + 2));
      e3 = str.charAt(i + 3) === "=" ? 0 : B64C.indexOf(str.charAt(i + 3));
      if (e0 < 0 || e1 < 0) throw new Error("b64");
      out.push((e0 << 2) | (e1 >> 4));
      if (str.charAt(i + 2) !== "=") out.push(((e1 & 15) << 4) | (e2 >> 2));
      if (str.charAt(i + 3) !== "=") out.push(((e2 & 3) << 6) | e3);
    }
    return out;
  }

  function utf8Str(bytes) {
    var s = "", i = 0, c;
    while (i < bytes.length) {
      c = bytes[i];
      if (c < 128) { s += String.fromCharCode(c); i++; }
      else if ((c & 224) === 192) { s += String.fromCharCode(((c & 31) << 6) | (bytes[i + 1] & 63)); i += 2; }
      else if ((c & 240) === 224) { s += String.fromCharCode(((c & 15) << 12) | ((bytes[i + 1] & 63) << 6) | (bytes[i + 2] & 63)); i += 3; }
      else i++;
    }
    return s;
  }

  function decrypt(ct, seed, mediaId) {
    var cb = b64decode(ct);
    var st = kdf61(seed, mediaId);
    var ks = keystream(st, cb.length);
    var out = [], i;
    for (i = 0; i < cb.length; i++) out.push(cb[i] ^ ks[i]);
    for (i = 0; i < 4; i++) if (out[i] !== MAGIC[i]) throw new Error("bad key");
    return JSON.parse(utf8Str(out.slice(4)));
  }

  function getSeed(mediaId) {
    var c = seedCache[mediaId];
    if (c && c.exp > Date.now() + 5000) return Promise.resolve(c.seed);
    return fetchTimeout(API + "/seed?mediaId=" + encodeURIComponent(mediaId), {
      headers: { "User-Agent": UA, Accept: "application/json", Referer: REF }
    }).then(function (r) {
      if (!r.ok) throw new Error("seed " + r.status);
      return r.json();
    }).then(function (j) {
      if (!j || !j.seed) throw new Error("no seed");
      seedCache[mediaId] = { seed: j.seed, exp: Date.now() + (j.ttlMs || 30000) };
      return j.seed;
    });
  }

  function tmdbLookup(tmdbId, mediaType) {
    var type = mediaType === "tv" ? "tv" : "movie";
    var url = "https://api.themoviedb.org/3/" + type + "/" + encodeURIComponent(tmdbId) + "?api_key=" + TMDB_KEY + "&language=en-US&append_to_response=external_ids";
    return fetchTimeout(url, { headers: { "User-Agent": UA, Accept: "application/json" } }).then(function (r) {
      if (!r.ok) throw new Error("TMDB " + r.status);
      return r.json();
    }).then(function (d) {
      var ext = d.external_ids || {};
      return {
        title: d.name || d.title || d.original_name || d.original_title || "",
        year: (d.first_air_date || d.release_date || "").substring(0, 4),
        imdbId: ext.imdb_id || null,
        totalSeasons: d.number_of_seasons || 1
      };
    });
  }

  function parseQuality(v) {
    var m = String(v || "").match(/(\d{3,4})/);
    return m ? parseInt(m[1], 10) + "p" : "Auto";
  }

  function subLang(l) {
    l = String(l || "").toLowerCase();
    if (l === "eng" || l === "en") return "English";
    if (l === "tur" || l === "tr") return "Turkish";
    if (l === "spa" || l === "es") return "Spanish";
    if (l === "fre" || l === "fr") return "French";
    if (l === "ger" || l === "de") return "German";
    if (l === "hin" || l === "hi") return "Hindi";
    if (l === "ara" || l === "ar") return "Arabic";
    return l.toUpperCase();
  }

  function fetchSources(region, p, mediaId, seed) {
    var qp = "title=" + encodeURIComponent(p.title) + "&mediaType=" + p.mediaType + "&year=" + encodeURIComponent(p.year || "") +
      "&totalSeasons=" + (p.totalSeasons || 1) + "&episodeId=" + (p.episodeId || 1) + "&seasonId=" + (p.seasonId || 1) +
      "&tmdbId=" + encodeURIComponent(mediaId) + "&imdbId=" + encodeURIComponent(p.imdbId || "") + "&enc=2&seed=" + encodeURIComponent(seed);
    return fetchTimeout(API + "/" + region + "/sources?" + qp, {
      headers: { "User-Agent": UA, Accept: "*/*", Referer: REF }
    }).then(function (r) {
      return r.text().then(function (t) {
        if (!t || t.charAt(0) === "{") return null;
        try { return decrypt(t, seed, mediaId); } catch (e) { return null; }
      });
    }).catch(function () { return null; });
  }

  function qRank(q) {
    q = String(q || "").toLowerCase();
    if (q === "auto") return 2.5;
    if (/2160|4k|uhd/.test(q)) return 5;
    if (/1440|2k/.test(q)) return 4;
    if (/1080|fhd/.test(q)) return 3;
    if (/720|hd/.test(q)) return 2;
    if (/480/.test(q)) return 1;
    return 0;
  }
  function qSort(list) {
    var hd = list.filter(function (s) { return qRank(s.quality) >= 2.5; });
    var base = hd.length ? hd : list;
    base.sort(function (a, b) { return qRank(b.quality) - qRank(a.quality); });
    return base;
  }

  function getStreams(tmdbId, mediaType, season, episode) {
    var tag = "[VidCloud]";
    console.log(tag + " Fetching " + mediaType + " " + tmdbId + (season ? " S" + season + (episode ? "E" + episode : "") : ""));
    var mid = parseInt(tmdbId, 10);
    return tmdbLookup(tmdbId, mediaType).then(function (info) {
      if (!info.title) { console.log(tag + " TMDB lookup failed"); return []; }
      return getSeed(mid).then(function (seed) {
        var p = {
          title: info.title, mediaType: mediaType === "tv" ? "tv" : "movie", year: info.year,
          totalSeasons: mediaType === "tv" ? info.totalSeasons : 1,
          episodeId: mediaType === "tv" ? (episode || 1) : 1,
          seasonId: mediaType === "tv" ? (season || 1) : 1,
          imdbId: info.imdbId
        };
        var chain = Promise.resolve(null);
        REGIONS.forEach(function (rg) {
          chain = chain.then(function (found) {
            if (found) return found;
            return fetchSources(rg, p, mid, seed).then(function (d) {
              if (d && Array.isArray(d.sources) && d.sources.length) return { region: rg, data: d };
              return null;
            });
          });
        });
        return chain.then(function (hit) {
          if (!hit) { console.log(tag + " No streams"); return []; }
          var subs = [];
          (hit.data.subtitles || []).forEach(function (c) {
            if (c && c.url) subs.push({ url: c.url, lang: subLang(c.lang || c.language) });
          });
          var subLangs = subs.map(function (s) { return s.lang; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(",");
          var display = info.title + (info.year ? " (" + info.year + ")" : "");
          if (mediaType === "tv") {
            var s = season || 1, e = episode || 1;
            display += " S" + (s < 10 ? "0" + s : s) + "E" + (e < 10 ? "0" + e : e);
          }
          var out = (hit.data.sources || []).filter(function (s) {
            return s && typeof s.url === "string" && /\.m3u8(?:$|[?#])/i.test(s.url);
          }).map(function (s) {
            var q = parseQuality(s.quality);
            return {
              name: "VidCloud - " + q,
              title: display + "\n" + q + " [HLS]" + (subLangs ? " | " + subLangs : ""),
              url: s.url,
              quality: q,
              isM3u8: true,
              type: "hls",
              headers: { Referer: REF, Origin: "https://www.vidy.st", "User-Agent": UA },
              subtitles: subs,
              provider: "vidcloud"
            };
          });
          console.log(tag + " Found " + out.length + " streams (" + hit.region + ")");
          return qSort(out);
        });
      });
    }).catch(function (err) {
      console.log(tag + " Error: " + (err && err.message));
      return [];
    });
  }

  return { getStreams: getStreams };
})();


  /* ================= VixSrc ================= */
var vixsrcResolver = (function () {
  "use strict";

  var SITE = "https://vixsrc.to";
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";
  var TMDB_KEY = tmdbKey();
  var TIMEOUT = 12000;
  var MAX_SUBS = 12;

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

  function pAll(list) {
    return Promise.all(list.map(function (p) {
      return p.then(function (v) { return { ok: true, v: v }; }, function () { return { ok: false, v: null }; });
    }));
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

  function qualityFromHeight(h) {
    if (h >= 2160) return "4K";
    if (h >= 1440) return "1440p";
    if (h >= 1080) return "1080p";
    if (h >= 720) return "720p";
    if (h >= 480) return "480p";
    return "Auto";
  }

  function tmdbLookup(tmdbId, isTv) {
    var path = isTv ? "/tv/" : "/movie/";
    return fetchTimeout("https://api.themoviedb.org/3" + path + tmdbId + "?api_key=" + TMDB_KEY + "&language=en-US", {
      headers: { "User-Agent": UA, Accept: "application/json" }
    }).then(function (r) { return r.ok ? r.json() : null; }, function () { return null; });
  }

  function grab(block, key) {
    var m = block.match(new RegExp("['\"]?" + key + "['\"]?\\s*:\\s*'([^']+)'"));
    if (m) return m[1];
    m = block.match(new RegExp("['\"]?" + key + "['\"]?\\s*:\\s*\"([^\"]+)\""));
    if (m) return m[1];
    m = block.match(new RegExp("['\"]?" + key + "['\"]?\\s*:\\s*([0-9]+)"));
    return m ? m[1] : "";
  }

  function parseEmbed(html) {
    var i = String(html || "").indexOf("masterPlaylist");
    var seg = i >= 0 ? String(html).slice(i, i + 700) : "";
    return { url: grab(seg, "url"), token: grab(seg, "token"), expires: grab(seg, "expires"), asn: grab(seg, "asn") };
  }

  function parseSubTracks(master) {
    var lines = String(master || "").split("\n");
    var out = [], seen = {};
    lines.forEach(function (ln) {
      if (ln.indexOf("TYPE=SUBTITLES") < 0) return;
      var name = (ln.match(/NAME="([^"]+)"/) || [])[1] || "";
      var uri = (ln.match(/URI="([^"]+)"/) || [])[1] || "";
      if (!uri) return;
      var key = (name || uri).toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      out.push({ lang: name || "und", uri: uri });
    });
    return out;
  }

  function subVttUrl(sub) {
    return fetchTimeout(sub.uri, { headers: { "User-Agent": UA, Accept: "*/*" } }).then(function (r) {
      return r.ok ? r.text() : "";
    }, function () { return ""; }).then(function (txt) {
      var m = String(txt || "").match(/https?:\/\/[^\s"']+/);
      if (!m) return null;
      return { url: m[0], lang: sub.lang };
    });
  }

  function parseAudioTracks(master) {
    var lines = String(master || "").split("\n");
    var out = [], seen = {};
    lines.forEach(function (ln) {
      if (ln.indexOf("TYPE=AUDIO") < 0) return;
      var name = (ln.match(/NAME="([^"]+)"/) || [])[1] || "";
      if (!name) return;
      var k = name.toLowerCase();
      if (seen[k]) return;
      seen[k] = true;
      out.push(name);
    });
    return out;
  }

  function masterCodec(master) {
    var lines = String(master || "").split("\n"), bestH = -1, bestLine = "", curLine = "", i;
    for (i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line.indexOf("#EXT-X-STREAM-INF") === 0) {
        curLine = line;
      } else if (line && line.charAt(0) !== "#" && curLine) {
        var m = curLine.match(/RESOLUTION=\d+x(\d+)/);
        var h = m ? parseInt(m[1], 10) : 0;
        if (h >= bestH) { bestH = h; bestLine = curLine; }
        curLine = "";
      }
    }
    var cds = ((bestLine.match(/CODECS="([^"]+)"/i) || [])[1] || "").toLowerCase();
    var dv = /dvh[1e]|dvhe|dav1/.test(cds) ? "DV" : "";
    var v = dv ? "HEVC" : (/hvc1|hev1|hevc/.test(cds) ? "HEVC" : (/avc1|avc3|avc/.test(cds) ? "H.264" : (/av01/.test(cds) ? "AV1" : "")));
    var rng = (bestLine.match(/VIDEO-RANGE=([A-Z0-9]+)/i) || [])[1] || "";
    var hdr = !dv && /^(PQ|HLG)$/i.test(rng) ? "HDR" : "";
    return [v, dv || hdr].filter(function (x) { return !!x; }).join(" ");
  }

  function getStreams(tmdbId, mediaType, season, episode) {
    var tag = "[vixsrc]";
    var isTv = mediaType === "tv";
    var s = season || 1;
    var e = episode || 1;
    var pageUrl = isTv ? SITE + "/tv/" + tmdbId + "/" + s + "/" + e : SITE + "/movie/" + tmdbId;
    var apiUrl = SITE + "/api/" + (isTv ? "tv/" + tmdbId + "/" + s + "/" + e : "movie/" + tmdbId);
    var display = "";
    var tmdbPromise = tmdbLookup(tmdbId, isTv);

    return fetchTimeout(apiUrl, { headers: { "User-Agent": UA, Accept: "application/json", Referer: pageUrl } })
      .then(function (r) { return r.ok ? r.json() : null; }, function () { return null; })
      .then(function (j) {
        if (!j || !j.src) return { streams: [] };
        var embedUrl = j.src.indexOf("http") === 0 ? j.src : SITE + j.src;
        var lang = (embedUrl.match(/lang=([a-z]{2})/) || [])[1] || "en";
        return fetchTimeout(embedUrl, { headers: { "User-Agent": UA, Accept: "text/html", Referer: pageUrl } })
          .then(function (r) { return r.ok ? r.text() : ""; }, function () { return ""; })
          .then(function (html) {
            var mp = parseEmbed(html);
            if (!mp.url) return { streams: [] };
            var sep = mp.url.indexOf("?") >= 0 ? "&" : "?";
            var playlistUrl = mp.url + sep + "token=" + encodeURIComponent(mp.token) + "&expires=" + encodeURIComponent(mp.expires);
            if (mp.asn) playlistUrl += "&asn=" + encodeURIComponent(mp.asn);
            playlistUrl += "&lang=" + encodeURIComponent(lang);
            return fetchTimeout(playlistUrl, { headers: { "User-Agent": UA, Accept: "*/*", Referer: embedUrl } })
              .then(function (r) { return r.ok ? r.text() : ""; }, function () { return ""; })
              .then(function (master) {
                if (!master || master.indexOf("#EXTM3U") !== 0) return { streams: [] };
                var maxH = 0;
                (master.match(/RESOLUTION=\d+x(\d+)/g) || []).forEach(function (rs) {
                  var h = Number((rs.match(/(\d+)$/) || [])[1]) || 0;
                  if (h > maxH) maxH = h;
                });
                var q = qualityFromHeight(maxH);
                var vtag = masterCodec(master);
                var audios = parseAudioTracks(master).slice(0, 4);
                return pAll(parseSubTracks(master).slice(0, MAX_SUBS).map(subVttUrl)).then(function (subsRes) {
                  var subs = subsRes.filter(function (x) { return x.ok && x.v; }).map(function (x) { return x.v; });
                  var langs = subs.map(function (x) { return x.lang; });
                  var parts = [q + (vtag ? " " + vtag : "") + " [HLS]"];
                  if (audios.length) parts.push("Audio: " + audios.join(", "));
                  if (langs.length) parts.push("altyazı: " + langs.slice(0, 6).join(", ") + (langs.length > 6 ? " +" + (langs.length - 6) : ""));
                  return tmdbPromise.then(function (info) {
                    if (info) {
                      display = info.title || info.name || "";
                      var y = String(info.release_date || info.first_air_date || "").slice(0, 4);
                      if (display && y) display += " (" + y + ")";
                    }
                    if (!display) display = "TMDB " + tmdbId;
                    if (isTv) display += " S" + (s < 10 ? "0" + s : s) + "E" + (e < 10 ? "0" + e : e);
                    var stream = {
                      name: "VixSrc - " + q + (vtag ? " " + vtag : ""),
                      title: display + "\n" + parts.join(" | "),
                      url: playlistUrl,
                      quality: q,
                      language: audios.length ? "Audio: " + audios.join(", ") : undefined,
                      isM3u8: true,
                      type: "hls",
                      headers: { Referer: SITE + "/", "User-Agent": UA },
                      subtitles: subs,
                      provider: "vixsrc"
                    };
                    return { streams: [stream] };
                  });
                });
              });
          });
      }).then(function (payload) {
      var out = (payload && payload.streams) || [];
      out.sort(function (a, b) { return qRank(b.quality) - qRank(a.quality); });
      console.log(tag + " Found " + out.length + " streams");
      return out;
    }).catch(function (err) {
      console.log(tag + " Error: " + (err && err.message));
      return [];
    });
  }

  return { getStreams: getStreams };
})();


  /* ================= DiziBal (Turkce yedek) ================= */
var dizibalResolver = (function () {
  "use strict";

  var BASE = "https://dizibal.org";
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
  var TMDB_KEY_FALLBACK = "439c478a771f35c05022f9feabcca01c";
  var TIMEOUT = 15000;
  var PROBE_TIMEOUT = 4000;

  // ---------------------------------------------------------------- helpers

  function getSettings(settings) {
    if (typeof SCRAPER_SETTINGS !== "undefined" && SCRAPER_SETTINGS) return SCRAPER_SETTINGS;
    return settings || {};
  }

  function getTmdbKey(settings) {
    var s = getSettings(settings);
    return s.tmdbApiKey || (typeof TMDB_API_KEY !== "undefined" ? TMDB_API_KEY : "") || TMDB_KEY_FALLBACK;
  }

  function fetchText(url, headers) {
    var opts = { headers: headers || { "User-Agent": UA } };
    var timer = null;
    var timeout = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error("timeout")); }, TIMEOUT);
    });
    return Promise.race([fetch(url, opts), timeout])
      .then(function (res) {
        if (timer) clearTimeout(timer);
        if (!res || !res.ok) return null;
        return res.text();
      })
      .catch(function () {
        if (timer) clearTimeout(timer);
        return null;
      });
  }

  function cleanText(html) {    return String(html || "")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function decodeEntities(text) {
    var s = String(text || "");
    s = s.replace(/&#x([0-9a-f]+);/gi, function (_, hex) { return String.fromCharCode(parseInt(hex, 16)); });
    s = s.replace(/&#(\d+);/g, function (_, dec) { return String.fromCharCode(parseInt(dec, 10)); });
    return s
      .replace(/&quot;/gi, '"')
      .replace(/&#0*39;/gi, "'")
      .replace(/&apos;/gi, "'")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&amp;/gi, "&");
  }

  var TR_MAP = {
    "ı": "i", "İ": "i", "ş": "s", "Ş": "s", "ğ": "g", "Ğ": "g",
    "ü": "u", "Ü": "u", "ö": "o", "Ö": "o", "ç": "c", "Ç": "c",
    "â": "a", "Â": "a", "î": "i", "Î": "i", "û": "u", "Û": "u",
    "é": "e", "è": "e", "ê": "e", "á": "a", "à": "a", "ä": "a",
    "å": "a", "ñ": "n", "ø": "o", "æ": "ae", "ß": "ss",
    "'": "", "’": "", "&": " ve "
  };

  function slugify(title) {
    var src = String(title || "");
    var ascii = "";
    for (var i = 0; i < src.length; i++) {
      var ch = src.charAt(i);
      ascii += TR_MAP[ch] !== undefined ? TR_MAP[ch] : ch;
    }
    return ascii
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function norm(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/[^a-z0-9çğıöşü]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  // ------------------------------------------------------------------ TMDB

  function tmdbInfo(tmdbId, isTv, apiKey) {
    var path = isTv ? "tv" : "movie";
    var url = "https://api.themoviedb.org/3/" + path + "/" + encodeURIComponent(tmdbId) +
      "?api_key=" + encodeURIComponent(apiKey) +
      "&language=tr-TR&append_to_response=alternative_titles";
    return fetchText(url, { "User-Agent": UA, Accept: "application/json" }).then(function (txt) {
      if (!txt) return null;
      var d;
      try { d = JSON.parse(txt); } catch (e) { return null; }
      if (!d || d.success === false) return null;

      var main = isTv ? (d.name || "") : (d.title || "");
      var original = isTv ? (d.original_name || "") : (d.original_title || "");
      var altList = (d.alternative_titles && (isTv ? d.alternative_titles.results : d.alternative_titles.titles)) || [];
      var altTitles = [];
      for (var i = 0; i < altList.length && altTitles.length < 4; i++) {
        var t = altList[i] && altList[i].title;
        if (t && norm(t) !== norm(main) && altTitles.indexOf(t) === -1) altTitles.push(t);
      }

      return {
        title: main,
        original: original,
        alternatives: altTitles,
        year: String((isTv ? d.first_air_date : d.release_date) || "").slice(0, 4)
      };
    });
  }

  // ------------------------------------------------------------- page fetch

  function tryPage(kind, slug) {
    var url = BASE + "/" + kind + "/" + slug;
    return fetchText(url, { "User-Agent": UA, Referer: BASE + "/" }).then(function (html) {
      return html ? { kind: kind, slug: slug, url: url, html: html } : null;
    });
  }

  function searchSite(query) {
    var url = BASE + "/ara?q=" + encodeURIComponent(query);
    return fetchText(url, { "User-Agent": UA, Referer: BASE + "/" }).then(function (html) {
      if (!html) return [];
      var re = /<a href="https:\/\/dizibal\.org\/(movie|series)\/([^"\/]+)"[^>]*class="[^"]*group block[^"]*"[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>[\s\S]*?<p[^>]*>([^<]*)<\/p>/g;
      var out = [], m;
      while ((m = re.exec(html)) !== null) {
        out.push({
          kind: m[1],
          slug: m[2],
          title: decodeEntities(cleanText(m[3])),
          year: cleanText(m[4]).slice(0, 4)
        });
      }
      return out;
    });
  }

  function score(item, titles, year, isTv) {
    if ((item.kind === "series") !== !!isTv) return -1;
    var itemTitle = norm(item.title);
    var best = 0;
    for (var i = 0; i < titles.length; i++) {
      var t = norm(titles[i]);
      if (!t || !itemTitle) continue;
      var s = 0;
      if (itemTitle === t) s = 12;
      else if (itemTitle.indexOf(t) !== -1 || t.indexOf(itemTitle) !== -1) s = 7;
      else {
        var words = t.split(" ").filter(function (w) { return w.length > 2; });
        var all = words.length > 0;
        for (var w = 0; w < words.length; w++) {
          if (itemTitle.indexOf(words[w]) === -1) { all = false; break; }
        }
        if (all) s = 4;
      }
      if (s > best) best = s;
    }
    if (!best) return -1;
    if (year && item.year) best += item.year === year ? 6 : -5;
    return best;
  }

  function pickBest(items, titles, year, isTv) {
    var best = null, bestScore = 0;
    for (var i = 0; i < (items || []).length; i++) {
      var s = score(items[i], titles, year, isTv);
      if (s > bestScore) { bestScore = s; best = items[i]; }
    }
    return best;
  }

  // ----------------------------------------------------------- find target

  function findTarget(titles, year, isTv) {
    var kind = isTv ? "series" : "movie";
    var candidates = [];
    for (var i = 0; i < titles.length && i < 3; i++) {
      var slug = slugify(titles[i]);
      if (slug && candidates.indexOf(slug) === -1) candidates.push(slug);
    }

    function trySlug(idx) {
      if (idx >= candidates.length) return Promise.resolve(null);
      return tryPage(kind, candidates[idx]).then(function (page) {
        return page || trySlug(idx + 1);
      });
    }

    return trySlug(0).then(function (page) {
      if (page) return page;
      // dogrudan slug tutmadi -> site aramasi
      function trySearch(idx, found) {
        if (idx >= titles.length || idx >= 2) {
          var best = pickBest(found, titles, year, isTv);
          return best ? tryPage(kind, best.slug) : null;
        }
        return searchSite(titles[idx]).then(function (res) {
          return trySearch(idx + 1, found.concat(res || []));
        });
      }
      return trySearch(0, []);
    });
  }

  // -------------------------------------------------------------- resolve

  function episodePageUrl(slug, season, episode) {
    return {
      kind: "series",
      url: BASE + "/series/" + slug + "/season/" + season + "/episode/" + episode,
      slug: slug
    };
  }

  function findEpisodeOnSeriesPage(slug, season, episode) {
    return fetchText(BASE + "/series/" + slug, { "User-Agent": UA, Referer: BASE + "/" }).then(function (html) {
      if (!html) return null;
      var needle = "/series/" + slug + "/season/" + season + "/episode/" + episode;
      return html.indexOf(needle) !== -1 ? episodePageUrl(slug, season, episode) : null;
    });
  }

  function extractPlayer(html) {
    var box = html.match(/data-player-type="([^"]*)"[\s\S]{0,6000}?data-pv="([^"]+)"/i);
    if (box) {
      if (box[1] === "none") return null;
      return { pv: box[2] };
    }
    if (/data-player-type="none"/i.test(html)) return null;
    var any = html.match(/data-pv="([^"]+)"/);
    return any ? { pv: any[1] } : null;
  }

  function playerBase(html) {
    var m = html.match(/<script[^>]+src="(https:\/\/[^"]+)\/assets\/js\/core\.js[^"]*"/i);
    return m ? m[1] : "https://pilavyerplay.top";
  }

  // ---- CDN erisim testi ------------------------------------------------
  // Site, bazi ISS'lerin pilavyer1-6.top CDN alan adlarini engelledigini
  // varsayar ve engel durumunda stream.php'ye "cdn=0" ekleyerek segmentleri
  // origin sunucusundan servis eder. Nuvio'nun oynaticisi bu geri donusu
  // kendisi yapamadigi icin testi burada yapip dogru URL'yi secmek gerekir.

  function resolveUrl(base, rel) {
    rel = String(rel || "");
    if (/^https?:\/\//i.test(rel)) return rel;
    var schemeIdx = base.indexOf("://");
    var hostStart = schemeIdx === -1 ? 0 : schemeIdx + 3;
    var pathStart = base.indexOf("/", hostStart);
    if (pathStart === -1) return base + "/" + rel;
    if (rel.charAt(0) === "/") return base.slice(0, pathStart) + rel;
    var clean = base.split("#")[0].split("?")[0];
    return clean.slice(0, clean.lastIndexOf("/") + 1) + rel;
  }

  function probeUrl(url, headers, method) {
    if (!url) return Promise.resolve(true);
    var timer = null;
    var timeout = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error("probe timeout")); }, PROBE_TIMEOUT);
    });
    var opts = { method: method || "HEAD", headers: headers || { "User-Agent": UA } };
    return Promise.race([fetch(url, opts), timeout])
      .then(function (res) {
        if (timer) clearTimeout(timer);
        if (!res) return false;
        // 405: HEAD desteklenmiyor ama host ayakta.
        return !!res.ok || res.status === 405;
      })
      .catch(function () {
        if (timer) clearTimeout(timer);
        return false;
      });
  }

  function quickText(url, headers) {
    var timer = null;
    var timeout = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error("probe timeout")); }, PROBE_TIMEOUT);
    });
    return Promise.race([fetch(url, { headers: headers }), timeout])
      .then(function (res) {
        if (timer) clearTimeout(timer);
        if (!res || !res.ok) return null;
        return res.text();
      })
      .catch(function () {
        if (timer) clearTimeout(timer);
        return null;
      });
  }

  function firstSegmentUrl(playlist, playlistUrl, headers) {
    var lines = String(playlist || "").split(/\r?\n/);
    var variantUri = null, mediaUri = null, afterVariant = false;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      if (line.indexOf("#EXT-X-STREAM-INF") === 0) { afterVariant = true; continue; }
      if (line.charAt(0) === "#") { afterVariant = false; continue; }
      if (afterVariant && !variantUri) { variantUri = line; break; }
      if (!mediaUri) mediaUri = line;
    }

    if (variantUri) {
      var variantUrl = resolveUrl(playlistUrl, variantUri);
      return quickText(variantUrl, headers).then(function (txt) {
        if (!txt) return null;
        var vlines = txt.split(/\r?\n/);
        for (var j = 0; j < vlines.length; j++) {
          var l = vlines[j].trim();
          if (l && l.charAt(0) !== "#") return resolveUrl(variantUrl, l);
        }
        return null;
      });
    }
    return Promise.resolve(mediaUri ? resolveUrl(playlistUrl, mediaUri) : null);
  }

  function cdnReachable(cfg, master, base) {
    var headers = { "User-Agent": UA, Referer: base + "/", Origin: base };
    var checks = [];
    if (cfg.cdnProbe) checks.push(probeUrl(cfg.cdnProbe, headers, "GET"));
    checks.push(
      firstSegmentUrl(master, cfg.stream, headers).then(function (seg) {
        return seg ? probeUrl(seg, { "User-Agent": UA, Referer: base + "/" }, "HEAD") : true;
      })
    );
    return Promise.all(checks).then(function (results) {
      for (var i = 0; i < results.length; i++) {
        if (!results[i]) return false;
      }
      return true;
    });
  }

  function addParam(url, param) {
    return url + (url.indexOf("?") === -1 ? "?" : "&") + param;
  }

  function resolvePlayer(pageHtml) {
    var player = extractPlayer(pageHtml);
    if (!player) return Promise.resolve(null);

    var base = playerBase(pageHtml);
    var sUrl = base + "/assets/js/s.php?s=" + encodeURIComponent(player.pv);
    return fetchText(sUrl, { "User-Agent": UA, Referer: BASE + "/" }).then(function (html) {
      if (!html) return null;
      var m = html.match(/window\.__PLAYER__\s*=\s*(\{[\s\S]*?\})\s*;\s*<\/script>/);
      if (!m) return null;
      var cfg;
      try { cfg = JSON.parse(m[1]); } catch (e) { return null; }
      if (!cfg || !cfg.stream) return null;

      return fetchText(cfg.stream, {
        "User-Agent": UA,
        Referer: base + "/",
        Origin: base
      }).then(function (master) {
        master = master || "";
        return cdnReachable(cfg, master, base).then(function (cdnOk) {
          // CDN engelliyse segmentleri origin sunucusundan al.
          var url = cdnOk ? cfg.stream : addParam(cfg.stream, "cdn=0&r=probe");
          console.log("[dizibal] CDN erisimi: " + (cdnOk ? "OK" : "engelli -> cdn=0"));
          return { cfg: cfg, base: base, master: master, url: url, cdnOk: cdnOk };
        });
      });
    });
  }

  function qualityFromMaster(master) {
    var best = 0;
    var re = /RESOLUTION=(\d+)x(\d+)/g;
    var m;
    while ((m = re.exec(String(master || ""))) !== null) {
      var side = Math.min(parseInt(m[1], 10), parseInt(m[2], 10));
      if (side > best) best = side;
    }
    if (!best) return "Auto";
    if (best >= 2000) return "4K";
    if (best >= 1000) return "1080p";
    if (best >= 700) return "720p";
    if (best >= 450) return "480p";
    return "360p";
  }

  function buildSubtitles(cfg, base) {
    var out = [], seen = {};
    var list = (cfg && cfg.subs) || [];
    var headers = { "User-Agent": UA, Referer: base + "/", Origin: base };
    for (var i = 0; i < list.length; i++) {
      var sub = list[i];
      if (!sub || !sub.src) continue;
      var label = sub.label || sub.lang || "und";
      var key = String(label).toLowerCase();
      if (seen[key]) continue;
      seen[key] = true;
      // Nuvio "language" bekler; eski istemciler icin "lang" da yazilir.
      out.push({ url: sub.src, language: label, name: label, lang: label, headers: headers });
    }
    return out;
  }

  function audioLabel(cfg) {
    var audios = (cfg && cfg.audios) || [];
    return audios.length && audios[0].label ? audios[0].label : "";
  }

  // -------------------------------------------------------------- getStreams

  function getStreams(tmdbId, mediaType, season, episode, settings) {
    var tag = "[dizibal]";
    var isTv = mediaType === "tv" || mediaType === "series";
    var s = parseInt(season, 10) || 1;
    var e = parseInt(episode, 10) || 1;
    var apiKey = getTmdbKey(settings);

    return tmdbInfo(tmdbId, isTv, apiKey).then(function (info) {
      if (!info || !info.title) {
        console.log(tag + " TMDB bilgisi alinamadi");
        return [];
      }

      var display = info.title + (info.year ? " (" + info.year + ")" : "");
      if (isTv) display += " S" + s + "E" + e;

      var titles = [info.title, info.original].concat(info.alternatives || []);
      titles = titles.filter(function (t, i) { return t && titles.indexOf(t) === i; });

      console.log(tag + " Araniyor: " + titles.join(" | ") + (info.year ? " (" + info.year + ")" : ""));

      return findTarget(titles, info.year, isTv).then(function (target) {
        if (!target) {
          console.log(tag + " Sayfa bulunamadi");
          return [];
        }
        console.log(tag + " Sayfa: " + target.url);

        var pagePromise;
        if (isTv) {
          pagePromise = fetchText(
            BASE + "/series/" + target.slug + "/season/" + s + "/episode/" + e,
            { "User-Agent": UA, Referer: BASE + "/" }
          ).then(function (html) {
            if (html) return html;
            return findEpisodeOnSeriesPage(target.slug, s, e).then(function (alt) {
              return alt
                ? fetchText(alt.url, { "User-Agent": UA, Referer: BASE + "/" })
                : null;
            });
          });
        } else {
          pagePromise = Promise.resolve(target.html).then(function (html) {
            if (extractPlayer(html)) return html;
            return fetchText(target.url + "/izle", { "User-Agent": UA, Referer: BASE + "/" });
          });
        }

        return pagePromise.then(function (html) {
          if (!html) {
            console.log(tag + " Sayfa icerigi alinamadi (bolum yok?)");
            return [];
          }
          return resolvePlayer(html).then(function (resolved) {
            if (!resolved) {
              console.log(tag + " Oynatilabilir kaynak yok");
              return [];
            }

            var cfg = resolved.cfg;
            var quality = qualityFromMaster(resolved.master);
            var subs = buildSubtitles(cfg, resolved.base);
            var audio = audioLabel(cfg);
            var extras = [];
            if (subs.length) extras.push(subs.length + " altyazi");
            if (audio) extras.push(audio);

            var headers = {
              "User-Agent": UA,
              "Referer": resolved.base + "/",
              "Origin": resolved.base
            };
            var titleBase = display + " | " + quality + " [HLS]" + (extras.length ? " | " + extras.join(", ") : "");

            function makeStream(url, isOrigin) {
              return {
                name: "DiziBal" + (isOrigin ? " (Sunucu)" : "") + " - " + quality,
                title: titleBase + (isOrigin ? " | Sunucu" : ""),
                url: url,
                quality: quality,
                isM3u8: true,
                type: "hls",
                language: "tr",
                provider: "dizibal",
                headers: headers,
                subtitles: subs
              };
            }

            var out = [makeStream(resolved.url, !resolved.cdnOk)];
            // CDN secildiyse takilma ihtimaline karsi origin alternatifini de sun.
            if (resolved.cdnOk) out.push(makeStream(addParam(cfg.stream, "cdn=0&r=alt"), true));

            console.log(tag + " Kaynak bulundu: " + quality + " (" + subs.length + " altyazi)");
            return out;
          });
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

  return { getStreams: getStreams };
})();


  /* ---- orkestrasyon ---- */

  function srcRank(x) {
    var r = SRC_RANK[x && x._src];
    return typeof r === "number" ? r : 90;
  }

  function tagStreams(src) {
    return function (list) {
      return (list || []).map(function (x, i) {
        if (!x || typeof x !== "object") return x;
        x._src = src;
        x._order = i;
        if (src === "vidrock") x._mustValidate = true;
        if (!x.provider) x.provider = "koddo";
        return x;
      });
    };
  }

  function callResolver(resolver, src, args) {
    var fn = resolver && resolver.getStreams;
    if (typeof fn !== "function") return Promise.resolve([]);
    var p;
    try {
      p = Promise.resolve(fn.apply(null, args));
    } catch (err) {
      return Promise.resolve([]);
    }
    return p.then(tagStreams(src), function () { return []; });
  }

  function getStreams(tmdbId, mediaType, season, episode, settings) {
    var isTv = String(mediaType || "").toLowerCase() === "tv" || String(mediaType || "").toLowerCase() === "series";
    var s = Math.max(1, parseInt(season, 10) || 1);
    var e = Math.max(1, parseInt(episode, 10) || 1);
    var idStr = String(tmdbId == null ? "" : tmdbId).replace(/^\s+|\s+$/g, "");
    if (!idStr) return Promise.resolve([]);

    var args = [tmdbId, mediaType, season, episode, settings];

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

    var extP = pAll([
      callResolver(aoneroomResolver, "aoneroom", args),
      callResolver(vidrockResolver, "vidrock", args),
      callResolver(vidcloudResolver, "vidcloud", args),
      callResolver(vixsrcResolver, "vixsrc", args),
      callResolver(dizibalResolver, "dizibal", args)
    ]);

    return pAll([internalP, extP]).then(function (res) {
      var all = [];
      var internal = (res[0] && res[0].ok && res[0].v) || [];
      internal.forEach(function (x) { all.push(x); });
      var groups = (res[1] && res[1].ok && res[1].v) || [];
      groups.forEach(function (g) {
        var arr = (g && g.ok && g.v) || [];
        arr.forEach(function (x) { all.push(x); });
      });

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
