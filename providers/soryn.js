/*
 * NetMirror (tv.imgcdn.kim/newtv) — upstream: eclipsia/nuvio-plugin-es5 (888cfccbdf).
 * KRITIK: player.php oncesi otp.php adimi sart; otp=111111 ile usertoken alinir,
 * player.php bu token'la cagrilir. Token'siz cagrida sunucu status:"otp" + imzasiz
 * link doner ve master 600 sn'lik abuse videosuna duser; status/hasValidStreamToken
 * kontrolleri kaldirilmamali. Asagidaki Turkce ses blogu yerel eklentidir (master
 * playlist'teki ses track'lerine bakip Turkce sesi etiketler/one alir); upstream'de yok.
 */
function getStreams(tmdbId, mediaType, season, episode) {
    var PROVIDER = "NetMirror";
    var BASE_URL = "https://tv.imgcdn.kim/newtv";
    var TMDB_API = "https://api.themoviedb.org/3";
    var TMDB_KEY = (typeof TMDB_API_KEY !== "undefined" && TMDB_API_KEY) || "307b7b8ef035c6aa336900aef4e203bd";
    var USER_AGENT = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
    var API_UA = "Mozilla/5.0 (X11; Linux x86_64; rv:161.0) Gecko/20100101 Firefox/161.0 /OS.GatuNewTV v1.0";
    var IS_TV = typeof setTimeout === "undefined" && typeof TextEncoder === "undefined" && typeof crypto === "undefined";
    var IS_SMART = String(fetch).indexOf("__nuvioNativeFetch") !== -1;
    var BLOCKING = IS_TV && !IS_SMART;
    var HEADERS = {
        "x-requested-with": "NetmirrorNewTV v1.0",
        "User-Agent": API_UA,
        "Accept": "application/json"
    };
    var REFERER = "https://net52.cc";
    var SOURCES = [
        { ott: "nf", label: "Netflix" },
        { ott: "pv", label: "Prime Video" },
        { ott: "hs", label: "Disney+ Hotstar" }
    ];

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

    function fetchJson(url, headers) {
        return Promise.resolve().then(function () {
            return fetch(url, { headers: headers || HEADERS });
        }).then(function (res) {
            return res.ok ? res.json() : null;
        }).then(null, function () {
            return null;
        });
    }

    function toQueryString(params) {
        return Object.keys(params).map(function (key) {
            return encodeURIComponent(key) + "=" + encodeURIComponent(params[key]);
        }).join("&");
    }

    function fetchApi(route, ott, params, extraHeaders) {
        var headers = {};
        [HEADERS, ott ? { ott: ott } : {}, extraHeaders || {}].forEach(function (set) {
            Object.keys(set).forEach(function (key) {
                headers[key] = set[key];
            });
        });
        return fetchJson(BASE_URL + "/" + route + (params ? "?" + toQueryString(params) : ""), headers);
    }

    function fetchUserToken() {
        return fetchApi("otp.php", null, null, { otp: "111111" }).then(function (data) {
            if (data && data.status === "ok" && data.usertoken) return String(data.usertoken);
            return "";
        });
    }

    function hasValidStreamToken(link) {
        var match = /[?&]in=([^&#]*)/.exec(String(link || ""));
        if (!match || !match[1]) return false;
        return match[1].toLowerCase().indexOf("unknown") !== 0;
    }

    function normalizeTitle(value) {
        return String(value || "")
            .toLowerCase()
            .replace(/&/g, " and ")
            .replace(/[^a-z0-9]+/g, " ")
            .replace(/^\s+|\s+$/g, "");
    }

    function fetchTmdbInfo(id, type) {
        var isMovie = type === "movie";
        return fetchJson(TMDB_API + "/" + (isMovie ? "movie" : "tv") + "/" + id + "?api_key=" + encodeURIComponent(TMDB_KEY), {
            "User-Agent": USER_AGENT,
            "Accept": "application/json"
        }).then(function (data) {
            if (!data) return null;
            var title = isMovie ? data.title : data.name;
            var originalTitle = isMovie ? data.original_title : data.original_name;
            var titles = [];
            if (title) titles.push(title);
            if (originalTitle && originalTitle !== title) titles.push(originalTitle);
            return {
                titles: titles,
                year: parseInt(String(data.release_date || data.first_air_date || "").slice(0, 4), 10) || null
            };
        }).then(null, function () {
            return null;
        });
    }

    function isYearMatch(post, expectedYear) {
        if (!expectedYear) return true;
        var postYear = parseInt(String(post.year || ""), 10);
        if (!postYear) return true;
        return Math.abs(postYear - expectedYear) <= 1;
    }

    function scoreTitleMatch(candidateTitle, expectedTitle) {
        if (candidateTitle === expectedTitle) return 2;
        if (candidateTitle.indexOf(expectedTitle) === 0 || expectedTitle.indexOf(candidateTitle) === 0) return 1;
        return 0;
    }

    function findTitle(ott, info, type) {
        var expectedType = type === "movie" ? "m" : "t";
        var seenIds = [];
        var candidates = [];

        function searchStep(i) {
            if (i >= info.titles.length) return Promise.resolve();
            var title = info.titles[i];
            return fetchApi("search.php", ott, { s: title }).then(function (data) {
                if (!data && i === 0) return;
                var results = data && Array.isArray(data.searchResult) ? data.searchResult : [];
                var expectedTitle = normalizeTitle(title);
                for (var j = 0; j < results.length; j++) {
                    var result = results[j];
                    if (!result || !result.id || seenIds.indexOf(result.id) !== -1) continue;
                    seenIds.push(result.id);
                    var score = scoreTitleMatch(normalizeTitle(result.t), expectedTitle);
                    if (score > 0) candidates.push({ id: String(result.id), score: score, index: candidates.length });
                }
                if (candidates.some(function (candidate) { return candidate.score === 2; })) return;
                return searchStep(i + 1);
            });
        }

        function postStep(list, i) {
            if (i >= list.length) return Promise.resolve(null);
            return fetchApi("post.php", ott, { id: list[i].id }).then(function (post) {
                if (!post && i === 0) return null;
                if (!post || post.type !== expectedType) return postStep(list, i + 1);
                if (!isYearMatch(post, info.year)) return postStep(list, i + 1);
                return { id: String(post.main_id || list[i].id), post: post };
            });
        }

        return searchStep(0).then(function () {
            candidates.sort(function (a, b) {
                return (b.score - a.score) || (a.index - b.index);
            });
            return postStep(candidates.slice(0, 3), 0);
        });
    }

    function parseSeasonNumber(label, index) {
        var match = /(\d+)/.exec(String(label || "").replace(/\(\s*\d+\s*EP\s*\)/i, ""));
        return match ? parseInt(match[1], 10) : index + 1;
    }

    function findEpisodeId(ott, post, seasonNumber, episodeNumber) {
        var seasons = Array.isArray(post.season) ? post.season : [];
        var targetSeason = null;
        for (var i = 0; i < seasons.length; i++) {
            if (parseSeasonNumber(seasons[i].s, i) === Number(seasonNumber)) {
                targetSeason = seasons[i];
                break;
            }
        }
        if (!targetSeason || !targetSeason.id) return Promise.resolve(null);

        function pageStep(page) {
            if (page > 12) return Promise.resolve(null);
            return fetchApi("episodes.php", ott, { id: targetSeason.id, page: String(page) }).then(function (data) {
                if (!data) return null;
                var episodes = Array.isArray(data.episodes) ? data.episodes : [];
                for (var j = 0; j < episodes.length; j++) {
                    var item = episodes[j];
                    if (item && item.id && parseInt(String(item.ep), 10) === Number(episodeNumber)) return String(item.id);
                }
                if (!(Number(data.nextPageShow) === 1 && Number(data.nextPage) > page)) return null;
                return pageStep(page + 1);
            });
        }

        return pageStep(1);
    }

    function fetchSourceStreams(source, info, token, query) {
        var isMovie = query.type === "movie";
        return findTitle(source.ott, info, query.type).then(function (found) {
            if (!found) return [];
            var contentIdPromise = isMovie ? Promise.resolve(found.id) : findEpisodeId(source.ott, found.post, query.season, query.episode);
            return contentIdPromise.then(function (contentId) {
                if (!contentId) return [];
                return fetchApi("player.php", source.ott, { id: contentId }, { usertoken: token }).then(function (player) {
                    if (!player || player.status === "otp" || !hasValidStreamToken(player.video_link)) return [];

                    var masterUrl = String(player.video_link);
                    var referer = String(player.referer || REFERER);
                    var label = PROVIDER + " \u2022 " + source.label;
                    var streamHeaders = { "Referer": referer, "User-Agent": USER_AGENT };

                    function buildStream(audioLangs) {
                        var hasTurkish = audioLangs.indexOf("tur") !== -1 || audioLangs.indexOf("trk") !== -1 || audioLangs.indexOf("tr") !== -1;
                        var hasEnglish = audioLangs.indexOf("eng") !== -1 || audioLangs.indexOf("en") !== -1;
                        return [toStream({
                            label: label + (hasTurkish ? " \u2022 T\u00fcrk\u00e7e Ses" : ""),
                            url: masterUrl,
                            referer: referer,
                            language: hasTurkish ? "tr" : (hasEnglish ? "en" : "")
                        })];
                    }

                    // Master icindeki ses track'lerini oku: Turkce ses varsa etiketle
                    // ve one al. Okunamazsa stream'i oldugu gibi dondur.
                    return fetch(masterUrl, { headers: streamHeaders }).then(function (response) {
                        return response && response.ok ? response.text() : "";
                    }).then(function (masterText) {
                        return buildStream(audioLanguages(masterText));
                    }).then(null, function () {
                        return buildStream([]);
                    });
                });
            });
        });
    }

    // Master playlist'teki ses track dillerini cikarir (LANGUAGE, yoksa NAME'den).
    function audioLanguages(masterText) {
        var langs = [];
        var re = /#EXT-X-MEDIA:[^\n]*TYPE=AUDIO[^\n]*/gi;
        var m;
        while ((m = re.exec(String(masterText || ""))) !== null) {
            var lm = /LANGUAGE="([^"]+)"/i.exec(m[0]);
            var code = lm ? lm[1].toLowerCase() : "";
            if (!code) {
                var nm = /NAME="([^"]+)"/i.exec(m[0]);
                var nmText = nm ? nm[1].toLowerCase() : "";
                if (nmText.indexOf("turkish") !== -1) code = "tur";
                else if (nmText.indexOf("english") !== -1) code = "eng";
            }
            if (code && langs.indexOf(code) === -1) langs.push(code);
        }
        return langs;
    }

    function toStream(row) {
        var stream = {
            name: row.label,
            title: row.label,
            url: row.url,
            quality: "Auto",
            type: "hls",
            headers: { "Referer": row.referer, "User-Agent": USER_AGENT }
        };
        if (row.language) stream.language = row.language;
        return stream;
    }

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
