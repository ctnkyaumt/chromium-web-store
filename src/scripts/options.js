// Installs the given extensions and nothing else. Each entry is resolved on its
// own so an install never triggers updates for unrelated installed extensions.
function install_extension_list(extList, status_node) {
    let set_status = (msg) => {
        if (status_node) status_node.textContent = msg;
    };
    if (!extList.length) {
        set_status("");
        return;
    }
    set_status(
        chrome.i18n.getMessage("options_curatedInstalling", "" + extList.length)
    );
    let failed = [];
    Promise.allSettled(
        extList.map((ext) =>
            resolveExtensionCrx(ext).then(
                (info) => promptInstall(info.crx_url, info.is_webstore),
                (err) => {
                    console.error(`Cannot install [${ext.id}]:`, err);
                    failed.push(ext.name);
                }
            )
        )
    ).then(() => {
        set_status(
            failed.length
                ? chrome.i18n.getMessage(
                      "options_curatedInstallFailed",
                      failed.join(", ")
                  )
                : ""
        );
    });
}

function load_curated_extensions(installed_extensions) {
    var listdiv = document.getElementById("curated_extensions");
    var status_node = document.getElementById("curated_status");
    var checkboxes = new Map();
    CURATED_EXTENSIONS.forEach(function (ext) {
        let is_installed =
            installed_extensions.includes(ext.id) ||
            (ext.aliasIds &&
                ext.aliasIds.some((aid) => installed_extensions.includes(aid)));
        let div = document.createElement("div");
        let label = document.createElement("label");
        let input = document.createElement("input");
        let span = document.createElement("span");
        input.setAttribute("type", "checkbox");
        input.setAttribute("id", "curated_" + ext.id);
        if (is_installed || ext.unavailable) {
            input.disabled = true;
            label.classList.add("disabled");
            label.setAttribute(
                "title",
                chrome.i18n.getMessage(
                    is_installed
                        ? "options_curatedInstalledTooltip"
                        : "options_curatedUnavailableTooltip"
                )
            );
        } else {
            checkboxes.set(input, ext);
        }
        span.textContent = ext.name;
        label.appendChild(input);
        label.appendChild(span);
        div.appendChild(label);
        listdiv.appendChild(div);
    });

    function to_ext_entry(ext) {
        return {
            name: ext.name,
            id: ext.id,
            updateUrl: ext.updateUrl || googleUpdateUrl,
            version: "0",
        };
    }
    document.getElementById("curated_install_button").onclick = () => {
        install_extension_list(
            Array.from(checkboxes)
                .filter(([input, _]) => input.checked)
                .map(([_, ext]) => to_ext_entry(ext)),
            status_node
        );
    };
    document.getElementById("curated_install_all_button").onclick = () => {
        install_extension_list(
            Array.from(checkboxes.values()).map(to_ext_entry),
            status_node
        );
    };
}

function load_manual_update_check() {
    var button = document.getElementById("check_updates_button");
    var status_node = document.getElementById("check_updates_status");
    button.onclick = () => {
        button.disabled = true;
        status_node.textContent = chrome.i18n.getMessage(
            "popup_checkingForUpdates"
        );
        let found = 0;
        checkForUpdates(
            function (
                updateCheck,
                installed_versions,
                appid,
                updatever,
                is_webstore
            ) {
                found++;
                promptInstall(updateCheck["@codebase"], is_webstore);
            },
            null,
            function () {
                button.disabled = false;
                status_node.textContent = found
                    ? chrome.i18n.getMessage(
                          "options_updatesFound",
                          "" + found
                      )
                    : chrome.i18n.getMessage("popup_allUpToDate");
            }
        );
    };
}

function load_options() {
    var maindiv = document.getElementById("updatetoggle");
    var default_options = { ...DEFAULT_MANAGEMENT_OPTIONS };
    chrome.management.getAll(function (all_extensions) {
        // curated list needs every installed id, not just auto-updating ones
        installed_extensions = all_extensions.map((ex) => ex.id);
        load_curated_extensions(installed_extensions);
        load_manual_update_check();
        let e = all_extensions.filter(
            (ex) =>
                ex.updateUrl ||
                CURATED_EXTENSIONS.some(
                    (c) =>
                        (c.id == ex.id || c.aliasIds?.includes(ex.id)) &&
                        c.updateUrl,
                ),
        );
        e.forEach(function (ex) {
            let uUrl =
                ex.updateUrl ||
                CURATED_EXTENSIONS.find(
                    (c) => c.id == ex.id || c.aliasIds?.includes(ex.id),
                )?.updateUrl;
            label = document.createElement("label");
            label.setAttribute(
                "title",
                chrome.i18n.getMessage("options_neverCheckTooltip"),
            );
            span = document.createElement("span");
            div = document.createElement("div");
            img = document.createElement("img");
            input = document.createElement("input");
            input.setAttribute("type", "checkbox");
            input.setAttribute("id", ex.id);
            if (
                uUrl &&
                Array.from(store_extensions.keys()).some(
                    (x) =>
                        x.test(uUrl) && store_extensions.get(x).ignore,
                )
            ) {
                input.checked = true;
                input.disabled = true;
            }
            img.setAttribute("alt", ex.name);
            if (ex.icons)
                img.setAttribute(
                    "src",
                    "chrome://extension-icon/" +
                        ex.id +
                        "/" +
                        ex.icons[0].size +
                        "/0",
                );
            else
                img.setAttribute(
                    "src",
                    "chrome://extension-icon/" + ex.id + "/16/0",
                );
            span.innerHTML = ex.name;
            label.appendChild(input);
            label.appendChild(img);
            label.appendChild(span);
            div.appendChild(label);
            maindiv.appendChild(div);
            default_options[ex.id] = false;
        });
        document.getElementById("import_export_list").value = e
            .map((ex) => {
                let uUrl =
                    ex.updateUrl ||
                    CURATED_EXTENSIONS.find(
                        (c) => c.id == ex.id || c.aliasIds?.includes(ex.id),
                    )?.updateUrl;
                for (const [re, updaterOptions] of store_extensions) {
                    if (re.test(uUrl)) {
                        if (!updaterOptions.ignore)
                            return ex.name + "|" + ex.id;
                        else return ex.name;
                    }
                }
                return ex.name + "|" + ex.id + "|" + uUrl;
            })
            .join("\r\n");
        document.getElementById("import_all_button").onclick = (event) => {
            let extList = [];
            for (const m of document
                .getElementById("import_export_list")
                .value.matchAll(/^(.*)\|([a-z]{32})(?:\||$)(.*)$/gim)) {
                if (!event.ctrlKey && installed_extensions.includes(m[2]))
                    continue;
                if (m[3])
                    extList.push({
                        name: m[1],
                        id: m[2],
                        updateUrl: m[3],
                        version: "0",
                    });
                else
                    extList.push({
                        name: m[1],
                        id: m[2],
                        updateUrl: googleUpdateUrl,
                        version: "0",
                    });
            }
            install_extension_list(extList);
        };
        chrome.storage.sync.get(default_options, function (stored_values) {
            stored_values["ignored_extensions"] = [];
            chrome.storage.managed.get(stored_values, function (items) {
                items.ignored_extensions.forEach((ignored_appid) => {
                    if (ignored_appid in items) items[ignored_appid] = true;
                });
                delete items.ignored_extensions;
                for (const [setting, value] of Object.entries(items)) {
                    let node = document.getElementById(setting);
                    if (node) {
                        if (node.type == "checkbox") {
                            if (!node.checked) node.checked = value;
                            node.addEventListener("change", (e) => {
                                const checked = e.target.checked;
                                chrome.storage.sync.set(
                                    {
                                        [e.target.id]: checked,
                                    },
                                    function () {
                                        if (chrome.runtime.lastError) {
                                            node.checked = !checked;
                                        }
                                    },
                                );
                            });
                        } else {
                            node.value = value;
                            node.addEventListener("input", (e) => {
                                const val = parseInt(e.target.value) || 60;
                                chrome.storage.sync.set(
                                    {
                                        [e.target.id]: Math.max(1, val),
                                    },
                                    function () {
                                        if (chrome.runtime.lastError) {
                                            node.value = "60";
                                        }
                                    },
                                );
                            });
                        }
                    }
                }
                // the interval is stored in minutes but edited in days
                let days_node = document.getElementById(
                    "update_period_in_days"
                );
                if (days_node) {
                    days_node.value = Math.max(
                        1,
                        Math.round(
                            items.update_period_in_minutes / MINUTES_PER_DAY
                        )
                    );
                    days_node.addEventListener("input", (e) => {
                        const days = Math.max(1, parseInt(e.target.value) || 1);
                        chrome.storage.sync.set(
                            {
                                update_period_in_minutes:
                                    days * MINUTES_PER_DAY,
                            },
                            function () {
                                if (chrome.runtime.lastError)
                                    days_node.value = "1";
                            }
                        );
                    });
                }
                document.querySelectorAll("label.sub").forEach((node) => {
                    const target_node = node;
                    let checkbox_input =
                        target_node.previousElementSibling.getElementsByTagName(
                            "input",
                        )[0];
                    checkbox_input.addEventListener("change", (e) => {
                        if (e.target.checked) {
                            target_node.classList.remove("disabled");
                            for (let input of target_node.getElementsByTagName(
                                "input",
                            ))
                                input.disabled = false;
                        } else {
                            target_node.classList.add("disabled");
                            for (let input of target_node.getElementsByTagName(
                                "input",
                            ))
                                input.disabled = true;
                        }
                    });
                    if (!checkbox_input.checked) {
                        target_node.classList.add("disabled");
                        for (let input of target_node.getElementsByTagName(
                            "input",
                        ))
                            input.disabled = true;
                    }
                });
            });
        });
    });
}

document.addEventListener("DOMContentLoaded", load_options);
