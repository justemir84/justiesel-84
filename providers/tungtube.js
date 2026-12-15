/**
 * tungtube - TungTube provider for Nuvio (media.tung.download)
 * Flow: TMDB -> /api/streams (indexer + cache list) -> /api/play -> direct MP4/MKV
 *       on v.tung.download, plus /api/title (IMDb id) -> /api/subs/search -> VTT.
 *
 * Site behaviour: /api/play serves an item directly when it is in the server's
 * prepared set, otherwise it races the prepared files of that title and can answer
 * with a lower quality than the one requested (`raced` in the response). So the
 * returned file name is checked: a 4K request that comes back 1080p is kept only as
 * a fallback and other candidates are tried until the budget runs out.
 * Season packs can answer with the previous episode's file, so the name is checked
 * against the requested SxxExx and asked again until it matches.
 *
 * Hermes-safe: Promise chains only, no async/await, no generators, no deps.
 */
(function () {
  "use strict";

  var BASE = "https://media.tung.download";
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";
  var TIMEOUT = 12000;
  var STREAMS_TIMEOUT = 12000;
  var PLAY_TIMEOUT = 20000;      // /api/play can hold the request ~20 s while starting playback
  var PLAY_DEADLINE = 34000;     // stop trying candidates this long after start
  var CANDIDATE_WAIT = 25000;    // max time spent on one candidate (leaves room to try another)
  var POLL_DELAY = 1800;
  var MAX_ATTEMPTS = 6;          // cached items to try when a play answer is bad/lower quality
  var MAX_MISMATCH = 3;          // extra /api/play calls when it answers another episode
  var MAX_SUBS = 14;
  var HARD_BUDGET = 55000;       // Nuvio kills a scraper at 60 s; keep it below
  var SUB_TIMEOUT = 7000;
  var VERIFY_TIMEOUT = 6000;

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

  function wait(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function getJson(url, timeout) {
    return fetchTimeout(url, {
      headers: { "User-Agent": UA, Accept: "application/json", Referer: BASE + "/" },
      cache: "no-store"
    }, timeout).then(function (r) {
      return r.ok ? r.json() : null;
    }, function () { return null; }).catch(function () { return null; });
  }

  function postJson(url, body, timeout) {
    return fetchTimeout(url, {
      method: "POST",
      headers: {
        "User-Agent": UA,
        "Content-Type": "application/json",
        Accept: "application/json",
        Referer: BASE + "/",
        Origin: BASE
      },
      body: JSON.stringify(body)
    }, timeout).then(function (r) {
      var parsed = r.json().then(function (j) { return j; }, function () { return null; });
      return parsed.then(function (j) {
        if (!j || typeof j !== "object") return null;
        if (!r.ok && j.detail) {
          var msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
          return { state: "error", message: msg };
        }
        return j;
      });
    }, function () { return null; }).catch(function () { return null; });
  }

  function qFromText(value) {
    var s = String(value || "").toLowerCase();
    if (!s) return "";
    if (/2160|\b4k\b|uhd/.test(s)) return "4K";
    if (/1440|\b2k\b/.test(s)) return "1440p";
    if (/1080|fullhd|fhd/.test(s)) return "1080p";
    if (/720|\bhd\b/.test(s)) return "720p";
    if (/480|\bsd\b/.test(s)) return "480p";
    return "";
  }

  function qRank(q) {
    q = String(q || "").toLowerCase();
    if (/2160|4k|uhd/.test(q)) return 5;
    if (/1440/.test(q)) return 4;
    if (/1080/.test(q)) return 3;
    if (/720/.test(q)) return 2;
    if (/480/.test(q)) return 1;
    return 0;
  }

  function fmtSize(b) {
    b = Number(b) || 0;
    if (b >= 1073741824) return (b / 1073741824).toFixed(2) + " GB";
    if (b >= 1048576) return (b / 1048576).toFixed(1) + " MB";
    if (b > 0) return Math.round(b / 1024) + " KB";
    return "";
  }

  function isTvType(mediaType) {
    return String(mediaType || "").toLowerCase() === "tv" ||
      String(mediaType || "").toLowerCase() === "series" ||
      String(mediaType || "").toLowerCase() === "show";
  }

  function pad2(n) { n = Number(n) || 1; return n < 10 ? "0" + n : String(n); }

  function displayName(info, ctx) {
    var out = (info && info.title) || ("TMDB " + ctx.tmdbId);
    if (info && info.year) out += " (" + info.year + ")";
    if (ctx.isTv) out += " S" + pad2(ctx.season) + "E" + pad2(ctx.episode);
    return out;
  }

  /* Cached/owned items only: they are the ones /api/play can answer in seconds.
     Best quality first (4K before 1080p), then prepared/browser/score, because
     /api/play may race and hand back a lower quality than the item asked for. */
  function pickCandidates(items) {
    var list = (items || []).filter(function (x) {
      return x && x.info_hash && x.magnet && (x.cached === true || x.owned === true);
    });
    list.sort(function (a, b) {
      var d = qRank(qFromText(b.quality) || qFromText(b.title)) -
        qRank(qFromText(a.quality) || qFromText(a.title));
      if (d) return d;
      d = (b.owned ? 1 : 0) - (a.owned ? 1 : 0);
      if (d) return d;
      d = (b.browser ? 1 : 0) - (a.browser ? 1 : 0);
      if (d) return d;
      d = (Number(b.score) || 0) - (Number(a.score) || 0);
      if (d) return d;
      return (Number(b.seeders) || 0) - (Number(a.seeders) || 0);
    });
    return list;
  }

  /* Season packs are addressed by season/episode, and the server occasionally
     hands back the file it prepared for the previous episode. Accept only files
     whose name carries the requested SxxExx (or 1x02); unknown naming passes. */
  function matchesEpisode(file, ctx) {
    if (!ctx || !ctx.isTv) return true;
    var s = String(file || "");
    var m = s.match(/\bs(\d{1,2})[\s._-]*e(\d{1,3})\b/i);
    if (m) return Number(m[1]) === ctx.season && Number(m[2]) === ctx.episode;
    m = s.match(/\b(\d{1,2})x(\d{2,3})\b/i);
    if (m) return Number(m[1]) === ctx.season && Number(m[2]) === ctx.episode;
    m = s.match(/(?:^|[\s._-])e(?:p|pisode)?[\s._-]*(\d{1,3})\b/i);
    if (m) return Number(m[1]) === ctx.episode;
    m = s.match(/\bseason[\s._-]*(\d{1,2})\b/i);
    if (m && Number(m[1]) !== ctx.season) return false;
    return true;
  }

  /* /api/play: ready -> link; preparing -> poll; queued/slow -> poll as well. */
  function playOnce(item, ctx, deadline, tries) {
    tries = tries || 0;
    var body = {
      info_hash: item.info_hash,
      magnet: item.magnet,
      label: item.title || "",
      direct: true,
      tmdb: ctx.tmdbId,
      media: ctx.isTv ? "tv" : "movie",
      hevc: 1
    };
    if (ctx.isTv) { body.season = ctx.season; body.episode = ctx.episode; }
    var left = deadline - Date.now();
    var timeout = Math.max(1500, Math.min(PLAY_TIMEOUT, left));
    return postJson(BASE + "/api/play", body, timeout).then(function (r) {
      if (!r) return null;
      if (r.state === "ready" && r.url) {
        /* Season-pack torrents can answer with a stale file of another episode
           (same torrent_id, previous jump). One more call converges. */
        if (matchesEpisode(r.file, ctx)) return r;
        console.log(ctx.tag + " Wrong episode file (" + r.file + "), retrying");
        if (Date.now() < deadline && tries < MAX_MISMATCH) {
          return wait(POLL_DELAY).then(function () { return playOnce(item, ctx, deadline, tries + 1); });
        }
        return null;
      }
      if (r.state === "preparing" && Date.now() < deadline) {
        console.log(ctx.tag + " preparing " + (r.progress || 0) + "%" +
          (r.status ? " (" + r.status + ")" : ""));
        return wait(POLL_DELAY).then(function () { return playOnce(item, ctx, deadline, tries); });
      }
      if (r.state === "error") console.log(ctx.tag + " play error: " + (r.message || "unknown"));
      return null;
    });
  }

  function resolve(item, ctx, deadline) {
    return playOnce(item, ctx, deadline).then(function (res) {
      return res;
    }, function () { return null; });
  }

  /* The file the server actually serves is what counts: a raced answer can be a
     different (lower) quality than the candidate that was asked for. */
  function qualityVerdict(item, res) {
    var want = qRank(qFromText(item && item.quality) || qFromText(item && item.title));
    var got = qRank(qFromText(res && res.file));
    if (!want || !got || got >= want) return "ok";
    return "low";
  }

  function tryCandidates(list, ctx, deadline) {
    var n = Math.min(list.length, MAX_ATTEMPTS);
    var idx = 0, fallback = null;
    function step() {
      if (idx >= n || Date.now() > deadline) {
        if (fallback) console.log(ctx.tag + " Falling back to lower quality: " + fallback.res.file);
        return Promise.resolve(fallback);
      }
      var item = list[idx++];
      var candDeadline = Math.min(deadline, Date.now() + CANDIDATE_WAIT);
      return resolve(item, ctx, candDeadline).then(function (res) {
        if (!res) return step();
        if (qualityVerdict(item, res) === "ok") return { res: res, item: item };
        var rank = qRank(qFromText(res.file));
        console.log(ctx.tag + " Asked " + (item.quality || "?") + " but got " +
          (qFromText(res.file) || "lower") + " (" + res.file + "), trying next");
        if (!fallback || rank > fallback.rank) fallback = { res: res, item: item, rank: rank };
        return step();
      });
    }
    return step();
  }

  var LANG_BY_NAME = {
    english: "English", turkish: "Turkish", spanish: "Spanish", french: "French",
    german: "German", italian: "Italian", portuguese: "Portuguese", russian: "Russian",
    arabic: "Arabic", hindi: "Hindi", japanese: "Japanese", korean: "Korean",
    chinese: "Chinese", dutch: "Dutch", polish: "Polish", swedish: "Swedish",
    danish: "Danish", finnish: "Finnish", norwegian: "Norwegian", czech: "Czech",
    greek: "Greek", hebrew: "Hebrew", indonesian: "Indonesian", thai: "Thai",
    vietnamese: "Vietnamese", romanian: "Romanian", hungarian: "Hungarian",
    ukrainian: "Ukrainian", persian: "Persian", farsi: "Persian"
  };

  function langFromName(name) {
    var s = String(name || "").toLowerCase();
    var keys = Object.keys(LANG_BY_NAME), i;
    for (i = 0; i < keys.length; i++) {
      if (s.indexOf(keys[i]) !== -1) return LANG_BY_NAME[keys[i]];
    }
    if (/(^|[^a-z])(tr|tur)([^a-z]|$)/.test(s)) return "Turkish";
    if (/(^|[^a-z])(en|eng)([^a-z]|$)/.test(s)) return "English";
    return "Unknown";
  }

  function isSeasonPackSub(name, isTv) {
    if (!isTv) return false;
    var s = String(name || "");
    return /season\s*\d|\bcomplete\b|\bs\d{1,2}\s*complete\b|\bfull\s*season\b/i.test(s);
  }

  function buildSubs(torrentSubs, torrentId, searchSubs, opts) {
    opts = opts || {};
    var out = [], seen = {}, seenName = {}, perLang = {};
    function push(url, lang, name, dedupeName) {
      if (!url || seen[url]) return;
      var key = dedupeName
        ? String(name || "").toLowerCase().replace(/\.(srt|vtt|ass|ssa|sub|idx|txt)$/, "").replace(/[^a-z0-9]+/g, "")
        : "";
      if (key && seenName[key]) return;
      if (key) seenName[key] = true;
      seen[url] = true;
      out.push({ url: url, language: lang || "Unknown", name: name || "" });
    }
    (torrentSubs || []).forEach(function (s) {
      if (!s || s.id == null || !torrentId) return;
      push(BASE + "/api/subtitle/" + encodeURIComponent(torrentId) + "/" + encodeURIComponent(s.id),
        langFromName(s.name), s.name);
    });
    (searchSubs || []).forEach(function (s) {
      if (!s || !s.id) return;
      // season-pack subtitle files fail on the site's proxy for single episodes
      if (isSeasonPackSub(s.name, opts.isTv)) return;
      var lang = s.lang || "Unknown";
      var cap = lang === "English" ? 3 : 2;
      if ((perLang[lang] || 0) >= cap) return;
      perLang[lang] = (perLang[lang] || 0) + 1;
      push(BASE + "/api/subs/get/" + encodeURIComponent(s.id), lang, s.name, true);
    });
    out.sort(function (a, b) {
      var ae = a.language === "English" ? 0 : 1;
      var be = b.language === "English" ? 0 : 1;
      return ae - be;
    });
    return out.slice(0, MAX_SUBS);
  }

  function searchSubs(imdbId, ctx, fileName, timeout) {
    if (!imdbId) return Promise.resolve([]);
    var q = "imdb=" + encodeURIComponent(imdbId);
    if (ctx.isTv) q += "&season=" + ctx.season + "&episode=" + ctx.episode;
    if (fileName) q += "&release=" + encodeURIComponent(fileName);
    return getJson(BASE + "/api/subs/search?" + q, timeout || SUB_TIMEOUT).then(function (j) {
      return Array.isArray(j) ? j : [];
    });
  }

  /* The site's subtitle proxy answers 502 for some files (multi-episode or
     rar-only entries). The frontend only fetches the chosen track, so a dead
     link stays invisible there - here every option is checked once so the
     player never shows a subtitle that can't load. */
  function probeSub(sub, timeout) {
    return fetchTimeout(sub.url, {
      headers: { "User-Agent": UA, Accept: "text/vtt,text/plain,*/*" },
      cache: "no-store"
    }, timeout).then(function (r) {
      if (!r.ok) return null;
      return r.text().then(function (t) {
        return t && t.indexOf("WEBVTT") !== -1 ? sub : null;
      }, function () { return null; });
    }, function () { return null; }).catch(function () { return null; });
  }

  function verifySubs(subs, probe, concurrency, deadline) {
    subs = subs || [];
    probe = probe || probeSub;
    concurrency = concurrency || 5;
    return new Promise(function (resolve) {
      if (!subs.length) return resolve([]);
      var results = new Array(subs.length);
      var next = 0, active = 0, done = 0, finished = false, timer = null;
      function finish() {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        resolve(results.filter(function (x) { return !!x; }));
      }
      if (deadline) {
        timer = setTimeout(finish, Math.max(500, deadline - Date.now()));
      }
      function launch() {
        while (!finished && active < concurrency && next < subs.length) {
          (function (idx) {
            active++;
            probe(subs[idx], 6000).then(function (ok) {
              results[idx] = ok || null;
            }, function () {
              results[idx] = null;
            }).then(function () {
              active--;
              done++;
              if (done === subs.length) finish();
              else launch();
            });
          })(next++);
        }
      }
      launch();
    });
  }

  /* Streams carry quality/codec/source/audio/size, but no bitrate and no
     structured HDR/DV/Atmos flag - those only appear in the torrent name.
     /api/play can hand back a file from a different torrent than the candidate,
     so codec/source/audio are read from the actual file name first.
     Bitrate is the average of the real file: size from /api/play / runtime from
     /api/title (movie) or /api/season (episode). */
  function codecFromText(text) {
    var s = String(text || "");
    if (/\b(x265|hevc|h\.?265)\b/i.test(s)) return "H.265";
    if (/\b(x264|avc|h\.?264)\b/i.test(s)) return "H.264";
    if (/\bvp9\b/i.test(s)) return "VP9";
    if (/\bav1\b/i.test(s)) return "AV1";
    return "";
  }

  function pickCodec(item, file) {
    var fromFile = codecFromText(file);
    if (fromFile) return fromFile;
    var c = String((item && item.codec) || "").trim();
    if (c) return c;
    return codecFromText(item && item.title);
  }

  function detectHdr(text) {
    var s = String(text || "");
    if (/dolby[\s._-]*vision|\bdovi\b|\bdv\b/i.test(s)) return "DV";
    if (/hdr10(?:plus|\+)|\bhdr10p\b/i.test(s)) return "HDR10+";
    if (/\bhdr10\b/i.test(s)) return "HDR10";
    if (/\bhdr\b/i.test(s)) return "HDR";
    return "";
  }

  function channelsOf(text) {
    var m = String(text || "").match(/(?:^|[^0-9])([257])\.1(?:[^0-9]|$)/);
    return m ? m[1] + ".1" : "";
  }

  function audioTokens(text) {
    var s = String(text || "");
    var out = [];
    if (/atmos/i.test(s)) out.push("Atmos");
    if (/truehd/i.test(s)) out.push("TrueHD");
    if (/dts[\s._-]?hd/i.test(s)) out.push("DTS-HD");
    else if (/\bdts(?![a-z])/i.test(s)) out.push("DTS");
    if (/\b(ddp|eac3|dd\+|dolby[\s._-]*digital[\s._-]*plus)(?![a-z])/i.test(s)) out.push("DDP");
    else if (/\b(ac3|dd5|dolby[\s._-]*digital)(?![a-z])/i.test(s)) out.push("AC3");
    if (/\baac(?![a-z])/i.test(s)) out.push("AAC");
    if (/\bflac(?![a-z])/i.test(s)) out.push("FLAC");
    if (/\bopus(?![a-z])/i.test(s)) out.push("Opus");
    return out;
  }

  function audioLabel(item, file) {
    var fromFile = audioTokens(file);
    var toks = fromFile.length ? fromFile : audioTokens(item && item.title);
    var a = String((item && item.audio) || "").trim();
    if (!fromFile.length) {
      audioTokens(a).forEach(function (t) {
        if (toks.indexOf(t) === -1) toks.push(t);
      });
    }
    if (!toks.length) return a;
    var ch = (fromFile.length ? channelsOf(file) : "") || channelsOf(a) ||
      channelsOf(file) || channelsOf(item && item.title);
    var joined = toks.join(" ");
    if (ch && joined.indexOf(ch) === -1) joined += " " + ch;
    if (/\b10[\s._-]?bit\b/i.test(String(file || "") + " " + String((item && item.title) || "")) &&
        joined.indexOf("10bit") === -1) {
      joined = joined ? joined + " 10bit" : "10bit";
    }
    return joined;
  }

  /* /api/play returns the file the server prepared, which can belong to another
     torrent than the chosen candidate. So source comes from the file name only;
     seeders/indexer are not shown because they describe a torrent the user is
     not streaming from (playback is a direct HTTP file). */
  function pickSource(text) {
    return sourceFromText(text);
  }

  function sourceFromText(text) {
    var s = String(text || "");
    var m = s.match(/\b(bluray|brrip|bdrip|web[\s._-]?dl|webrip|hdtv|dvdrip|remux)\b/i);
    if (!m) return "";
    var v = m[1].toLowerCase().replace(/[\s._-]/g, "");
    if (v === "bluray") return "BluRay";
    if (v === "brrip") return "BRRip";
    if (v === "bdrip") return "BDRip";
    if (v === "webdl") return "WEB-DL";
    if (v === "webrip") return "WEBRip";
    if (v === "hdtv") return "HDTV";
    if (v === "dvdrip") return "DVDRip";
    return "Remux";
  }

  function bitrateMbps(bytes, runtimeMin) {
    var b = Number(bytes) || 0, m = Number(runtimeMin) || 0;
    if (!b || !m) return "";
    var mbps = (b * 8) / (m * 60) / 1e6;
    if (!isFinite(mbps) || mbps <= 0) return "";
    return (mbps >= 100 ? Math.round(mbps) : mbps.toFixed(1)) + " Mbps";
  }

  function seasonRuntime(seasonJson, episode) {
    var list = (seasonJson && seasonJson.episodes) || [];
    for (var i = 0; i < list.length; i++) {
      if (Number(list[i].number) === Number(episode)) return Number(list[i].runtime) || 0;
    }
    return 0;
  }

  function finalize(res, item, ctx, info) {
    var url = res.url;
    var file = res.file || String(url).split("/").pop() || "video";
    var quality = qFromText(file) || qFromText(item.quality) || qFromText(item.title) || "Auto";
    var sizeH = fmtSize(res.size) || item.size_human || "";
    var isMp4 = /\.mp4(?:$|[?#])/i.test(file) || /mp4/i.test(res.mime || "");
    var display = displayName(info, ctx);
    var runtime = Number(ctx.runtime) || Number(info && info.runtime) || 0;

    var meta = [];
    if (quality && quality !== "Auto") meta.push(quality);
    if (sizeH) meta.push(sizeH);
    var mbps = bitrateMbps(res.size || item.size, runtime);
    if (mbps) meta.push(mbps);
    var codec = pickCodec(item, file);
    if (codec) meta.push(codec);
    var audio = audioLabel(item, file);
    if (audio) meta.push(audio);
    var hdr = detectHdr(file);
    if (hdr) meta.push(hdr);
    var source = pickSource(file);
    if (source) meta.push(source);

    var stream = {
      name: "TungTube " + quality,
      title: display + "\n" + file + (meta.length ? "\n" + meta.join(" | ") : ""),
      url: url,
      quality: quality,
      size: sizeH,
      provider: "tungtube",
      type: isMp4 ? "mp4" : "mkv",
      subtitles: []
    };

    var left = (ctx.deadline || 0) - Date.now();
    if (left < 3000) return Promise.resolve([stream]);

    return searchSubs(info && info.imdb_id, ctx, file, Math.max(2000, Math.min(SUB_TIMEOUT, left - 3000)))
      .then(function (found) {
        var subs = buildSubs(res.subtitles, res.torrent_id, found, { isTv: ctx.isTv });
        return verifySubs(subs, null, 5, Date.now() + Math.min(VERIFY_TIMEOUT, left));
      }).then(function (live) {
        stream.subtitles = live || [];
        return [stream];
      }, function () {
        return [stream];
      });
  }

  function getStreams(tmdbId, mediaType, season, episode) {
    var ctx = {
      tag: "[TungTube]",
      tmdbId: parseInt(tmdbId, 10),
      isTv: isTvType(mediaType),
      season: Number(season) > 0 ? Number(season) : 1,
      episode: Number(episode) > 0 ? Number(episode) : 1
    };
    if (!ctx.tmdbId) return Promise.resolve([]);
    var started = Date.now();
    ctx.deadline = started + HARD_BUDGET;

    var listUrl = BASE + "/api/streams/" + (ctx.isTv ? "tv" : "movie") + "/" + ctx.tmdbId +
      "?hevc=1" + (ctx.isTv ? "&season=" + ctx.season + "&episode=" + ctx.episode : "");
    console.log(ctx.tag + " Fetching " + (ctx.isTv ? "tv" : "movie") + " " + ctx.tmdbId +
      (ctx.isTv ? " S" + ctx.season + "E" + ctx.episode : ""));

    var infoP = getJson(BASE + "/api/title/" + (ctx.isTv ? "tv" : "movie") + "/" + ctx.tmdbId, 12000);
    var seasonP = ctx.isTv
      ? getJson(BASE + "/api/season/" + ctx.tmdbId + "/" + ctx.season, 8000)
      : Promise.resolve(null);
    var metaP = Promise.all([infoP, seasonP]);

    return getJson(listUrl, STREAMS_TIMEOUT).then(function (list) {
      if (!list || !Array.isArray(list.items) || !list.items.length) {
        console.log(ctx.tag + " No streams" + (list && list.not_out ? " (not out yet)" : ""));
        return [];
      }
      var cands = pickCandidates(list.items);
      if (!cands.length) {
        console.log(ctx.tag + " " + list.items.length + " items, none cached");
        return [];
      }
      var deadline = started + PLAY_DEADLINE;
      return tryCandidates(cands, ctx, deadline).then(function (hit) {
        if (!hit) { console.log(ctx.tag + " No playable version"); return []; }
        return metaP.then(function (arr) {
          var info = arr[0], season = arr[1];
          ctx.runtime = ctx.isTv
            ? seasonRuntime(season, ctx.episode)
            : Number(info && info.runtime) || 0;
          return finalize(hit.res, hit.item, ctx, info || null);
        });
      });
    }).then(function (out) {
      out = (out || []).filter(function (s) { return !!s.url; });
      console.log(ctx.tag + " Found " + out.length + " streams");
      return out;
    }).catch(function (err) {
      console.log(ctx.tag + " Error: " + (err && err.message));
      return [];
    });
  }

  var api = {
    getStreams: getStreams,
    _test: {
      qFromText: qFromText,
      qRank: qRank,
      fmtSize: fmtSize,
      langFromName: langFromName,
      buildSubs: buildSubs,
      verifySubs: verifySubs,
      pickCandidates: pickCandidates,
      qualityVerdict: qualityVerdict,
      matchesEpisode: matchesEpisode,
      pickCodec: pickCodec,
      detectHdr: detectHdr,
      audioLabel: audioLabel,
      pickSource: pickSource,
      bitrateMbps: bitrateMbps,
      seasonRuntime: seasonRuntime,
      displayName: displayName,
      isTvType: isTvType
    }
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    this.getStreams = getStreams;
  }
})();
