const chromeVersion = /Chrome\/([0-9.]+)/.exec(navigator.userAgent)[1];
const store_extensions = new Map();
const googleUpdateUrl = "https://clients2.google.com/service/update2/crx";
const WEBSTORE = { chrome: 0, edge: 1, opera: 2, chromenew: 3 };
const MINUTES_PER_DAY = 1440;
const DEFAULT_MANAGEMENT_OPTIONS = {
    auto_update: true,
    check_store_apps: true,
    check_external_apps: true,
    update_period_in_minutes: MINUTES_PER_DAY,
    removed_extensions: {},
    manually_install: false,
    webstore_integration: true,
};
// Curated extensions offered on the options page. Entries without an updateUrl
// are resolved through the Chrome Web Store.
const CURATED_EXTENSIONS = [
    {
        name: "uBlock Origin development build",
        id: "pgpmlkeoakldbjkgjkloibgcdhjacehi",
        aliasIds: ["cgbcahbpdhpcegmbfconppldiemgcoii"],
        updateUrl: "https://github.com/gorhill/uBlock/releases",
    },
    {
        name: "Linguist - web page translator",
        id: "gbefmodhlophhakmoecijeppjblibmie",
    },
    {
        // Self-hosted from extra/ in this repo. Neither upstream source works:
        // the XPI repack ships a placeholder update_url of
        // https://example.com/updates.xml, and the CWS listing
        // (eilpnlhignocnlfognmnogdjdcpnolbd) is unpublished and answers
        // `noupdate` with no codebase. The copy in extra/dist is re-signed with
        // our own key and points at an update manifest we control, so replacing
        // extra/sah.crx republishes it and clients pick the new version up.
        name: "Sahibinden Fiyat Geçmişi",
        id: "ngaolepohofcjgmbpebiffdmobcnbhdf",
        updateUrl:
            "https://raw.githubusercontent.com/ctnkyaumt/chromium-web-store/master/extra/dist/sah.updates.xml",
    },
    {
        // Ours, self-hosted from extra/ in this repo; it was never on any
        // store. Source in extra/src/match-alarm, dropped in as
        // extra/match-alarm.crx and re-signed under its own key by the extra
        // workflow. Alerts 5 minutes before kickoff for the Champions League
        // and the big Turkish clubs.
        name: "Match Alarm",
        id: "fkaklfpnodefadloogmpmeepepamoidf",
        updateUrl:
            "https://raw.githubusercontent.com/ctnkyaumt/chromium-web-store/master/extra/dist/match-alarm.updates.xml",
    },
    {
        name: "Shake Timer",
        id: "jabhkbpnjecieklhknfckjnfhiolhjlf",
        updateUrl:
            "https://raw.githubusercontent.com/ctnkyaumt/chromium-web-store/master/extra/dist/timer_ext.updates.xml",
    },
    {
        // Ours, with source in extra/src/canli-kur. The extra workflow signs
        // and publishes the dropped-in CRX under this stable extension id.
        name: "Canlı Kur & Altın Takip",
        id: "iajliehiidnhmmgkjaghokelafbpifpl",
        updateUrl:
            "https://raw.githubusercontent.com/ctnkyaumt/chromium-web-store/master/extra/dist/canli-kur.updates.xml",
    },
    { name: "Violentmonkey", id: "jinjaccalgkegednnccohejagnlnfdag" },
    { name: "Recent Bookmarks List", id: "koppchkdjdakjkdmofpeoccdkkoojanc" },
    {
        name: "Bypass Paywalls Clean",
        id: "lkbebcjgcmobigpeffafkodonchffocl",
        updateUrl:
            "https://gitflic.ru/project/magnolia1234/bpc_updates/blob/raw?file=updates.xml",
    },
    {
        name: "SponsorBlock for YouTube - Skip Sponsorships",
        id: "mnjggcdmjocbbbhaepdhchncahnbgone",
    },
    { name: "aktroll blocker", id: "nkplcgipdoceiofhcjcpfnkkpljnnonm" },
    {
        name: "TablissNG",
        id: "dlaogejjiafeobgofajdlkkhjlignalk",
        updateUrl: "https://github.com/ctnkyaumt/TablissNG/releases",
    },
    {
        name: "Chromium Web Store",
        id: "ocaahdebbfolfmndjeplogmgcagdmblk",
        updateUrl:
            "https://raw.githubusercontent.com/NeverDecaf/chromium-web-store/master/updates.xml",
    },
    {
        name: "Always active Window - Always Visible",
        id: "obdbjpolelogdpkgimciiebnijhalkbo",
        updateUrl: "https://github.com/ctnkyaumt/always-active/releases",
    },
];
const CURATED_EXTENSIONS_URL =
    "https://raw.githubusercontent.com/ctnkyaumt/chromium-web-store/master/curated_extensions.json";
const CURATED_EXTENSIONS_CACHE_KEY = "curated_extensions_cache";
const CURATED_CACHE_TTL_MS = 5 * 60 * 1000;

function normalizeCuratedExtensions(raw) {
    if (!Array.isArray(raw)) return null;
    const idRe = /^[a-z]{32}$/i;
    const normalized = [];
    for (const item of raw) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        if (typeof item.name !== "string") continue;
        let name = item.name.trim();
        if (!name) continue;
        if (typeof item.id !== "string" || !idRe.test(item.id)) continue;
        let entry = {
            name: name,
            id: item.id.toLowerCase(),
        };
        if (item.updateUrl !== undefined) {
            if (
                typeof item.updateUrl !== "string" ||
                !/^https?:\/\//i.test(item.updateUrl.trim())
            ) {
                continue;
            }
            entry.updateUrl = item.updateUrl.trim();
        }
        if (Array.isArray(item.aliasIds)) {
            let aliasIds = item.aliasIds
                .filter((aid) => typeof aid === "string" && idRe.test(aid))
                .map((aid) => aid.toLowerCase());
            if (aliasIds.length > 0) entry.aliasIds = aliasIds;
        }
        if (item.unavailable === true) {
            entry.unavailable = true;
        }
        normalized.push(entry);
    }
    return normalized.length > 0 ? normalized : null;
}

function readCuratedExtensionsCache() {
    return new Promise((resolve) => {
        try {
            if (typeof chrome === "undefined" || !chrome.storage?.local) {
                resolve(null);
                return;
            }
            chrome.storage.local.get([CURATED_EXTENSIONS_CACHE_KEY], (res) => {
                if (chrome.runtime?.lastError) {
                    resolve(null);
                    return;
                }
                resolve(res?.[CURATED_EXTENSIONS_CACHE_KEY] || null);
            });
        } catch (_) {
            resolve(null);
        }
    });
}

function writeCuratedExtensionsCache(items) {
    try {
        if (typeof chrome === "undefined" || !chrome.storage?.local) return;
        chrome.storage.local.set(
            {
                [CURATED_EXTENSIONS_CACHE_KEY]: {
                    items: items,
                    fetchedAt: Date.now(),
                },
            },
            () => {
                void chrome.runtime?.lastError;
            },
        );
    } catch (_) {}
}

async function getCuratedExtensions(forceRefresh = false) {
    let cache = await readCuratedExtensionsCache();
    let cached = cache && normalizeCuratedExtensions(cache.items);
    if (
        !forceRefresh &&
        cached &&
        cache.fetchedAt &&
        Date.now() - cache.fetchedAt < CURATED_CACHE_TTL_MS
    ) {
        return cached;
    }
    try {
        let r = await fetch(CURATED_EXTENSIONS_URL, { cache: "no-store" });
        if (!r.ok) throw new Error("HTTP " + r.status);
        let data = await r.json();
        let valid = normalizeCuratedExtensions(data);
        if (!valid) throw new Error("Invalid curated extensions payload");
        writeCuratedExtensionsCache(valid);
        return valid;
    } catch (err) {
        console.warn(
            "Failed to fetch curated extensions, using fallback:",
            err,
        );
        return cached || CURATED_EXTENSIONS;
    }
}
var fromXML;
const UPDATE_API_LIMIT = 100; // this appears to be 179 from testing; using 100 to be safe.
// prettier-ignore
!function(r){var t={"&amp;":"&","&lt;":"<","&gt;":">","&apos;":"'","&quot;":'"'};function n(r){return r&&r.replace(/^\s+|\s+$/g,"")}function s(r){return r.replace(/(&(?:lt|gt|amp|apos|quot|#(?:\d{1,6}|x[0-9a-fA-F]{1,5}));)/g,(function(r){if("#"===r[1]){var n="x"===r[2]?parseInt(r.substr(3),16):parseInt(r.substr(2),10);if(n>-1)return String.fromCharCode(n)}return t[r]||r}))}function e(r,t){if("string"==typeof r)return r;var u=r.r;if(u)return u;var a,o=function(r,t){if(r.t){for(var e,u,a=r.t.split(/([^\s='"]+(?:\s*=\s*(?:'[\S\s]*?'|"[\S\s]*?"|[^\s'"]*))?)/),o=a.length,i=0;i<o;i++){var l=n(a[i]);if(l){e||(e={});var c=l.indexOf("=");if(c<0)l="@"+l,u=null;else{u=l.substr(c+1).replace(/^\s+/,""),l="@"+l.substr(0,c).replace(/\s+$/,"");var p=u[0];p!==u[u.length-1]||"'"!==p&&'"'!==p||(u=u.substr(1,u.length-2)),u=s(u)}t&&(u=t(l,u)),f(e,l,u)}}return e}}(r,t),i=r.f,l=i.length;if(o||l>1)a=o||{},i.forEach((function(r){"string"==typeof r?f(a,"#",r):f(a,r.n,e(r,t))}));else if(l){var c=i[0];if(a=e(c,t),c.n){var p={};p[c.n]=a,a=p}}else a=r.c?null:"";return t&&(a=t(r.n||"",a)),a}function f(r,t,n){if(void 0!==n){var s=r[t];s instanceof Array?s.push(n):r[t]=t in r?[s,n]:n}}r.fromXML=fromXML=function(r,t){return e(function(r){for(var t=String.prototype.split.call(r,/<([^!<>?](?:'[\S\s]*?'|"[\S\s]*?"|[^'"<>])*|!(?:--[\S\s]*?--|\[[^\[\]'"<>]+\[[\S\s]*?]]|DOCTYPE[^\[<>]*?\[[\S\s]*?]|(?:ENTITY[^"<>]*?"[\S\s]*?")?[\S\s]*?)|\?[\S\s]*?\?)>/),e=t.length,f={f:[]},u=f,a=[],o=0;o<e;){var i=t[o++];i&&v(i);var l=t[o++];l&&c(l)}return f;function c(r){var t=r.length,n=r[0];if("/"===n)for(var s=r.replace(/^\/|[\s\/].*$/g,"").toLowerCase();a.length;){var e=u.n&&u.n.toLowerCase();if(u=a.pop(),e===s)break}else if("?"===n)p({n:"?",r:r.substr(1,t-2)});else if("!"===n)"[CDATA["===r.substr(1,7)&&"]]"===r.substr(-2)?v(r.substr(8,t-10)):p({n:"!",r:r.substr(1)});else{var f=function(r){var t={f:[]},n=(r=r.replace(/\s*\/?$/,"")).search(/[\s='"\/]/);n<0?t.n=r:(t.n=r.substr(0,n),t.t=r.substr(n));return t}(r);p(f),"/"===r[t-1]?f.c=1:(a.push(u),u=f)}}function p(r){u.f.push(r)}function v(r){(r=n(r))&&p(s(r))}}(r),t)}}("object"==typeof exports&&exports||{});
store_extensions.set(/clients2\.google\.com\/service\/update2\/crx/, {
    baseUrl:
        "https://clients2.google.com/service/update2/crx?response=updatecheck&acceptformat=crx2,crx3&prodversion=",
    name: "CWS Extensions",
});
// edge requires &v=<version> for each extension or else it returns empty results
store_extensions.set(/edge\.microsoft\.com\/extensionwebstorebase\/v1\/crx/, {
    baseUrl:
        "https://edge.microsoft.com/extensionwebstorebase/v1/crx?os=win&arch=x64&os_arch=x86_64&nacl_arch=x86-64&prod=edgecrx&prodchannel=&lang=en-US&acceptformat=crx3&prodversion=",
    name: "Edge Extensions",
    ignore: true,
});
// opera requires an opera UA or else this request will return 404
store_extensions.set(/extension-updates\.opera\.com\/api\/omaha\/update/, {
    baseUrl:
        "https://extension-updates.opera.com/api/omaha/update/?os=win&arch=x64&os_arch=x86_64&nacl_arch=x86-64&prod=chromiumcrx&prodchannel=Stable&lang=en-US&acceptformat=crx3&prodversion=",
    name: "Opera Extensions",
    userAgent: "foobar",
    ignore: true,
});

const is_cws = /chrome.google.com\/webstore/i;
const is_ncws = /chromewebstore.google.com\//i;
const is_ows = /addons.opera.com\/.*extensions/i;
const is_ews = /microsoftedge\.microsoft\.com\/addons\//i;
const cws_re = /.*detail\/[^\/]*\/([a-z]{32})/i;
const ncws_re = /.*detail(?:\/[^\/]+)?\/([a-z]{32})/i;
const ows_re = /.*details\/([^\/?#]+)/i;
const ews_re = /.*addons\/.+?\/([a-z]{32})/i;

const WEBSTORE_MAP = new Map();
WEBSTORE_MAP.set(is_cws, WEBSTORE.chrome);
WEBSTORE_MAP.set(is_ews, WEBSTORE.edge);
WEBSTORE_MAP.set(is_ows, WEBSTORE.opera);
WEBSTORE_MAP.set(is_ncws, WEBSTORE.chromenew);

function parseVersion(v) {
    if (!v) return [];
    v = ("" + v).trim().replace(/^version\s*/i, "").replace(/^v/i, "");
    v = v.replace(
        /([0-9])[-._]?(?:b|rc|beta|alpha|pre)(?:[-._]?([0-9]+))?/i,
        "$1.$2"
    );
    return v
        .split(/[^0-9]+/)
        .filter((x) => x.length > 0)
        .map((x) => parseInt(x, 10));
}

function version_is_newer(current, available) {
    let cur = parseVersion(current);
    let avail = parseVersion(available);
    let len = Math.max(cur.length, avail.length);
    for (let i = 0; i < len; i++) {
        let c = cur[i] ?? 0;
        let a = avail[i] ?? 0;
        if (a > c) return true;
        if (a < c) return false;
    }
    return false;
}

function getExtensionId(url) {
    return (cws_re.exec(url) ||
        ncws_re.exec(url) ||
        ows_re.exec(url) ||
        ews_re.exec(url) || [undefined, undefined])[1];
}

function buildExtensionUrl(href, extensionId = undefined) {
    extensionId = extensionId || getExtensionId(href);
    if (extensionId == undefined) return;
    if (is_cws.test(href) || is_ncws.test(href)) {
        var chromeVersion = /Chrome\/([0-9.]+)/.exec(navigator.userAgent)[1];
        return (
            "https://clients2.google.com/service/update2/crx?response=redirect&acceptformat=crx2,crx3&prodversion=" +
            chromeVersion +
            "&x=id%3D" +
            extensionId +
            "%26installsource%3Dondemand%26uc"
        );
    }
    if (is_ows.test(href)) {
        return (
            "https://addons.opera.com/extensions/download/" + extensionId + "/"
        );
    }
    if (is_ews.test(href)) {
        return (
            "https://edge.microsoft.com/extensionwebstorebase/v1/crx?response=redirect&x=id%3D" +
            extensionId +
            "%26installsource%3Dondemand%26uc"
        );
    }
}

function promptInstall(
    crx_url,
    is_webstore,
    browser = WEBSTORE.chrome,
    custom_msg_handler = undefined,
) {
    chrome.storage.sync.get(DEFAULT_MANAGEMENT_OPTIONS, function (settings) {
        var msgHandler = custom_msg_handler || chrome.runtime.sendMessage;
        if (is_webstore && !settings.manually_install) {
            switch (browser) {
                case WEBSTORE.edge:
                    // normal methods fail because microsoft's official web store redirects you from HTTPS to an insecure HTTP url.
                    // instead use chrome.tabs to open the url in a new tab.
                    msgHandler({
                        newTabUrl: crx_url,
                    });
                    break;
                case WEBSTORE.opera:
                    // Opera extensions will always error with CRX_HEADER_INVALID, they must be "load unpacked"
                    msgHandler({
                        manualInstallDownloadUrl: crx_url,
                    });
                    break;
                default:
                    // copy the edge method instead of window.open(,_blank) so this works in the service worker (mv3)
                    msgHandler({
                        newTabUrl: crx_url,
                    });
                    break;
            }
            return;
        }
        if (settings.manually_install) {
            msgHandler({
                manualInstallDownloadUrl: crx_url,
            });
            return;
        } else {
            msgHandler({
                nonWebstoreDownloadUrl: crx_url,
            });
            return;
        }
    });
}

const github_release_re =
    /^https?:\/\/(?:api\.)?github\.com\/(?:repos\/)?([^/]+)\/([^/]+?)(?:\/releases(?:\/.*)?|\/?)?$/i;

function parseGithubRepo(url) {
    if (!url) return null;
    let m = github_release_re.exec(url);
    if (!m) return null;
    return {
        owner: m[1],
        repo: m[2].replace(/\.git$/i, ""),
    };
}

function extractGithubReleaseInfo(release) {
    if (!release) return null;
    let crxAsset = (release.assets || []).find(
        (a) => a.name && a.name.endsWith(".crx"),
    );
    if (!crxAsset) return null;
    let rawVersion = release.tag_name || release.name || "";
    let version = rawVersion
        .replace(/^version\s*/i, "")
        .replace(/^v/i, "")
        .trim();
    return {
        crx_url: crxAsset.browser_download_url,
        version: version,
        is_webstore: false,
    };
}

async function scrapeGithubReleasesHtml(owner, repo) {
    let releasesUrl = `https://github.com/${owner}/${repo}/releases`;
    let r = await fetch(releasesUrl);
    if (r.status != 200) throw new Error("HTTP " + r.status);
    let html = await r.text();

    let sectionRegex =
        /<section\s+id="release-([^"]+)"([\s\S]*?)(?=<section\s+id="release-|$)/g;
    let match;
    let sections = [];
    while ((match = sectionRegex.exec(html)) !== null) {
        sections.push({
            tag: match[1],
            body: match[2],
        });
    }

    for (const s of sections) {
        let verMatch =
            /class="[^"]*f1\s+text-bold[^"]*"[^>]*>\s*<a[^>]*>([^<]+)<\/a>/i.exec(
                s.body,
            ) || /href="[^"]*\/releases\/tag\/([^"]+)"/i.exec(s.body);
        let rawVer = verMatch ? verMatch[1].trim() : s.tag;
        let version = rawVer
            .replace(/^version\s*/i, "")
            .replace(/^v/i, "")
            .trim();

        let crxMatch = /href="([^"]+\.crx)"/i.exec(s.body);
        let crx_url = null;
        if (crxMatch) {
            crx_url = crxMatch[1];
            if (crx_url.startsWith("/")) {
                crx_url = "https://github.com" + crx_url;
            }
        } else {
            try {
                let expResp = await fetch(
                    `https://github.com/${owner}/${repo}/releases/expanded_assets/${s.tag}`,
                );
                if (expResp.status == 200) {
                    let expHtml = await expResp.text();
                    let expMatch = /href="([^"]+\.crx)"/i.exec(expHtml);
                    if (expMatch) {
                        crx_url = expMatch[1];
                        if (crx_url.startsWith("/")) {
                            crx_url = "https://github.com" + crx_url;
                        }
                    }
                }
            } catch (_) {}
        }

        if (crx_url) {
            return {
                crx_url: crx_url,
                version: version,
                is_webstore: false,
            };
        }
    }
    throw new Error("No .crx asset found in GitHub releases HTML");
}

function resolveGithubRelease(url) {
    let repoInfo = parseGithubRepo(url);
    if (!repoInfo)
        return Promise.reject(new Error("Not a GitHub releases URL"));
    let apiUrl =
        "https://api.github.com/repos/" +
        repoInfo.owner +
        "/" +
        repoInfo.repo +
        "/releases?per_page=10";
    return fetch(apiUrl)
        .then((r) => {
            if (r.status != 200) throw new Error("HTTP " + r.status);
            return r.json();
        })
        .then((releases) => {
            let relList = Array.isArray(releases) ? releases : [releases];
            for (const rel of relList) {
                let info = extractGithubReleaseInfo(rel);
                if (info) return info;
            }
            throw new Error("No .crx found in GitHub API releases");
        })
        .catch((err) => {
            console.warn(
                "GitHub API release lookup failed, falling back to HTML scraping:",
                err,
            );
            return scrapeGithubReleasesHtml(repoInfo.owner, repoInfo.repo);
        });
}

// Resolves the download url for one extension. Unlike checkForUpdates this
// queries only the extension it is given, so installing from a list never
// pulls in updates for unrelated installed extensions.
function resolveExtensionCrx(ext) {
    let queryUrl = ext.updateUrl || googleUpdateUrl;
    let is_webstore = false;
    for (const [re, updaterOptions] of store_extensions) {
        if (re.test(queryUrl)) {
            is_webstore = true;
            // built locally so the shared store_extensions entries stay clean
            queryUrl =
                updaterOptions.baseUrl +
                chromeVersion +
                "&x=id%3D" +
                ext.id +
                "%26uc";
            break;
        }
    }
    if (parseGithubRepo(queryUrl)) {
        return resolveGithubRelease(queryUrl);
    }
    return fetch(queryUrl)
        .then((r) => {
            if (r.status != 200) throw new Error("HTTP " + r.status);
            return r.text();
        })
        .then((txt) => {
            let apps = fromXML(txt)?.gupdate?.app;
            if (!apps) throw new Error("malformed update manifest");
            if (!Array.isArray(apps)) apps = [apps];
            let app = apps.find((a) => a["@appid"] == ext.id);
            let crx_url = app?.updatecheck?.["@codebase"];
            if (!crx_url)
                throw new Error(
                    app?.updatecheck?.["@status"] || "no download offered"
                );
            return {
                crx_url: crx_url,
                version: app.updatecheck["@version"],
                is_webstore: is_webstore,
            };
        });
}

function checkForUpdates(
    update_callback = null,
    failure_callback = null,
    completed_callback = null,
    custom_ext_list = [],
) {
    let badge_display = "";
    getCuratedExtensions().then((curatedList) => {
        chrome.management.getAll(function (e) {
        e.push(...custom_ext_list);
        let default_options = { ...DEFAULT_MANAGEMENT_OPTIONS };
        e.forEach(function (ex) {
            default_options[ex.id] = false;
        });
        chrome.storage.sync.get(default_options, function (stored_values) {
            stored_values["ignored_extensions"] = [];
            chrome.storage.managed.get(stored_values, function (settings) {
                settings.ignored_extensions.forEach((ignored_appid) => {
                    if (ignored_appid in settings)
                        settings[ignored_appid] = true;
                });
                delete settings.ignored_extensions;
                let updateUrl =
                    "https://clients2.google.com/service/update2/crx?response=updatecheck&acceptformat=crx2,crx3&prodversion=" +
                    chromeVersion;
                let installed_versions = {};
                let updateUrls = [];
                Array.from(store_extensions.values()).forEach(
                    (x) => delete x.updateUrl,
                );
                function _add_url(updateUrls, updaterOptions) {
                    if (!settings.check_store_apps) return false;
                    if (updaterOptions.ignore) return false;
                    if (!("updateUrl" in updaterOptions)) return false;
                    updateUrls.push({
                        url: updaterOptions.updateUrl,
                        name: updaterOptions.name,
                    });
                    return true;
                }
                e.forEach(function (ex) {
                    let curated = curatedList.find(
                        (c) =>
                            c.id == ex.id ||
                            (c.aliasIds && c.aliasIds.includes(ex.id)),
                    );
                    let effectiveUpdateUrl = ex.updateUrl || curated?.updateUrl;
                    if (effectiveUpdateUrl && !settings[ex.id]) {
                        let is_from_store = false;
                        for (const [re, updaterOptions] of store_extensions) {
                            if (re.test(effectiveUpdateUrl)) {
                                is_from_store = true;
                                updaterOptions.updateUrl =
                                    updaterOptions.updateUrl ||
                                    updaterOptions.baseUrl + chromeVersion;
                                updaterOptions.updateUrl +=
                                    "&x=id%3D" + ex.id + "%26uc";
                            }
                            updaterOptions.extCount =
                                (updaterOptions.extCount ?? 0) + 1;
                            if (
                                updaterOptions.extCount >= UPDATE_API_LIMIT &&
                                _add_url(updateUrls, updaterOptions)
                            ) {
                                delete updaterOptions.updateUrl;
                                updaterOptions.extCount = 0;
                            }
                        }
                        if (!is_from_store && settings.check_external_apps) {
                            updateUrls.push({
                                url: effectiveUpdateUrl,
                                name: ex.name,
                                id: ex.id,
                            });
                        }
                        installed_versions[ex.id] = ex;
                    }
                });
                for (const [re, updaterOptions] of store_extensions) {
                    _add_url(updateUrls, updaterOptions);
                }
                function update_extension(ext_url, ext_id, ext_name) {
                    let is_webstore = Array.from(store_extensions.keys()).some(
                        (x) => x.test(ext_url),
                    );
                    return new Promise((resolve, reject) => {
                        let fetchPromise;
                        if (parseGithubRepo(ext_url)) {
                            fetchPromise = resolveGithubRelease(ext_url).then(
                                (info) => ({
                                    gupdate: {
                                        app: [
                                            {
                                                "@appid": ext_id,
                                                updatecheck: {
                                                    "@codebase": info.crx_url,
                                                    "@version": info.version,
                                                    "@status": "ok",
                                                },
                                            },
                                        ],
                                    },
                                }),
                            );
                        } else {
                            fetchPromise = fetch(ext_url)
                                .then((r) => {
                                    if (r.status != 200) {
                                        return Promise.reject();
                                    } else return r.text();
                                })
                                .then((txt) => {
                                    let xml = fromXML(txt);
                                    if (xml.gupdate.app["@appid"]) {
                                        // its a single ext, put into array of size 1
                                        xml.gupdate.app = [xml.gupdate.app];
                                    }
                                    return xml;
                                });
                        }
                        fetchPromise
                            .then((data) => {
                                let updateCount = 0;
                                for (extinfo of data?.gupdate?.app ?? []) {
                                    if (!extinfo.updatecheck) continue;
                                    let updatever =
                                        extinfo.updatecheck["@version"];
                                    let appid = extinfo["@appid"];
                                    let updatestatus =
                                        extinfo.updatecheck["@status"];
                                    if (
                                        (updatestatus == "ok" ||
                                            !is_webstore) &&
                                        updatever &&
                                        installed_versions[appid] !==
                                            undefined &&
                                        version_is_newer(
                                            installed_versions[appid].version,
                                            updatever,
                                        )
                                    ) {
                                        updateCount++;
                                        if (update_callback)
                                            update_callback(
                                                extinfo.updatecheck,
                                                installed_versions,
                                                appid,
                                                updatever,
                                                is_webstore,
                                            );
                                        if (
                                            appid in
                                            stored_values["removed_extensions"]
                                        ) {
                                            delete stored_values[
                                                "removed_extensions"
                                            ][appid];
                                            chrome.storage.sync.set({
                                                removed_extensions:
                                                    stored_values[
                                                        "removed_extensions"
                                                    ],
                                            });
                                        }
                                    }
                                    if (
                                        failure_callback &&
                                        updatestatus == "noupdate" &&
                                        !(
                                            appid in
                                            stored_values["removed_extensions"]
                                        )
                                    )
                                        failure_callback(
                                            true,
                                            installed_versions[appid],
                                        );
                                    // }
                                }
                                badge_display =
                                    (updateCount || "") +
                                    (parseInt(badge_display) || "") +
                                    "";
                                resolve();
                            })
                            .catch((e) => {
                                reject();
                                console.error(
                                    `Error updating extension [${
                                        ext_id || ext_name
                                    }]:`,
                                    e,
                                );
                                if (failure_callback) {
                                    if (ext_id)
                                        failure_callback(
                                            false,
                                            installed_versions[ext_id],
                                        );
                                    else
                                        failure_callback(false, {
                                            name: ext_name,
                                        });
                                }
                            });
                    });
                }
                let promises = updateUrls
                    .filter((x) => x.url)
                    .map((uurl) =>
                        update_extension(uurl.url, uurl.id, uurl.name),
                    );
                Promise.allSettled(promises).then((plist) => {
                    if (
                        plist.some((x) => x.status == "rejected") &&
                        !(parseInt(badge_display) > 0)
                    ) {
                        badge_display = "?";
                    }
                    chrome.action.setBadgeText(
                        {
                            text: badge_display,
                        },
                        () => {
                            chrome.storage.local.set({
                                badge_display: badge_display,
                            });
                        },
                    );
                    if (completed_callback) completed_callback();
                });
            });
        });
    });
    });
}
