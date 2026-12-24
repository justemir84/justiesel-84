/**
 * dexterpw - Dexter.pw provider for Nuvio
 * Flow: TMDB id -> dexter.pw api (movie / tv season / episode) -> hls/direct
 * Hermes-safe: Promise chains only, no async/await, no generators, no deps.
 */
(function () {
  "use strict";

  var BASE_URL = "https://dexter.pw";
  var REQUEST_TIMEOUT = 12000;
  var M3U8_TIMEOUT = 8000;
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.7977.167 Safari/537.36";
  var MEDIA_HEADERS = { "Referer": "https://dexter.pw/", "User-Agent": UA };
  // Altyazi dosyalari Cloudflare arkasinda; UA + Referer olmadan 403/502 doner.
  var SUB_HEADERS = { "Referer": "https://dexter.pw/", "User-Agent": UA };

  // Altyazi listesi/ dogrulama ayarlari
  var SUBS_LIST_TIMEOUT = 6000;
  var SUBS_HEAD_TIMEOUT = 1800;   // calisan dosya ~250ms; takilan dosyayi uzun beklemeyiz
  var SUBS_TOTAL_BUDGET = 4500;   // list + HEAD dogrulama icin toplam sure (ms)
  var SUBS_HEAD_CONCURRENCY = 8;
  var SUBS_MAX_HEAD_REQUESTS = 48;
  var SUBS_MAX_COUNT = 32;

  function fetchWithTimeout(url, options, timeout) {
    // Bazi runtime'larda setTimeout olmayabilir; timeout'suz fetch'e dus.
    if (typeof setTimeout !== "function" || typeof clearTimeout !== "function") {
      return fetch(url, options || {});
    }
    timeout = timeout || REQUEST_TIMEOUT;
    var timer = null;
    var timeoutPromise = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error("API Timeout")); }, timeout);
    });
    return Promise.race([fetch(url, options || {}), timeoutPromise]).then(function (res) {
      if (timer) clearTimeout(timer);
      return res;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function parseRelease(s) {
    s = " " + String(s || "").toLowerCase().replace(/[^a-z0-9+.]+/g, " ") + " ";
    var codec = /x265|hevc|h265|h\.265/.test(s) ? "HEVC x265" : (/x264|h264|h\.264|avc/.test(s) ? "H.264" : (/av1/.test(s) ? "AV1" : ""));
    var depth = /10bit|10 bit|hi10/.test(s) ? "10bit" : "";
    var hdr = /dolby.?vision|\bdv\b|\bdovi\b/.test(s) ? "DV" : (/hdr10\+/.test(s) ? "HDR10+" : (/hdr10/.test(s) ? "HDR10" : (/hdr\b/.test(s) ? "HDR" : "")));
    var audio = /truehd/.test(s) ? "TrueHD" : (/atmos/.test(s) ? "Atmos" : (/dts/.test(s) ? "DTS" : ""));
    var ach = /ddp.?5\.1|dd.?5\.1|ac.?3|5\.1/.test(s) ? "5.1" : (/7\.1/.test(s) ? "7.1" : "");
    return { codec: codec, depth: depth, hdr: hdr, audio: (audio + (ach ? " " + ach : "")).trim() };
  }

  function detailLine(parts) {
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      if (parts[i]) out.push(parts[i]);
    }
    return out.join(" | ");
  }

  function fetchDetails(tmdbId, mediaType, season, episode, retry) {
    retry = retry || 0;
    var url;
    if (mediaType === "tv") {
      if (season && episode) {
        url = BASE_URL + "/api/tv/" + encodeURIComponent(tmdbId) + "/episode/" + encodeURIComponent(season) + "/" + encodeURIComponent(episode) + "?site=dexter";
      } else if (season) {
        url = BASE_URL + "/api/tv/" + encodeURIComponent(tmdbId) + "/season/" + encodeURIComponent(season) + "?site=dexter";
      } else {
        url = BASE_URL + "/api/tv/" + encodeURIComponent(tmdbId) + "?site=dexter";
      }
    } else {
      url = BASE_URL + "/api/movie/" + encodeURIComponent(tmdbId) + "?site=dexter";
    }
    return fetchWithTimeout(url, {
      headers: {
        "User-Agent": UA,
        "Accept": "application/json",
        "Accept-Language": "tr-TR,tr;q=0.9,en;q=0.8",
        "Referer": "https://dexter.pw"
      }
    }).then(function (res) {
      if (!res.ok) {
        console.log("[Dexter] API Error " + res.status + " for URL: " + url);
        return { sources: [], error: res.status };
      }
      return res.json();
    }).catch(function (err) {
      if (retry < 1) {
        console.log("[Dexter] API retry (" + (retry + 1) + "): " + err.message);
        return fetchDetails(tmdbId, mediaType, season, episode, retry + 1);
      }
      console.log("[Dexter] API Fetch Error: " + err);
      return { sources: [], error: err.message };
    });
  }

  function subtitlePath(mediaType, tmdbId, season, episode) {
    if (tmdbId === undefined || tmdbId === null || tmdbId === "") return null;
    var id = encodeURIComponent(String(tmdbId));
    if (String(mediaType || "").toLowerCase() === "tv") {
      if (season === undefined || season === null || season === "" ||
          episode === undefined || episode === null || episode === "") return null;
      return "tv/" + id + "/" + encodeURIComponent(String(season)) + "/" + encodeURIComponent(String(episode));
    }
    return "movie/" + id;
  }

  function num(v) {
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }

  function fpsPenalty(f) {
    // 25 fps (PAL) altyazi 23.976 videoda zamanla kayar; 23.976/24 en guvenlisi.
    var fps = Number(f && f.fps);
    if (!isFinite(fps) || fps <= 0) return 1;
    if (Math.abs(fps - 23.976) < 0.1 || Math.abs(fps - 24) < 0.1) return 0;
    if (Math.abs(fps - 25) < 0.1) return 3;
    return 4;
  }

  function releasePenalty(f) {
    // Sürüm tipi: BluRay/WEB zamanlamasi genelde ayni kaynaktadir; HDTV/DVD/tele-kayitlar kayik olur.
    var r = String((f && f.release) || "").toLowerCase();
    if (!r) return 1;
    if (/cam|ts|telesync|hdcam|hdts/.test(r)) return 4;
    if (/bluray|blu-ray|bdrip|brrip|web-dl|webdl|webrip|web\s/.test(r)) return 0;
    if (/hdtv|pdtv/.test(r)) return 1;
    if (/dvdrip|dvd|bdscr|webscr/.test(r)) return 2;
    return 1;
  }

  function titlePenalty(f, coreTokens) {
    if (!coreTokens || !coreTokens.length) return 0;
    var rel = String((f && f.release) || "").toLowerCase();
    var relTokens = rel.split(/[^a-z0-9]+/).filter(function (w) { return w !== ""; });
    var hit = false;
    for (var i = 0; i < coreTokens.length; i++) {
      if (relTokens.indexOf(coreTokens[i]) !== -1) { hit = true; break; }
    }
    var pen = hit ? 0 : 6;
    // Devam filmi ipuclari baslikta yoksa cezalandir ("Matrix Revolutions" gibi).
    var sequels = ["reloaded", "revolutions", "awakening", "resurrections", "reckoning", "fallout", "aftermath", "retribution", "legacy", "return", "returns", "goodbye", "part", "chapter", "volume"];
    for (var j = 0; j < sequels.length; j++) {
      if (relTokens.indexOf(sequels[j]) !== -1 && coreTokens.indexOf(sequels[j]) === -1) pen += 6;
    }
    return pen;
  }

  function subCompare(a, b) {
    var af = (a.forced || a.machine) ? 1 : 0;
    var bf = (b.forced || b.machine) ? 1 : 0;
    if (af !== bf) return af - bf;
    // Senkron once: yanlis fps / farkli surum tipindeki altyazi en iyi rank'ta olsa bile geride kalir.
    var ap = fpsPenalty(a) * 10 + releasePenalty(a) + (num(a._titlePenalty) || 0) * 10;
    var bp = fpsPenalty(b) * 10 + releasePenalty(b) + (num(b._titlePenalty) || 0) * 10;
    if (ap !== bp) return ap - bp;
    var ar = num(a.rank), br = num(b.rank);
    if (ar !== br) return br - ar;
    var ad = num(a.downloads), bd = num(b.downloads);
    if (ad !== bd) return bd - ad;
    return 0;
  }

  // OpenSubtitles dosyalarinin bir kismi 502 donebiliyor; once diger guvenilir
  // kaynaklari (Subsource/Addic7ed) dene, sonra OpenSubtitles'a bak.
  function diversifySubSources(sorted) {
    var other = [], os = [];
    sorted.forEach(function (f) {
      if (/opensubtitles/i.test(String(f.source || ""))) os.push(f);
      else other.push(f);
    });
    return other.concat(os);
  }

  function subtitleName(file) {
    var parts = ["Dexter"];
    if (file.source) parts.push(String(file.source));
    var rel = String(file.release || "").replace(/[._]+/g, " ").replace(/\s+/g, " ")
      .replace(/^[\s\-:]+/, "").replace(/[\s\-:]+$/, "").trim();
    if (rel) parts.push(rel);
    if (file.forced) parts.push("Forced");
    if (file.machine) parts.push("Machine");
    if (file.hi) parts.push("SDH");
    var label = parts.join(" - ");
    if (label.length > 64) label = label.substring(0, 61).replace(/\s+$/, "") + "...";
    return label || "Dexter";
  }

  function buildSubtitle(file, path) {
    var lang = String(file.lang || "und");
    return {
      url: BASE_URL + "/api/subs/file/" + path + "/" + encodeURIComponent(String(file.id)) + ".vtt",
      language: lang,
      lang: lang,
      name: subtitleName(file),
      headers: { "Referer": "https://dexter.pw/", "User-Agent": UA }
    };
  }

  function headSubtitle(url) {
    return fetchWithTimeout(url, {
      method: "HEAD",
      headers: {
        "User-Agent": UA,
        "Referer": "https://dexter.pw/"
      }
    }, SUBS_HEAD_TIMEOUT).then(function (res) {
      return { responded: true, ok: !!(res && res.ok) };
    }, function () {
      return { responded: false, ok: false };
    });
  }

  function buildSubtitlePlan(files, titleText) {
    var stop = { the: 1, and: 1, of: 1, a: 1, an: 1, in: 1, on: 1, to: 1 };
    var coreTokens = String(titleText || "").toLowerCase().split(/[^a-z0-9]+/).filter(function (w) {
      return w.length >= 3 && !stop[w] && !/^\d{4}$/.test(w);
    });
    var groups = {}, langOrder = [];
    files.forEach(function (f) {
      if (!f || !f.id || !f.lang) return;
      // Baska basligin altyazisi (or. devam filmi) senkron da olmaz, icerik de yanlis olur.
      if (f.otherTitle) return;
      f._titlePenalty = titlePenalty(f, coreTokens);
      var lang = String(f.lang);
      if (!groups[lang]) {
        groups[lang] = [];
        langOrder.push(lang);
      }
      groups[lang].push(f);
    });

    var metas = [];
    langOrder.forEach(function (lang) {
      var sorted = groups[lang].slice().sort(subCompare);
      if (!sorted.length) return;
      var lc = lang.toLowerCase();
      var isPriority = (lc === "tr" || lc === "en");
      var keep = lc === "tr" ? 4 : (lc === "en" ? 3 : 1);
      var maxInspect = lc === "tr" ? 10 : (lc === "en" ? 8 : 3);
      metas.push({
        lang: lang,
        priority: lc === "tr" ? 0 : (lc === "en" ? 1 : 2),
        bestRank: num(sorted[0].rank),
        candidates: sorted,
        keep: keep,
        maxInspect: maxInspect
      });
    });

    metas.sort(function (a, b) {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return b.bestRank - a.bestRank;
    });
    return metas;
  }

  function verifySubtitleCandidates(files, path, started, titleText) {
    var metas = buildSubtitlePlan(files, titleText);
    var states = [];
    for (var si = 0; si < metas.length; si++) {
      var m = metas[si];
      states.push({
        meta: m,
        cands: m.candidates.slice(0, m.maxInspect),
        next: 0,
        kept: [],
        pending: 0,
        tried: 0,
        responded: 0
      });
    }

    var deadline = (started || Date.now()) + SUBS_TOTAL_BUDGET;
    var active = 0, requests = 0, stopped = false, finished = false, gotResponse = false;

    function keptCount() {
      var n = 0;
      for (var i = 0; i < states.length; i++) n += states[i].kept.length;
      return n;
    }

    function pickState() {
      for (var i = 0; i < states.length; i++) {
        var s = states[i];
        if (s.next < s.cands.length && (s.kept.length + s.pending) < s.meta.keep) return s;
      }
      return null;
    }

    return new Promise(function (resolve) {
      function finishIfDone() {
        if (finished) return;
        if (active === 0 && (stopped || !pickState())) {
          finished = true;
          resolve();
        }
      }

      function launch() {
        if (finished) return;
        while (active < SUBS_HEAD_CONCURRENCY) {
          if (requests >= SUBS_MAX_HEAD_REQUESTS || Date.now() > deadline || keptCount() >= SUBS_MAX_COUNT) {
            stopped = true;
            break;
          }
          var st = pickState();
          if (!st) break;
          var file = st.cands[st.next++];
          st.pending++;
          active++;
          requests++;
          st.tried++;
          var subUrl = BASE_URL + "/api/subs/file/" + path + "/" + encodeURIComponent(String(file.id)) + ".vtt";
          headSubtitle(subUrl).then(function (state, f, res) {
            active--;
            state.pending = Math.max(0, state.pending - 1);
            if (res.responded) {
              gotResponse = true;
              state.responded++;
            }
            if (res.ok && state.kept.length < state.meta.keep && keptCount() < SUBS_MAX_COUNT) {
              state.kept.push(f);
            }
            launch();
            finishIfDone();
          }.bind(null, st, file));
        }
        finishIfDone();
      }
      launch();
    }).then(function () {
      var out = [];
      for (var i = 0; i < states.length && out.length < SUBS_MAX_COUNT; i++) {
        var st = states[i];
        var ranked = st.kept.slice().sort(subCompare);
        for (var j = 0; j < ranked.length && out.length < SUBS_MAX_COUNT; j++) {
          out.push(buildSubtitle(ranked[j], path));
        }
        // Bu dil icin yapilan HEAD isteklerinin hepsi zaman asimina ugradiysa
        // (ornek: yavas mobil baglanti) en iyi adayi dogrulanmamis olarak yine sun;
        // aksi halde Turkce/Ingilizce altyazi listede hic gorunmeyebilir.
        if (!ranked.length && st.kept.length === 0 && st.tried > 0 && st.responded === 0 && st.cands.length) {
          out.push(buildSubtitle(st.cands[0], path));
        }
      }
      // HEAD istekleri hic yanit vermediyse (ornek: HEAD desteklenmiyorsa veya
      // butce doldugu icin hic denenmediyse) dogrulanmamis ilk adaylari yine de sun.
      if (!out.length && !gotResponse) {
        for (var m = 0; m < metas.length && out.length < SUBS_MAX_COUNT; m++) {
          if (metas[m].candidates.length) out.push(buildSubtitle(metas[m].candidates[0], path));
        }
      }
      return out;
    });
  }

  function fetchTitleSubtitles(mediaType, tmdbId, season, episode, titleFn) {
    var path = subtitlePath(mediaType, tmdbId, season, episode);
    if (!path) return Promise.resolve([]);
    var started = Date.now();
    var listUrl = BASE_URL + "/api/subs/list/" + path;
    return fetchWithTimeout(listUrl, {
      headers: {
        "User-Agent": UA,
        "Accept": "application/json",
        "Referer": "https://dexter.pw/"
      }
    }, SUBS_LIST_TIMEOUT).then(function (res) {
      if (!res || !res.ok) {
        console.log("[Dexter] Subtitle list HTTP " + (res ? res.status : "?"));
        return null;
      }
      return res.json();
    }).then(function (json) {
      var files = json && Array.isArray(json.files) ? json.files : [];
      if (!files.length) return [];
      var titleP = Promise.resolve("");
      if (typeof titleFn === "function") {
        try { titleP = Promise.resolve(titleFn()).catch(function () { return ""; }); } catch (e) { titleP = Promise.resolve(""); }
        if (typeof setTimeout === "function") {
          titleP = Promise.race([titleP, new Promise(function (res) { setTimeout(function () { res(""); }, 2000); })]);
        }
      }
      return titleP.then(function (titleText) {
        return verifySubtitleCandidates(files, path, started, titleText);
      });
    }).catch(function (err) {
      console.log("[Dexter] Subtitle list error: " + (err && err.message ? err.message : err));
      return [];
    }).then(function (subs) {
      console.log("[Dexter] Subtitles attached: " + (subs ? subs.length : 0));
      return subs || [];
    });
  }

  function makeAbsoluteUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
    var value = rawUrl.trim();
    if (/^https?:\/\//i.test(value)) return value;
    if (value.indexOf("//") === 0) return "https:" + value;
    if (value.charAt(0) === "/") return BASE_URL + value;
    return BASE_URL + "/" + value;
  }

  function getServerId(url) {
    var m = String(url || "").match(/\/api\/s\/(\d+)\//);
    return m ? m[1] : null;
  }

  function fetchPassToken(serverId) {
    if (!serverId) return Promise.resolve(null);
    var ua = UA;
    var passUrl = BASE_URL + "/api/s/" + encodeURIComponent(serverId) + "/pass.js?c=__p731x3jjr83&_=" + Date.now();
    var g = (typeof globalThis !== "undefined") ? globalThis : this;
    var canPlayType = function (t) { };
    var makeElem = function (tag) {
      var t = String(tag || "").toLowerCase();
      return { nodeType: 1, tagName: (t === "video" ? "VIDEO" : (t === "div" ? "DIV" : t.toUpperCase())), childNodes: { length: 0 }, canPlayType: canPlayType };
    };
    var docElem = { nodeType: 1, nodeName: "HTML" };
    var document = { nodeType: 9, documentElement: docElem, createElement: makeElem, visibilityState: "visible", head: {}, body: {} };
    var navigator = { userAgent: ua };
    var location = { href: BASE_URL + "/", origin: BASE_URL, hostname: "dexter.pw", pathname: "/", protocol: "https:", search: "" };
    var win = { document: document, navigator: navigator, setTimeout: function () { }, self: null, location: location, top: null, parent: null, crypto: { getRandomValues: function (a) { for (var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a; } } };
    win.self = win; win.top = win; win.parent = win;
    try { Object.defineProperty(g, "window", { value: win, writable: true, configurable: true }); } catch (e) { g.window = win; }
    try { Object.defineProperty(g, "document", { value: document, writable: true, configurable: true }); } catch (e) { g.document = document; }
    try { Object.defineProperty(g, "navigator", { value: navigator, writable: true, configurable: true }); } catch (e) { /* read-only (Node); rely on existing */ }
    var captured = null;
    win.__p731x3jjr83 = function (tok) { captured = tok; };
    return fetchWithTimeout(passUrl, {
      headers: {
        "User-Agent": ua,
        "Accept": "*/*",
        "Referer": BASE_URL + "/"
      }
    }, REQUEST_TIMEOUT).then(function (res) {
      if (!res || !res.ok) return null;
      return res.text();
    }).then(function (code) {
      if (!code) return null;
      try {
        // eslint-disable-next-line no-eval
        eval(code);
      } catch (e) {
        console.log("[Dexter] pass.js eval error: " + (e && e.message ? e.message : e));
      }
      return captured;
    }).catch(function (err) {
      console.log("[Dexter] pass.js fetch error: " + (err && err.message ? err.message : err));
      return null;
    });
  }

  function resolveSubUrl(baseUrl, relativeUrl) {
    if (!relativeUrl) return null;
    relativeUrl = relativeUrl.trim();
    if (/^https?:\/\//i.test(relativeUrl)) return relativeUrl;
    if (relativeUrl.indexOf("//") === 0) return "https:" + relativeUrl;
    // Hermes/QuickJS ortaminda URL nesnesi olmayabilir; elle coz.
    if (relativeUrl.charAt(0) === "/") {
      var m = baseUrl.match(/^(https?:\/\/[^\/]+)/i);
      if (m) return m[1] + relativeUrl;
    }
    var lastSlash = baseUrl.lastIndexOf("/");
    if (lastSlash !== -1) return baseUrl.substring(0, lastSlash + 1) + relativeUrl;
    return relativeUrl;
  }

  function qualityFromHeight(height) {
    if (height >= 2160) return "4K";
    if (height >= 1440) return "1440p";
    if (height >= 1080) return "1080p";
    if (height >= 720) return "720p";
    if (height >= 480) return "480p";
    return height + "p";
  }

  function extractStreams(details, extraSubtitles) {
    if (!details || !Array.isArray(details.sources) || details.sources.length === 0) {
      return Promise.resolve([]);
    }
    var episode = details.episode && typeof details.episode === "object" ? details.episode : null;
    var show = details.show && typeof details.show === "object" ? details.show : null;
    var episodeTitle = episode && (episode.title || episode.name);
    var showTitle = show && (show.title || show.name);
    var title = (episodeTitle && showTitle) ? showTitle + " - " + episodeTitle : (episodeTitle || showTitle || details.title || "Video");

    var subtitles = [], seenSub = {};
    var rawSubs = details.subtitles || details.tracks || [];
    if (Array.isArray(rawSubs)) {
      rawSubs.forEach(function (sub) {
        if (sub && typeof sub.url === "string") {
          var subUrl = makeAbsoluteUrl(sub.url);
          var subLang = sub.lang || sub.language || sub.label || "und";
          if (subUrl && !seenSub[subUrl]) {
            seenSub[subUrl] = true;
            subtitles.push({
              url: subUrl,
              language: subLang,
              lang: subLang,
              name: sub.label || sub.name || subLang,
              headers: sub.headers
            });
          }
        }
      });
    }
    if (Array.isArray(extraSubtitles)) {
      extraSubtitles.forEach(function (sub) {
        if (!sub || typeof sub.url !== "string" || seenSub[sub.url]) return;
        seenSub[sub.url] = true;
        subtitles.push(sub);
      });
    }
    var subLangList = [];
    subtitles.forEach(function (s) {
      var l = s.language || s.lang;
      if (l && subLangList.indexOf(l) === -1) subLangList.push(l);
    });
    var subLangs = subLangList.slice(0, 6).join(",") + (subLangList.length > 6 ? ",+" + (subLangList.length - 6) : "");

    var streams = [];
    var chain = Promise.resolve();

    details.sources.forEach(function (source) {
      chain = chain.then(function () {
        if (!source || typeof source.url !== "string") return null;
        var kind = String(source.kind || "").toLowerCase();
        var rawUrl = source.url;
        // Embed oynaticilar (cinesrc/vidfast) korumali; dogrudan HLS'e cevrilemez, atlanir.
        if (kind === "embed" || kind === "player" || kind === "html") return null;

        var isHls = kind === "hls" || kind === "m3u8" || /\.m3u8(?:$|[?#])/i.test(rawUrl);
        var isDash = kind === "dash" || /\.mpd(?:$|[?#])/i.test(rawUrl);
        var isDirectLink = kind === "mp4" || /\.mp4(?:$|[?#])/i.test(rawUrl) || /\.(mp4|mkv|avi|mov|flv|webm)(?:$|[?#])/i.test(rawUrl);
        if (!isHls && !isDash && !isDirectLink) return null;

        var mainUrl = makeAbsoluteUrl(rawUrl);
        if (!mainUrl) return null;

        var serverLabel = source.label || "Server";
        var q0 = source.quality || "Auto";
        var rel = parseRelease(rawUrl + " " + serverLabel + " " + q0);
        var extra = detailLine([[rel.codec, rel.depth].filter(function (x) { return !!x; }).join(" "), [rel.hdr, rel.audio].filter(function (x) { return !!x; }).join(" ")]);
        var base = detailLine([serverLabel, extra, subLangs]);

        if (isDirectLink) {
          streams.push({
            name: "Dexter - " + serverLabel,
            title: title + "\n" + detailLine([q0, base]),
            url: mainUrl,
            quality: q0,
            isM3u8: false,
            provider: "dexter",
            type: "direct",
            headers: MEDIA_HEADERS,
            subtitles: subtitles
          });
          return null;
        }

        if (isDash) {
          streams.push({
            name: "Dexter - " + serverLabel + " (DASH)",
            title: title + "\n" + detailLine([q0, base]),
            url: mainUrl,
            quality: q0,
            isM3u8: false,
            provider: "dexter",
            type: "dash",
            headers: MEDIA_HEADERS,
            subtitles: subtitles
          });
          return null;
        }

        // HLS: Auto + per-variant (pass.js token required)
        var serverId = getServerId(mainUrl);
        return fetchPassToken(serverId).then(function (token) {
          var hlsUrl = mainUrl;
          if (token) {
            hlsUrl += (mainUrl.indexOf("?") >= 0 ? "&" : "?") + "g=" + encodeURIComponent(token);
          }
          streams.push({
            name: "Dexter - " + serverLabel + " (Auto)",
            title: title + "\n" + detailLine(["Auto", base]),
            url: hlsUrl,
            quality: "Auto",
            isM3u8: true,
            provider: "dexter",
            type: "hls",
            headers: MEDIA_HEADERS,
            subtitles: subtitles
          });

          return fetchWithTimeout(hlsUrl, {
            headers: {
              "User-Agent": UA,
              "Referer": "https://dexter.pw/",
              "Accept": "*/*"
            }
          }, M3U8_TIMEOUT).then(function (res) {
            if (!res || !res.ok) return null;
            return res.text();
          }).then(function (text) {
            if (!text) return null;
            var lines = text.split(/\r?\n/);
            var parsed = {};
            for (var j = 0; j < lines.length; j++) {
              var line = lines[j].trim();
              if (line.indexOf("#EXT-X-STREAM-INF") !== 0) continue;
              var label = "SD";
              var bw = 0;
              var rm = line.match(/RESOLUTION=\d+x(\d+)/i);
              if (rm) label = qualityFromHeight(parseInt(rm[1], 10));
              var bm = line.match(/BANDWIDTH=(\d+)/i);
              if (bm) bw = parseInt(bm[1], 10);
              var k = j + 1;
              while (k < lines.length && (lines[k].trim() === "" || lines[k].trim().charAt(0) === "#")) k++;
              if (k >= lines.length) continue;
              var subUrl = resolveSubUrl(hlsUrl, lines[k].trim());
              if (subUrl && (!parsed[label] || bw > parsed[label].bandwidth)) {
                parsed[label] = { url: subUrl, bandwidth: bw };
              }
            }
            Object.keys(parsed).forEach(function (ql) {
              streams.push({
                name: "Dexter - " + ql,
                title: title + "\n" + detailLine([ql, base]),
                url: parsed[ql].url,
                quality: ql,
                isM3u8: true,
                provider: "dexter",
                type: "hls",
                headers: MEDIA_HEADERS,
                subtitles: subtitles
              });
            });
            return null;
          }).catch(function (err) {
            console.log("[Dexter] M3U8 parse hatasi: " + (err && err.message ? err.message : err));
            return null;
          });
        });
      });
    });

    return chain.then(function () {
      console.log("[Dexter] Found " + streams.length + " streams");
      return qSort(streams);
    });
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
    console.log("[Dexter] Fetching " + mediaType + " " + tmdbId + (season ? " S" + season + (episode ? "E" + episode : "") : ""));
    var detailsPromise = fetchDetails(tmdbId, mediaType, season, episode);
    var subsPromise = fetchTitleSubtitles(mediaType, tmdbId, season, episode, function () {
      return detailsPromise.then(function (d) {
        if (!d) return "";
        var show = d.show && typeof d.show === "object" ? d.show : null;
        return (show && (show.title || show.name)) || d.title || "";
      }, function () { return ""; });
    });
    return detailsPromise.then(function (details) {
      if (!details || details.playable === false || !Array.isArray(details.sources) || details.sources.length === 0) {
        console.log("[Dexter] No sources available");
        return [];
      }
      return subsPromise.then(function (subs) {
        return extractStreams(details, subs);
      });
    }).catch(function (err) {
      console.log("[Dexter] getStreams error: " + err.message);
      return [];
    });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { getStreams: getStreams };
  } else {
    this.getStreams = getStreams;
  }
})();
