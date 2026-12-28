function getStreams(tmdbId, mediaType, season, episode) {
    var PROVIDER = "NetMirror";
    var FALLBACK_BASE = "https://tv.imgcdn.kim";
    var TMDB_API = "https://api.themoviedb.org/3";
    var TMDB_KEY = (typeof TMDB_API_KEY !== "undefined" && TMDB_API_KEY) || "307b7b8ef035c6aa336900aef4e203bd";
    var USER_AGENT = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
    var API_UA = "Mozilla/5.0 (X11; Linux x86_64; rv:161.0) Gecko/20100101 Firefox/161.0 /OS.GatuNewTV v1.0";
    var IS_TV = typeof setTimeout === "undefined" && typeof TextEncoder === "undefined" && typeof crypto === "undefined";
    var IS_SMART = String(fetch).indexOf("__nuvioNativeFetch") !== -1;
    var BLOCKING = IS_TV && !IS_SMART;
    var REFERER = "https://net52.cc";
    var HEADERS = {
        "x-requested-with": "NetmirrorNewTV v1.0",
        "User-Agent": API_UA,
        "Accept": "application/json, text/plain, */*",
        "Cache-Control": "no-cache, no-store, must-revalidate",
        "Pragma": "no-cache",
        "Expires": "0"
    };
    var SOURCES = [
        { ott: "nf", label: "Netflix" },
        { ott: "pv", label: "Prime Video" },
        { ott: "hs", label: "Disney+ Hotstar" }
    ];
    // Kesif alan adlari: /checknewtv.php -> {token_hash: base64(apiBase)}
    var DISCOVERY_B64 = [
        "aHR0cHM6Ly9tb2JpbGVkZXRlY3RzLmNvbQ==",
        "aHR0cHM6Ly9tb2JpbGVkZXRlY3QuYXBw",
        "aHR0cHM6Ly9tb2JpZGV0ZWN0LmFydA==",
        "aHR0cHM6Ly9tb2JpZGV0ZWN0LmNj"
    ];
    var PROXIES = [
        "https://soryn-netmirror-vercel.vercel.app/api/netmirror",
        "https://soryn-netmirror-vercel-eu.vercel.app/api/netmirror"
    ];
    var TIMEOUT_DISCOVERY = 6000;
    var TIMEOUT_API = 10000;
    var DEADLINE = Date.now() + 50000;

    mediaType = String(mediaType || "").toLowerCase().trim();
    if (mediaType === "series" || mediaType === "show" || mediaType === "other") mediaType = "tv";

    function overBudget() {
        return Date.now() > DEADLINE;
    }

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
        if (!/^\d+$/.test(String(tmdbId))) return null;
        if (!isTv && mediaType !== "movie") return null;
        if (isTv && (season == null || episode == null)) return null;
        return {
            type: mediaType,
            id: String(tmdbId),
            season: isTv ? parseInt(season, 10) : null,
            episode: isTv ? parseInt(episode, 10) : null
        };
    }

    // ------------------------------------------------------------- fetch yardimcilari

    var B64A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    function b64decode(input) {
        var data = String(input || "").replace(/\s+/g, "");
        if (data.length % 4 === 1) return "";
        var out = "";
        var buffer = 0, bits = 0;
        for (var i = 0; i < data.length; i++) {
            var v = B64A.indexOf(data.charAt(i));
            if (v < 0) continue;
            buffer = (buffer << 6) | v;
            bits += 6;
            if (bits === 24) {
                out += String.fromCharCode((buffer >> 16) & 255, (buffer >> 8) & 255, buffer & 255);
                buffer = 0;
                bits = 0;
            }
        }
        if (bits === 18) out += String.fromCharCode((buffer >> 10) & 255);
        else if (bits === 12) out += String.fromCharCode((buffer >> 4) & 255);
        return out;
    }

    function fetchT(url, headers, ms) {
        var work = Promise.resolve().then(function () {
            return fetch(url, { headers: headers || HEADERS });
        });
        if (typeof setTimeout === "undefined" || !ms) return work;
        var timer = null;
        var timeout = new Promise(function (_, reject) {
            timer = setTimeout(function () { reject(new Error("timeout")); }, ms);
        });
        return Promise.race([work, timeout]).then(function (r) {
            if (timer) clearTimeout(timer);
            return r;
        }, function (e) {
            if (timer) clearTimeout(timer);
            throw e;
        });
    }

    function fetchJsonT(url, headers, ms) {
        return fetchT(url, headers, ms).then(function (res) {
            return res && res.ok ? res.json() : null;
        }).then(null, function () { return null; });
    }

    function fetchTextT(url, headers, ms) {
        return fetchT(url, headers, ms).then(function (res) {
            return res && res.ok ? res.text() : "";
        }).then(null, function () { return ""; });
    }

    function toQueryString(params) {
        return Object.keys(params).map(function (key) {
            return encodeURIComponent(key) + "=" + encodeURIComponent(params[key]);
        }).join("&");
    }

    // ------------------------------------------------------------- API kesfi + cagrisi

    var apiBasePromise = null;

    function resolveApiBase() {
        if (!apiBasePromise) {
            apiBasePromise = (function tryNext(idx) {
                if (idx >= DISCOVERY_B64.length) return Promise.resolve(FALLBACK_BASE);
                var host = b64decode(DISCOVERY_B64[idx]).replace(/\/$/, "");
                if (!/^https?:\/\//i.test(host)) return tryNext(idx + 1);
                return fetchJsonT(host + "/checknewtv.php", HEADERS, TIMEOUT_DISCOVERY).then(function (data) {
                    if (data && data.token_hash) {
                        var base = b64decode(String(data.token_hash)).replace(/\/$/, "");
                        if (/^https?:\/\//i.test(base)) return base;
                    }
                    return tryNext(idx + 1);
                });
            })(0);
        }
        return apiBasePromise;
    }

    function apiHeaders(ott, extraHeaders) {
        var headers = {};
        [HEADERS, ott ? { "Ott": ott } : {}, extraHeaders || {}].forEach(function (set) {
            Object.keys(set).forEach(function (key) { headers[key] = set[key]; });
        });
        return headers;
    }

    function fetchApiDirect(base, route, ott, params, extraHeaders) {
        var url = base + "/newtv/" + route + (params ? "?" + toQueryString(params) : "");
        return fetchJsonT(url, apiHeaders(ott, extraHeaders), TIMEOUT_API);
    }

    function proxyOp(route) {
        return route.replace(/\.php$/, "");
    }

    function fetchApiProxy(proxyBase, route, ott, params, extraHeaders) {
        var q = { op: proxyOp(route) };
        if (params) Object.keys(params).forEach(function (k) { q[k] = params[k]; });
        if (ott) q.ott = ott;
        if (extraHeaders) {
            if (extraHeaders.usertoken) q.usertoken = extraHeaders.usertoken;
            if (extraHeaders.Usertoken) q.usertoken = extraHeaders.Usertoken;
        }
        return fetchJsonT(proxyBase + "?" + toQueryString(q), { "Accept": "application/json" }, TIMEOUT_API);
    }

    // Dogrudan (kesfedilen + sabit yedek base) -> proxy zinciri (US -> EU).
    function fetchApi(route, ott, params, extraHeaders) {
        return resolveApiBase().then(function (base) {
            return fetchApiDirect(base, route, ott, params, extraHeaders).then(function (data) {
                if (data) return data;
                if (base !== FALLBACK_BASE) {
                    return fetchApiDirect(FALLBACK_BASE, route, ott, params, extraHeaders);
                }
                return null;
            });
        }).then(function (data) {
            if (data || overBudget()) return data;
            return fetchApiProxy(PROXIES[0], route, ott, params, extraHeaders).then(function (d2) {
                if (d2 || overBudget()) return d2;
                return fetchApiProxy(PROXIES[1], route, ott, params, extraHeaders);
            });
        }).then(null, function () { return null; });
    }

    function fetchUserToken() {
        return fetchApi("otp.php", null, null, { otp: "111111" }).then(function (data) {
            if (data && data.status === "ok" && data.usertoken) return String(data.usertoken);
            return "";
        });
    }

    // ------------------------------------------------------------- TMDB

    function normalizeTitle(value) {
        return String(value || "")
            .toLowerCase()
            .replace(/[ıİ]/g, "i").replace(/[şŞ]/g, "s").replace(/[ğĞ]/g, "g")
            .replace(/[üÜ]/g, "u").replace(/[öÖ]/g, "o").replace(/[çÇ]/g, "c")
            .replace(/&/g, " and ")
            .replace(/[^a-z0-9]+/g, " ")
            .replace(/^\s+|\s+$/g, "");
    }

    function fetchTmdbInfo(id, type) {
        var isMovie = type === "movie";
        var url = TMDB_API + "/" + (isMovie ? "movie" : "tv") + "/" + id +
            "?api_key=" + encodeURIComponent(TMDB_KEY) +
            "&language=tr-TR&append_to_response=alternative_titles";
        return fetchJsonT(url, {
            "User-Agent": USER_AGENT,
            "Accept": "application/json"
        }, TIMEOUT_API).then(function (data) {
            if (!data) return null;
            var title = isMovie ? data.title : data.name;
            var originalTitle = isMovie ? data.original_title : data.original_name;
            var titles = [];
            [title, originalTitle].forEach(function (t) {
                if (t && titles.indexOf(t) === -1) titles.push(t);
            });
            var altList = (data.alternative_titles && (isMovie ? data.alternative_titles.titles : data.alternative_titles.results)) || [];
            for (var i = 0; i < altList.length && titles.length < 5; i++) {
                var at = altList[i] && altList[i].title;
                if (at && titles.indexOf(at) === -1) titles.push(at);
            }
            return {
                titles: titles,
                year: parseInt(String(data.release_date || data.first_air_date || "").slice(0, 4), 10) || null
            };
        }).then(null, function () { return null; });
    }

    // ------------------------------------------------------------- arama / post / bolum

    function isYearMatch(post, expectedYear) {
        if (!expectedYear) return true;
        var postYear = parseInt(String((post && post.year) || ""), 10);
        if (!postYear) return true;
        return Math.abs(postYear - expectedYear) <= 1;
    }

    function scoreTitleMatch(candidateTitle, expectedTitle) {
        if (!candidateTitle || !expectedTitle) return 0;
        if (candidateTitle === expectedTitle) return 2;
        if (candidateTitle.indexOf(expectedTitle) !== -1 || expectedTitle.indexOf(candidateTitle) !== -1) return 1;
        var words = expectedTitle.split(" ").filter(function (w) { return w.length > 2; });
        if (!words.length) return 0;
        for (var i = 0; i < words.length; i++) {
            if (candidateTitle.indexOf(words[i]) === -1) return 0;
        }
        return 1;
    }

    function findTitle(ott, info, type) {
        var expectedType = type === "movie" ? "m" : "t";
        var seenIds = [];
        var candidates = [];

        function searchStep(i) {
            if (i >= info.titles.length || overBudget()) return Promise.resolve();
            var title = info.titles[i];
            return fetchApi("search.php", ott, { s: title }).then(function (data) {
                var results = data && Array.isArray(data.searchResult) ? data.searchResult : [];
                var expectedTitle = normalizeTitle(title);
                for (var j = 0; j < results.length; j++) {
                    var result = results[j];
                    if (!result || !result.id || seenIds.indexOf(String(result.id)) !== -1) continue;
                    seenIds.push(String(result.id));
                    candidates.push({
                        id: String(result.id),
                        score: scoreTitleMatch(normalizeTitle(result.t), expectedTitle),
                        index: candidates.length
                    });
                }
                if (candidates.some(function (c) { return c.score === 2; })) return;
                return searchStep(i + 1);
            });
        }

        function postStep(list, i) {
            if (i >= list.length || overBudget()) return Promise.resolve(null);
            var extra = { "Lastep": "", "Usertoken": "" };
            return fetchApi("post.php", ott, { id: list[i].id }, extra).then(function (post) {
                if (!post) return postStep(list, i + 1);
                if (post.type && post.type !== expectedType) return postStep(list, i + 1);
                if (!isYearMatch(post, info.year)) return postStep(list, i + 1);
                return { id: String(post.main_id || list[i].id), post: post };
            });
        }

        return searchStep(0).then(function () {
            candidates.sort(function (a, b) {
                return (b.score - a.score) || (a.index - b.index);
            });
            return postStep(candidates.slice(0, 4), 0);
        });
    }

    function parseSeasonNumber(label, index) {
        var match = /(\d+)/.exec(String(label || "").replace(/\(\s*\d+\s*EP\s*\)/i, ""));
        return match ? parseInt(match[1], 10) : index + 1;
    }

    function episodeNumberOf(item) {
        if (!item) return null;
        var raw = item.ep != null ? item.ep : (item.epNum != null ? item.epNum : (item.episode != null ? item.episode : item.episode_no));
        var m = /(\d+)/.exec(String(raw == null ? "" : raw));
        return m ? parseInt(m[1], 10) : null;
    }

    function findEpisodeId(ott, post, seasonNumber, episodeNumber) {
        var wantSeason = Number(seasonNumber);
        var wantEpisode = Number(episodeNumber);

        // 1) Post icindeki satir-ici bolum listesi (secili sezon).
        var inline = Array.isArray(post.episodes) ? post.episodes : [];
        var seasons = Array.isArray(post.season) ? post.season : [];
        var selectedIdx = -1;
        for (var si = 0; si < seasons.length; si++) {
            if (seasons[si] && seasons[si].selected === true) selectedIdx = si;
        }
        var i, item, epNum, sNum;
        for (i = 0; i < inline.length; i++) {
            item = inline[i];
            if (!item || !item.id) continue;
            epNum = episodeNumberOf(item);
            var sm = /(\d+)/.exec(String(item.sNum == null ? "" : item.sNum));
            sNum = sm ? parseInt(sm[1], 10) : (selectedIdx >= 0 ? selectedIdx + 1 : null);
            if (epNum === wantEpisode && (sNum === null || sNum === wantSeason)) return Promise.resolve(String(item.id));
        }

        // 2) Sezon listesi -> episodes.php sayfalari.
        var targetSeason = null;
        for (i = 0; i < seasons.length; i++) {
            if (parseSeasonNumber(seasons[i] && seasons[i].s, i) === wantSeason) { targetSeason = seasons[i]; break; }
        }
        if (!targetSeason && seasons.length === 1) targetSeason = seasons[0];
        if (!targetSeason && seasons[wantSeason - 1]) targetSeason = seasons[wantSeason - 1];
        if (!targetSeason || !targetSeason.id) return Promise.resolve(null);

        function pageStep(page) {
            if (page > 12 || overBudget()) return Promise.resolve(null);
            return fetchApi("episodes.php", ott, { id: String(targetSeason.id), page: String(page) }).then(function (data) {
                if (!data) return null;
                var episodes = Array.isArray(data.episodes) ? data.episodes : [];
                for (var j = 0; j < episodes.length; j++) {
                    var it = episodes[j];
                    if (it && it.id && episodeNumberOf(it) === wantEpisode) return String(it.id);
                }
                if (!(Number(data.nextPageShow) === 1 && Number(data.nextPage) > page)) return null;
                return pageStep(page + 1);
            });
        }

        return pageStep(1);
    }

    // ------------------------------------------------------------- master parse

    function resolveUrl(base, rel) {
        rel = String(rel || "").trim();
        if (!rel) return rel;
        if (/^https?:\/\//i.test(rel)) return rel;
        if (rel.indexOf("//") === 0) return "https:" + rel;
        var m = String(base || "").match(/^(https?:\/\/[^/]+)/i);
        var origin = m ? m[1] : "";
        if (rel.charAt(0) === "/") return origin + rel;
        return String(base || "").replace(/[^/]*$/, "") + rel;
    }

    function parseMaster(masterText, masterUrl, headers) {
        var text = String(masterText || "");
        var best = 0;
        var re = /RESOLUTION=(\d+)x(\d+)/g, m;
        while ((m = re.exec(text)) !== null) {
            var side = Math.min(parseInt(m[1], 10), parseInt(m[2], 10));
            if (side > best) best = side;
        }
        var quality = "Auto";
        if (best >= 2000) quality = "2160p";
        else if (best >= 1000) quality = "1080p";
        else if (best >= 700) quality = "720p";
        else if (best >= 450) quality = "480p";

        var audios = [], subs = [];
        var mediaRe = /#EXT-X-MEDIA:([^\n]+)/g, mm;
        while ((mm = mediaRe.exec(text)) !== null) {
            var line = mm[1];
            var type = (line.match(/TYPE=([A-Z]+)/) || [])[1] || "";
            var name = ((line.match(/NAME="([^"]+)"/) || [])[1] || "").trim();
            var lang = ((line.match(/LANGUAGE="([^"]+)"/) || [])[1] || "").trim();
            var uri = ((line.match(/URI="([^"]+)"/) || [])[1] || "").trim();
            if (type === "AUDIO") audios.push({ name: name, lang: lang || "und" });
            if (type === "SUBTITLES" && uri) {
                subs.push({
                    url: resolveUrl(masterUrl, uri),
                    language: name || lang || "und",
                    name: name || lang || "und",
                    lang: (lang || "").toLowerCase(),
                    headers: headers
                });
            }
        }
        return { quality: quality, audios: audios, subs: subs };
    }

    function audioLanguageCodes(audios) {
        var langs = [];
        (audios || []).forEach(function (a) {
            var code = String(a.lang || "").toLowerCase();
            if (!code || code === "und") {
                var nm = String(a.name || "").toLowerCase();
                if (nm.indexOf("turkish") !== -1) code = "tur";
                else if (nm.indexOf("english") !== -1) code = "eng";
            }
            if (code && code !== "und" && langs.indexOf(code) === -1) langs.push(code);
        });
        return langs;
    }

    function hasValidStreamToken(link) {
        var match = /[?&]in=([^&#]*)/.exec(String(link || ""));
        if (!match) return null; // in= yok: ayrica varyant suresi kontrol edilecek
        if (!match[1]) return false;
        return match[1].toLowerCase().indexOf("unknown") !== 0;
    }

    function variantDurationSeconds(variantUrl, headers) {
        return fetchTextT(variantUrl, headers, TIMEOUT_API).then(function (text) {
            if (!text || text.indexOf("#EXTINF") === -1) return null;
            var total = 0, found = false;
            var lines = text.split(/\r?\n/);
            for (var i = 0; i < lines.length; i++) {
                var m = /#EXTINF:([\d.]+)/.exec(lines[i]);
                if (m) { total += parseFloat(m[1]); found = true; }
            }
            return found ? total : null;
        });
    }

    // ------------------------------------------------------------- kaynak kurulumu

    function fetchSourceStreams(source, info, token, query) {
        var isMovie = query.type === "movie";
        return findTitle(source.ott, info, query.type).then(function (found) {
            if (!found || overBudget()) return [];
            var contentIdPromise = isMovie ? Promise.resolve(found.id) : findEpisodeId(source.ott, found.post, query.season, query.episode);
            return contentIdPromise.then(function (contentId) {
                if (!contentId || overBudget()) return [];
                return fetchApi("player.php", source.ott, { id: contentId }, { usertoken: token }).then(function (player) {
                    if (!player || player.status === "otp" || !player.video_link) return [];
                    var tokenState = hasValidStreamToken(player.video_link);
                    if (tokenState === false) return []; // in=unknown -> abuse linki

                    var masterUrl = String(player.video_link);
                    var referer = String(player.referer || REFERER);
                    var label = PROVIDER + " \u2022 " + source.label;
                    var streamHeaders = { "Referer": referer, "User-Agent": USER_AGENT };

                    function buildStream(meta) {
                        var langs = audioLanguageCodes(meta.audios);
                        var hasTurkish = langs.indexOf("tur") !== -1 || langs.indexOf("trk") !== -1 || langs.indexOf("tr") !== -1;
                        var hasEnglish = langs.indexOf("eng") !== -1 || langs.indexOf("en") !== -1;
                        return [toStream({
                            label: label + (hasTurkish ? " \u2022 T\u00fcrk\u00e7e Ses" : ""),
                            url: masterUrl,
                            referer: referer,
                            quality: meta.quality,
                            language: hasTurkish ? "tr" : (hasEnglish ? "en" : ""),
                            subtitles: meta.subs
                        })];
                    }

                    return fetchTextT(masterUrl, streamHeaders, TIMEOUT_API).then(function (masterText) {
                        if (!masterText || masterText.indexOf("#EXTM3U") === -1) return [];
                        var meta = parseMaster(masterText, masterUrl, streamHeaders);

                        function afterAbuseCheck() { return buildStream(meta); }

                        // in= yoksa abuse deseni (600 sn varyant) ayrica elenir.
                        if (tokenState === null && !overBudget()) {
                            var variantLine = null;
                            var lines = masterText.split(/\r?\n/);
                            for (var vi = 0; vi < lines.length; vi++) {
                                var ln = lines[vi].trim();
                                if (ln && ln.charAt(0) !== "#") { variantLine = ln; break; }
                            }
                            if (variantLine) {
                                var variantUrl = resolveUrl(masterUrl, variantLine);
                                if (/\/220884\//.test(variantUrl)) return [];
                                return variantDurationSeconds(variantUrl, streamHeaders).then(function (secs) {
                                    if (secs !== null && secs >= 595 && secs <= 605) return [];
                                    return afterAbuseCheck();
                                });
                            }
                        }
                        return afterAbuseCheck();
                    }).then(null, function () { return []; });
                });
            });
        });
    }

    function toStream(row) {
        var stream = {
            name: row.label,
            title: row.label,
            url: row.url,
            quality: row.quality || "Auto",
            type: "hls",
            headers: { "Referer": row.referer, "User-Agent": USER_AGENT }
        };
        if (row.language) stream.language = row.language;
        if (row.subtitles && row.subtitles.length) stream.subtitles = row.subtitles;
        return stream;
    }

    // ------------------------------------------------------------- getStreams

    try {
        var query = buildQuery();
        if (!query) return Promise.resolve([]);

        return runAll(["token", "info"], function (kind) {
            return kind === "token" ? fetchUserToken() : fetchTmdbInfo(query.id, query.type);
        }).then(function (pair) {
            var token = pair[0];
            var info = pair[1];
            if (!token || !info || !info.titles.length) return [];

            return runAll(SOURCES, function (source) {
                if (overBudget()) return [];
                return fetchSourceStreams(source, info, token, query);
            }).then(function (results) {
                var seenUrls = [];
                var streams = [];
                for (var i = 0; i < results.length; i++) {
                    var list = results[i] || [];
                    for (var j = 0; j < list.length; j++) {
                        if (seenUrls.indexOf(list[j].url) !== -1) continue;
                        seenUrls.push(list[j].url);
                        streams.push(list[j]);
                    }
                }
                // Turkce ses track'i iceren master'lar one alinir.
                var turkishStreams = [];
                var otherStreams = [];
                for (var k = 0; k < streams.length; k++) {
                    if (streams[k].language === "tr") turkishStreams.push(streams[k]);
                    else otherStreams.push(streams[k]);
                }
                return turkishStreams.concat(otherStreams);
            });
        }).then(null, function () {
            return [];
        });
    } catch (e) {
        return Promise.resolve([]);
    }
}

module.exports = { getStreams: getStreams };
