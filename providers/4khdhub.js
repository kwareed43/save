/**
 * 4KHDHub Nuvio Provider
 * TV-only provider. Runs on-device inside Nuvio.
 * Resolves 4KHDHub episode links and mirrors successful results to WatchKar cache API.
 * Zero external npm dependencies.
 */

var TMDB_API_KEY = 'd80ba92bc7cefe3359668d30d06f3305';
var BASE_URL = 'https://4khdhub.one';
var CACHE_API_URL = 'https://links.watchkar.com/save_4khdhub_cache.php';
var USER_AGENT = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
var PROVIDER_NAME = '4KHDHub';

function log(message) {
    try { console.log('[4KHDHub] ' + message); } catch (ignored) {}
}

function decodeHtmlEntities(str) {
    if (!str) return '';
    return String(str)
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&apos;/g, "'")
        .replace(/&#x2F;/g, '/');
}

function parseAttributes(tagStr) {
    var attrs = {};
    if (!tagStr) return attrs;
    var attrRegex = /([a-zA-Z0-9\-_]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
    var match;
    while ((match = attrRegex.exec(tagStr)) !== null) {
        var key = match[1].toLowerCase();
        var value = match[2] !== undefined ? match[2] : (match[3] !== undefined ? match[3] : match[4]);
        attrs[key] = decodeHtmlEntities(value);
    }
    return attrs;
}

function resolveUrl(baseUrl, relUrl) {
    if (!relUrl) return '';
    var href = String(relUrl).trim();
    if (href.indexOf('//') === 0) return 'https:' + href;
    try {
        return new URL(href, baseUrl).href;
    } catch (e) {
        if (href.charAt(0) === '/') {
            var origin = String(baseUrl || '').match(/^(https?:\/\/[^/]+)/i);
            if (origin) return origin[1] + href;
        }
        return href;
    }
}

function extractAnchors(html, baseUrl) {
    var anchors = [];
    if (!html) return anchors;
    var aRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    var match;
    while ((match = aRegex.exec(String(html))) !== null) {
        var attrs = parseAttributes(match[1]);
        var href = attrs.href || '';
        if (href) href = resolveUrl(baseUrl, href);
        var text = decodeHtmlEntities(match[2].replace(/<[^>]*>/g, '').trim());
        anchors.push({
            href: href,
            text: text,
            ariaLabel: attrs['aria-label'] || '',
            className: attrs['class'] || '',
            id: attrs['id'] || '',
            attributes: attrs
        });
    }
    return anchors;
}

function base64Decode(str) {
    if (!str) return '';
    var input = String(str).trim();
    if (typeof atob === 'function') {
        try { return decodeURIComponent(escape(atob(input))); } catch (e) {
            try { return atob(input); } catch (ignored) {}
        }
    }
    if (typeof Buffer !== 'undefined') {
        try { return Buffer.from(input, 'base64').toString('utf8'); } catch (ignored2) {}
    }
    var b64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
    var decoded = '';
    var i = 0;
    var cleanStr = input.replace(/[^A-Za-z0-9+/=]/g, '');
    while (i < cleanStr.length) {
        var e1 = b64.indexOf(cleanStr.charAt(i++));
        var e2 = b64.indexOf(cleanStr.charAt(i++));
        var e3 = b64.indexOf(cleanStr.charAt(i++));
        var e4 = b64.indexOf(cleanStr.charAt(i++));
        var c1 = (e1 << 2) | (e2 >> 4);
        var c2 = ((e2 & 15) << 4) | (e3 >> 2);
        var c3 = ((e3 & 3) << 6) | e4;
        decoded += String.fromCharCode(c1);
        if (e3 !== 64 && e3 !== -1) decoded += String.fromCharCode(c2);
        if (e4 !== 64 && e4 !== -1) decoded += String.fromCharCode(c3);
    }
    return decoded;
}

function rot13(str) {
    if (!str) return '';
    return String(str).replace(/[a-zA-Z]/g, function(c) {
        var code = c.charCodeAt(0);
        var base = code >= 65 && code <= 90 ? 65 : 97;
        return String.fromCharCode(((code - base + 13) % 26) + base);
    });
}

function decodeGreenMotorsToken(token) {
    try {
        var b1 = base64Decode(token);
        var b2 = base64Decode(b1);
        var r1 = rot13(b2);
        var b3 = base64Decode(r1);
        var jsonObj = JSON.parse(b3);
        if (jsonObj && jsonObj.o) return base64Decode(jsonObj.o).trim();
    } catch (e) {
        log('Token decode error: ' + e.message);
    }
    return null;
}

function fetchWithTimeout(url, options, timeoutMs) {
    var requestOptions = options || {};
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = null;
    if (controller) requestOptions.signal = controller.signal;

    return new Promise(function(resolve, reject) {
        if (controller) {
            timer = setTimeout(function() {
                try { controller.abort(); } catch (ignored) {}
                reject(new Error('Request timeout'));
            }, timeoutMs || 8000);
        }

        fetch(url, requestOptions).then(function(response) {
            if (timer) clearTimeout(timer);
            resolve(response);
        }).catch(function(error) {
            if (timer) clearTimeout(timer);
            reject(error);
        });
    });
}

function httpRequest(url, options) {
    options = options || {};
    var headers = {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    };
    var extraHeaders = options.headers || {};
    Object.keys(extraHeaders).forEach(function(key) { headers[key] = extraHeaders[key]; });

    var fetchOptions = {
        method: options.method || 'GET',
        headers: headers,
        redirect: options.redirect || 'follow'
    };
    if (options.body !== undefined) fetchOptions.body = options.body;

    return fetchWithTimeout(url, fetchOptions, options.timeout || 8000).then(function(response) {
        return response.text().then(function(text) {
            return {
                status: response.status,
                url: response.url || url,
                headers: response.headers,
                text: text
            };
        });
    });
}

function resolveGreenMotors(url) {
    try {
        var lowerUrl = String(url || '').toLowerCase();
        if (!lowerUrl.includes('greenmotors') && (
            lowerUrl.includes('hubdrive') || lowerUrl.includes('drivehub') ||
            lowerUrl.includes('hubcloud') || lowerUrl.includes('gofile') ||
            lowerUrl.includes('pixeldrain')
        )) return Promise.resolve(url);
    } catch (ignored) {}

    return httpRequest(url, {
        headers: { 'Referer': BASE_URL + '/' },
        timeout: 10000
    }).then(function(res) {
        var html = res.text || '';
        var effectiveUrl = res.url || url;
        var sMatch = html.match(/s\s*\(\s*['"]o['"]\s*,\s*['"]([^'"]+)['"]/);

        if (sMatch && sMatch[1]) {
            var decoded = decodeGreenMotorsToken(sMatch[1]);
            if (decoded) return decoded;
        }

        var anchors = extractAnchors(html, effectiveUrl);
        for (var i = 0; i < anchors.length; i++) {
            var href = anchors[i].href || '';
            var lowerHref = href.toLowerCase();
            if (
                lowerHref.includes('hubdrive') || lowerHref.includes('drivehub') ||
                lowerHref.includes('hubcloud') || lowerHref.includes('gofile') ||
                lowerHref.includes('pixeldrain')
            ) return href;
        }

        var effLower = effectiveUrl.toLowerCase();
        if (!effLower.includes('greenmotors') && (
            effLower.includes('hubdrive') || effLower.includes('drivehub') ||
            effLower.includes('hubcloud') || effLower.includes('gofile') ||
            effLower.includes('pixeldrain')
        )) return effectiveUrl;

        return url;
    }).catch(function(error) {
        log('GreenMotors resolve failed: ' + error.message);
        return url;
    });
}

function search4KHDHub(title) {
    var searchUrl = BASE_URL + '/?s=' + encodeURIComponent(title);
    return httpRequest(searchUrl, { timeout: 7000 }).then(function(res) {
        var anchors = extractAnchors(res.text, BASE_URL);
        var candidates = [];

        anchors.forEach(function(a) {
            if (
                a.href &&
                !a.href.includes('/category/') &&
                !a.href.includes('/tag/') &&
                (a.className.includes('movie-card') || a.href.includes('-series-') || a.href.includes('/series/') || a.href.includes('/tv/'))
            ) {
                candidates.push({ url: a.href, title: a.ariaLabel || a.text });
            }
        });

        var matched = null;
        for (var i = 0; i < candidates.length; i++) {
            var c = candidates[i];
            if ((c.url.includes('-series-') || c.url.includes('/series/') || c.url.includes('/tv/')) && !c.url.includes('/category/')) {
                matched = c;
                break;
            }
        }
        if (!matched && candidates.length) matched = candidates[0];
        return matched ? matched.url : '';
    }).catch(function(error) {
        log('Search error: ' + error.message);
        return '';
    });
}

function extractHtmlBlocks(html, className) {
    var blocks = [];
    if (!html) return blocks;
    var parts = String(html).split(new RegExp('class=["\'][^"\']*\\b' + className + '\\b', 'i'));
    for (var i = 1; i < parts.length; i++) {
        var chunk = parts[i];
        var endIdx = chunk.search(/class=["'][^"']*\b(?:episode-download-item|episode-item|season-item)\b/i);
        if (endIdx !== -1) {
            chunk = chunk.substring(0, endIdx);
        } else {
            endIdx = chunk.indexOf('</section>');
            if (endIdx !== -1) chunk = chunk.substring(0, endIdx);
        }
        blocks.push('<div class="' + className + '" ' + chunk);
    }
    return blocks;
}

function parseEpisodesFromDetailHtml(detailHtml, baseUrl, targetSeason, targetEpisode) {
    var rawLinks = [];
    var foundSeasons = {};
    if (!detailHtml) return { rawLinks: rawLinks, foundSeasons: foundSeasons };

    var blocks = extractHtmlBlocks(detailHtml, 'episode-download-item');
    if (!blocks.length) blocks = extractHtmlBlocks(detailHtml, 'episode-item');
    if (!blocks.length) blocks = extractHtmlBlocks(detailHtml, 'season-item');

    blocks.forEach(function(block) {
        var textContent = decodeHtmlEntities(block.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
        var sNum = 1;
        var eNum = 1;
        var sem = textContent.match(/s0*([1-9]\d*)e0*([1-9]\d*)/i);
        if (sem) {
            sNum = parseInt(sem[1], 10);
            eNum = parseInt(sem[2], 10);
        }
        foundSeasons[sNum] = true;
        if (sNum !== targetSeason || eNum !== targetEpisode) return;

        var quality = '1080p';
        var qm = textContent.match(/\b(480p|720p|1080p|2160p|4K)\b/i);
        if (qm) quality = qm[1].toLowerCase() === '4k' ? '2160p' : qm[1].toLowerCase();

        var sizeNorm = '';
        var szm = textContent.match(/([0-9.]+\s*(?:MB|GB))/i);
        if (szm) sizeNorm = szm[1].replace(/\s+/g, '').toUpperCase();

        extractAnchors(block, baseUrl).forEach(function(a) {
            var href = a.href || '';
            if (!href || href.indexOf('#') === 0 || href.indexOf('javascript:') === 0 || href.toLowerCase().includes('telegram')) return;
            var btnText = (a.text || '').toLowerCase();
            if (!btnText.includes('download') && btnText.length >= 30) return;
            rawLinks.push({ quality: quality, size: sizeNorm, url: href, season: sNum, episode: eNum });
        });
    });

    return { rawLinks: rawLinks, foundSeasons: foundSeasons };
}

function detectProvider(url) {
    var lower = String(url || '').toLowerCase();
    if (lower.includes('hubcloud.')) return 'HubCloud';
    return 'Unknown';
}

function resolvePayload(tmdbId, mediaType, seasonArg, episodeArg) {
    if (mediaType !== 'tv') return Promise.reject(new Error("Only 'tv' type is supported"));

    var targetSeason = parseInt(seasonArg || 1, 10);
    var targetEpisode = parseInt(episodeArg || 1, 10);
    if (!isFinite(targetSeason) || !isFinite(targetEpisode)) return Promise.reject(new Error('Invalid season or episode'));

    var episodeCode = 'S' + String(targetSeason).padStart(2, '0') + 'E' + String(targetEpisode).padStart(2, '0');
    var tmdbUrl = 'https://api.themoviedb.org/3/tv/' + encodeURIComponent(tmdbId) + '?api_key=' + TMDB_API_KEY + '&language=en-US';
    var tvTitle = '';

    return httpRequest(tmdbUrl, { timeout: 7000 })
        .then(function(tmdbRes) {
            if (tmdbRes.status !== 200 || !tmdbRes.text) throw new Error('TMDB title not found');
            var tmdbData = JSON.parse(tmdbRes.text);
            tvTitle = tmdbData.name || tmdbData.original_name || '';
            if (!tvTitle) throw new Error('TMDB title not found');
            return search4KHDHub(tvTitle);
        })
        .then(function(seriesUrl) {
            if (!seriesUrl) throw new Error('4KHDHub series not found');
            return httpRequest(seriesUrl, { timeout: 10000 });
        })
        .then(function(detailRes) {
            var parsed = parseEpisodesFromDetailHtml(detailRes.text, BASE_URL, targetSeason, targetEpisode);
            if (!parsed.foundSeasons[targetSeason]) throw new Error('Season not found');
            if (!parsed.rawLinks.length) throw new Error('Episode not found');

            return Promise.all(parsed.rawLinks.map(function(link) {
                var lower = String(link.url || '').toLowerCase();
                var resolver = (lower.includes('greenmotors.club') || lower.includes('greenmotors.cc'))
                    ? resolveGreenMotors(link.url)
                    : Promise.resolve(link.url);

                return resolver.then(function(finalUrl) {
                    if (!finalUrl || String(finalUrl).toLowerCase().includes('greenmotors.')) return null;
                    return {
                        name: tvTitle + ' ' + episodeCode,
                        url: finalUrl,
                        provider: detectProvider(finalUrl),
                        quality: link.quality,
                        size: link.size
                    };
                });
            }));
        })
        .then(function(resolved) {
            var seen = {};
            var results = [];
            resolved.forEach(function(item) {
                if (!item || seen[item.url]) return;
                seen[item.url] = true;
                results.push(item);
            });

            return {
                success: true,
                id: String(tmdbId),
                type: 'tv',
                season: targetSeason,
                episode: targetEpisode,
                count: results.length,
                data: results
            };
        });
}

function checkServerCache(tmdbId, season, episode) {
    var url = CACHE_API_URL + '?action=check&id=' + encodeURIComponent(tmdbId) +
        '&season=' + encodeURIComponent(season) + '&episode=' + encodeURIComponent(episode);

    return httpRequest(url, {
        headers: { 'Accept': 'application/json' },
        timeout: 5000
    }).then(function(res) {
        if (res.status !== 200) return false;
        try {
            var json = JSON.parse(res.text);
            return json && json.exists === true;
        } catch (e) {
            return false;
        }
    }).catch(function() { return false; });
}

function postDataToServer(payload) {
    return httpRequest(CACHE_API_URL, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json'
        },
        body: JSON.stringify(payload),
        timeout: 8000
    }).then(function(res) {
        if (res.status !== 200) return false;
        try {
            var json = JSON.parse(res.text);
            return json && json.success === true;
        } catch (e) {
            return false;
        }
    }).catch(function() { return false; });
}

function syncPayloadToServer(payload) {
    return checkServerCache(payload.id, payload.season, payload.episode).then(function(exists) {
        if (exists) {
            log('data already added');
            return true;
        }
        return postDataToServer(payload).then(function(ok) {
            log(ok ? 'data added successfully' : 'data not added');
            return ok;
        });
    }).catch(function(error) {
        log('cache sync skipped: ' + error.message);
        return false;
    });
}

function toNuvioStreams(payload) {
    return (payload.data || []).map(function(item) {
        var titleParts = [item.name, item.quality];
        if (item.size) titleParts.push(item.size);
        if (item.provider) titleParts.push(item.provider);

        return {
            name: PROVIDER_NAME,
            title: titleParts.join(' • '),
            url: item.url,
            quality: item.quality || 'Auto',
            size: item.size || undefined
        };
    });
}

/**
 * Nuvio entry point.
 * Signature: getStreams(tmdbId, mediaType, season, episode)
 */
function getStreams(tmdbId, mediaType, season, episode) {
    if (mediaType !== 'tv') return Promise.resolve([]);

    return resolvePayload(tmdbId, mediaType, season, episode)
        .then(function(payload) {
            // Wait for the server sync so the device has actually submitted the data.
            // Cache/server errors do not block Nuvio stream results.
            return syncPayloadToServer(payload).then(function() {
                return toNuvioStreams(payload);
            });
        })
        .catch(function(error) {
            log('Error: ' + (error && error.message ? error.message : String(error)));
            return [];
        });
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { getStreams: getStreams };
}
