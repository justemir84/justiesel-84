(function () {
  "use strict";

  var SITE = "https://vidbolt.xyz";
  var RESOLVE = SITE + "/api/resolve";
  var REF = SITE + "/";
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";
  var TMDB_KEY = "90b2cae8d7161e8ba0f3836240d7d352";
  var TIMEOUT = 12000;
  var MAX_STREAMS = 12;
  var PREFERS = ["quantum", "vega", "callisto", "orion", "luna", "dracula", "stray"];
  // Bu dillerdeki kaynaklar listede gosterilmez (kucuk harf; " sub" eki yok sayilir).
  // Bos dizi = filtre yok.
  var HIDE_LANGS = ["tamil", "hindi", "arabic", "kannada", "malayalam", "indonesian", "indonesia", "portuguese", "portugues", "português", "kurdish", "kurd", "telugu", "russian", "русский", "rus"];

  var HAS_TIMER = typeof setTimeout !== "undefined";

  function fetchTimeout(url, options, timeout) {
    if (!HAS_TIMER) return Promise.resolve().then(function () { return fetch(url, options || {}); });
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

  // Resmi player sayfasi yolu: /movie/{id} veya /tv/{id}/{season}/{episode}.
  function playerPath(isTv, tmdbId, s, e) {
    return isTv ? "/tv/" + tmdbId + "/" + s + "/" + e : "/movie/" + tmdbId;
  }

  // Player sayfasindaki kisa omurlu __vbTok degerini cek. Sayfa yalniz
  // iframe/same-origin baglaminda (Sec-Fetch-Dest: iframe) 200 doner;
  // dogrudan gezinmede site 404 dondurur. Basarisizsa "" doner (tokensiz dene).
  function fetchToken(isTv, tmdbId, s, e) {
    return fetchTimeout(SITE + playerPath(isTv, tmdbId, s, e), {
      headers: {
        "User-Agent": UA, Referer: REF,
        "Sec-Fetch-Dest": "iframe", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "same-origin"
      }
    }).then(function (r) { return r.ok ? r.text() : ""; }, function () { return ""; }).then(function (txt) {
      var m = String(txt || "").match(/__vbTok="([^"]+)"/);
      return m ? m[1] : "";
    }, function () { return ""; });
  }

  function resolve(qs, tok) {
    var headers = {
      "User-Agent": UA, Accept: "application/json", Referer: REF,
      "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "same-origin"
    };
    if (tok) headers["x-vb-token"] = tok;
    return fetchTimeout(RESOLVE + "?" + qs, { headers: headers })
      .then(function (r) { return r.ok ? r.json() : null; }, function () { return null; });
  }

  function sourcesOf(j) {
    var out = [];
    var seen = {};
    (((j || {}).stream || {}).sources || []).forEach(function (x) {
      if (!x || !x.url) return;
      if (seen[x.url]) return;
      seen[x.url] = true;
      out.push(x);
    });
    return out;
  }

  // Inline HLS master'dan ses/altyazi adlarini cikar (orion kaynaklari).
  function mediaInfoFromMaster(txt) {
    var out = { audio: [], subs: [] };
    if (!txt) return out;
    var re = /#EXT-X-MEDIA:TYPE=(AUDIO|SUBTITLES)([^\n]*)/g;
    var m;
    while ((m = re.exec(txt)) !== null) {
      var nm = m[2].match(/NAME="([^"]+)"/);
      if (!nm) continue;
      var arr = m[1] === "AUDIO" ? out.audio : out.subs;
      var clean = cleanLang(nm[1]);
      if (clean && arr.indexOf(clean) === -1) arr.push(clean);
    }
    return out;
  }

  function isEnglish(s) {
    return /english|original/i.test(String(s || ""));
  }

  function cleanLang(l) {
    return String(l || "").replace(/^\s*\d+[\.\)]\s*/, "").trim();
  }

  function baseLang(l) {
    return cleanLang(l).toLowerCase().replace(/\s+sub$/, "").trim();
  }

  function isHiddenLang(l) {
    var b = baseLang(l);
    if (!b) return false;
    for (var i = 0; i < HIDE_LANGS.length; i++) {
      var h = HIDE_LANGS[i];
      if (b === h) return true;
      if (b.length >= 4 && h.indexOf(b) !== -1) return true;
      if (h.length >= 4 && b.indexOf(h) !== -1) return true;
    }
    return false;
  }

  function englishRank(en) {
    if (isEnglish(en.lang)) return 0;
    if (en.lang === "Multi" && (en.audio || []).some(function (a) { return isEnglish(a); })) return 0;
    return 1;
  }

  function isTurkishName(s) {
    return /turkish|t[üu]rk[çc]e|\btur\b|\btr\b/i.test(String(s || ""));
  }

  /* Turkish dub present: in the HLS audio track names or the source language.
     Drives the "TR Dublaj" badge in the stream name (the ses: list in the
     title alone is easy to miss). */
  function hasTurkishDub(en) {
    if (isTurkishName(en.lang)) return true;
    return (en.audio || []).some(function (a) { return isTurkishName(a); });
  }

  /* Auto kaynaklarin gercek tavan cozunurlugu: payload'daki qualities dizisi
     ve inline master'daki RESOLUTION degerlerinden en yuksegini alir.
     Etiket canonical yazilir (2160p/1440p/1080p/720p/480p). */
  function resHeightFromLabel(v) {
    var s = String(v || "").toLowerCase();
    if (/2160|4k|uhd/.test(s)) return 2160;
    if (/1440|2k/.test(s)) return 1440;
    if (/1080|fhd/.test(s)) return 1080;
    if (/720/.test(s)) return 720;
    if (/480/.test(s)) return 480;
    if (/360/.test(s)) return 360;
    return 0;
  }
  function maxResolutionLabel(src) {
    var best = 0, m, i;
    var re = /RESOLUTION=\d+x(\d+)/g;
    var master = String((src && src.master) || "");
    while ((m = re.exec(master)) !== null) {
      var h = Number(m[1]) || 0;
      if (h > best) best = h;
    }
    var qs = (src && src.qualities) || [];
    for (i = 0; i < qs.length; i++) {
      var hh = resHeightFromLabel(qs[i]);
      if (hh > best) best = hh;
    }
    if (!best) return "";
    if (best >= 2000) return "2160p";
    if (best >= 1350) return "1440p";
    if (best >= 1000) return "1080p";
    if (best >= 700) return "720p";
    if (best >= 400) return "480p";
    return best + "p";
  }
  function effRankOf(en) {
    if (/^auto$/i.test(String(en.q || "")) && en.maxRes) return qRank(en.maxRes);
    return qRank(en.q);
  }

  function tmdbLookup(tmdbId, isTv) {
    var path = isTv ? "/tv/" : "/movie/";
    return fetchTimeout("https://api.themoviedb.org/3" + path + tmdbId + "?api_key=" + TMDB_KEY + "&language=en-US", {
      headers: { "User-Agent": UA, Accept: "application/json" }
    }).then(function (r) { return r.ok ? r.json() : null; }, function () { return null; });
  }

  function getStreams(tmdbId, mediaType, season, episode) {
    var tag = "[vidbolt]";
    var mt = String(mediaType || "").toLowerCase().trim();
    var isTv = mt === "tv" || mt === "series" || mt === "show" || mt === "other";
    /* season/episode 0 are real values (specials); only missing/invalid -> 1 */
    var s = (season === null || typeof season === "undefined" || season === "") ? 1 : Number(season);
    var e = (episode === null || typeof episode === "undefined" || episode === "") ? 1 : Number(episode);
    if (isNaN(s) || s < 0) s = 1;
    if (isNaN(e) || e < 0) e = 1;
    var qs = "type=" + (isTv ? "tv" : "movie") + "&id=" + tmdbId + (isTv ? "&season=" + s + "&episode=" + e : "");
    var display = "";

    // Once player sayfasindan taze token alinir (TMDB lookup paralel gider);
    // varsayilan resolve + tum prefer sunuculari ayni token'la paralel denenir.
    var tmdbP = tmdbLookup(tmdbId, isTv);

    return fetchToken(isTv, tmdbId, s, e).then(function (tok) {
      var tasks = [resolve(qs, tok)].concat(PREFERS.map(function (p) { return resolve(qs + "&prefer=" + p, tok); }));
      tasks.push(tmdbP);
      return pAll(tasks).then(function (res) { res._vidboltTok = tok; return res; });
    }).then(function handleResults(results) {
      var info = (results[results.length - 1] && results[results.length - 1].ok) ? results[results.length - 1].v : null;
      if (info) {
        display = info.title || info.name || "";
        var y = String(info.release_date || info.first_air_date || "").slice(0, 4);
        if (display && y) display += " (" + y + ")";
      }
      if (!display) display = "TMDB " + tmdbId;
      if (isTv) display += " S" + (s < 10 ? "0" + s : s) + "E" + (e < 10 ? "0" + e : e);

      var collected = [];
      var seen = {};
      // Son eleman tmdb sonucu; digerleri resolve sonuclari.
      for (var i = 0; i < results.length - 1; i++) {
        var r = results[i];
        if (!r || !r.ok) continue;
        var j = r.v;
        var fs = sourcesOf(j);
        var srv = ((j || {}).stream || {}).server || (i === 0 ? "" : PREFERS[i - 1]);
        if (!srv) srv = i === 0 ? "orion" : PREFERS[i - 1];
        fs.forEach(function (x) {
          if (!x || !x.url || seen[x.url]) return;
          seen[x.url] = true;
          x._server = srv;
          collected.push(x);
        });
      }

      /* Paralel istekler bazen 429'a takilir: Orion/Stray ilk turda hic
         gelmediyse bir kez sirayla yeniden dene (ikinci gecis tek seferlik). */
      if (!results._vidboltRetried) {
        var missingSrv = ["orion", "stray"].filter(function (srv) {
          return !collected.some(function (x) {
            return String(x._server || "").toLowerCase() === srv;
          });
        });
        if (missingSrv.length) {
          results._vidboltRetried = true;
          console.log(tag + " Eksik sunucular tek tek tekrar deneniyor: " + missingSrv.join(","));
          return missingSrv.reduce(function (chain, srv) {
            return chain.then(function () {
              return resolve(qs + "&prefer=" + srv, results._vidboltTok || "").then(function (v) {
                if (v && v.stream && !v.stream.server) v.stream.server = srv;
                results.splice(results.length - 1, 0, { ok: !!v, v: v });
                return true;
              }, function () {
                results.splice(results.length - 1, 0, { ok: false, v: null });
                return true;
              });
            });
          }, Promise.resolve()).then(function () { return handleResults(results); });
        }
      }

      if (!collected.length) return [];

      var entries = collected.map(function (x, i) {
        var q = String(x.quality || x.name || "").trim() || "Auto";
        var kind = String(x.kind || "hls").toLowerCase();
        var lang = String(x.language || "").trim();
        var mi = mediaInfoFromMaster(x.master || "");
        if (!lang && mi.audio.length === 1) lang = mi.audio[0];
        if (!lang && mi.audio.length > 1) lang = "Multi";
        return { x: x, i: i, q: q, kind: kind, lang: lang, audio: mi.audio, subs: mi.subs, server: x._server, maxRes: maxResolutionLabel(x) };
      });

      // Gizlenecek diller: tek dilli linklerden HIDE_LANGS listesindekileri cikar.
      // Cok sesli master'lar korunur (icinde baska diller de var).
      var visibleEntries = entries.filter(function (en) {
        return (en.audio && en.audio.length > 1) || !isHiddenLang(en.lang);
      });
      entries = visibleEntries;

      // Sadece 1080p ve ustu (Auto korunur; 480/720 elenir). Tum kaynaklar
      // dusuk kaliteliyse hic yok yerine en iyileri gosterilir.
      var highEntries = entries.filter(function (en) {
        if (qRank(en.q) >= 3) return true;
        /* Auto: tavan cozunurluk biliniyorsa ona gore degerlendir */
        if (/^auto$/i.test(String(en.q || ""))) return !en.maxRes || qRank(en.maxRes) >= 3;
        return false;
      });
      if (highEntries.length) entries = highEntries;

      // Orijinal/Ingilizce kaynak kosulsuz ilk sirada (kaliteden bagimsiz);
      // sonra kalite, sonra kaynak sirasi. Ilk satir her zaman orijinal olsun.
      function entryCmp(a, b) {
        var ea = englishRank(a);
        var eb = englishRank(b);
        if (ea !== eb) return ea - eb;
        var d = effRankOf(b) - effRankOf(a);
        if (d) return d;
        return a.i - b.i;
      }
      entries.sort(entryCmp);

      /* Orion her zaman listede olmali (coklu ses/dublaj icerigi orada) ve
         Stray de 4K icin garanti slot almali: ikisi de yoksa MAX_STREAMS
         kesimi/dupe kaynaklar bunlari disarida birakabiliyordu. */
      function bestForServer(srv, byQuality) {
        var pool = entries.filter(function (en) {
          return String(en.server || "").toLowerCase() === srv;
        });
        if (!pool.length) return null;
        pool.sort(byQuality ? function (a, b) {
          var d = effRankOf(b) - effRankOf(a);
          if (d) return d;
          return a.i - b.i;
        } : entryCmp);
        return pool[0];
      }
      var picked = [];
      [bestForServer("orion", false), bestForServer("stray", true)].forEach(function (en) {
        if (en && picked.indexOf(en) === -1) picked.push(en);
      });
      for (var pi = 0; pi < entries.length && picked.length < MAX_STREAMS; pi++) {
        if (picked.indexOf(entries[pi]) === -1) picked.push(entries[pi]);
      }
      picked.sort(entryCmp);

      var seenNames = {};
      var out = picked.map(function (en) {
        var label = /^auto$/i.test(String(en.q || ""))
          ? "Auto" + (en.maxRes ? " (" + en.maxRes + ")" : "")
          : en.q;
        var srvName = en.server ? (en.server.charAt(0).toUpperCase() + en.server.slice(1)) : "";
        var trDub = hasTurkishDub(en);
        var name = "VidBolt - " + (srvName ? srvName + " " : "") + (en.lang ? en.lang + " " : "") +
          (trDub ? "TR Dublaj " : "") + label;
        if (seenNames[name]) { seenNames[name]++; name = name + " (" + seenNames[name] + ")"; }
        else seenNames[name] = 1;
        var dispAudio = (en.audio || []).filter(function (a) { return !isHiddenLang(a); });
        var dispSubs = (en.subs || []).filter(function (s) { return !isHiddenLang(s); });
        var meta = [];
        if (trDub) meta.push("Türkçe dublaj var");
        if (dispAudio.length > 1) meta.push("ses: " + dispAudio.join(", "));
        else if (dispAudio.length === 1 && en.lang !== dispAudio[0]) meta.push("ses: " + dispAudio.join(", "));
        if (dispSubs.length) meta.push("altyazi: " + dispSubs.join(", "));
        return {
          name: name,
          title: display + "\n" + label + (en.lang ? " " + en.lang : "") +
            " [" + (en.kind === "mp4" ? "MP4" : "HLS") + (en.server ? " · " + en.server : "") + "]" +
            (meta.length ? " | " + meta.join(" | ") : ""),
          url: en.x.url,
          quality: en.q,
          isM3u8: en.kind !== "mp4",
          type: en.kind === "mp4" ? "mp4" : "hls",
          headers: { Referer: REF, "User-Agent": UA },
          subtitles: [],
          provider: "vidbolt"
        };
      });
      console.log(tag + " Found " + out.length + " streams");
      return out;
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
