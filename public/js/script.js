(function() {

    "use strict";

    var REFRESH_MS = 30000,
        leagueNames = { mlb: "Baseball", nhl: "Hockey", nfl: "Football", nba: "Basketball" },
        buttons = document.querySelectorAll(".sport"),
        results = document.getElementById("results"),
        title = document.getElementById("results-title"),
        updated = document.getElementById("updated"),
        list = document.getElementById("games"),
        current = null,
        timer = null;

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) { node.className = className; }
        if (text) { node.textContent = text; }
        return node;
    }

    // ESPN marks winners with "^" and pads with runs of spaces.
    function tidy(text) {
        return String(text).replace(/\^/g, "").replace(/\s+/g, " ").trim();
    }

    function renderSkeleton() {
        list.replaceChildren();
        for (var i = 0; i < 4; i += 1) {
            list.appendChild(el("li", "game skeleton"));
        }
    }

    function renderMessage(text) {
        list.replaceChildren(el("li", "game message", text));
    }

    function renderGames(games) {
        if (!games.length) {
            renderMessage("No games today.");
            return;
        }

        list.replaceChildren.apply(list, games.map(function(game) {
            var li = el("li", "game"),
                link = el("a");

            if (game.headline.indexOf("Chicago") > -1) {
                li.classList.add("chicago");
            }

            link.href = game.link;
            link.target = "_blank";
            link.rel = "noopener";
            link.appendChild(el("p", "headline", tidy(game.headline)));

            for (var i = 1; i <= game.lineCount; i += 1) {
                if (game["p" + i]) {
                    link.appendChild(el("p", "detail", tidy(game["p" + i])));
                }
            }

            li.appendChild(link);
            return li;
        }));
    }

    function load(league, isRefresh) {
        fetch("/sports/" + league)
            .then(function(res) {
                if (!res.ok) { throw new Error(res.status); }
                return res.json();
            })
            .then(function(games) {
                if (league !== current) { return; }
                renderGames(games);
                updated.textContent = "Updated " + new Date().toLocaleTimeString([], {
                    hour: "numeric",
                    minute: "2-digit"
                });
            })
            .catch(function() {
                if (league !== current) { return; }
                // Keep scores already on screen; a later poll will replace them.
                if (isRefresh) {
                    updated.textContent = "Update failed · retrying";
                    return;
                }
                renderMessage("Couldn't load scores. Trying again shortly.");
            });
    }

    function markPressed(league) {
        buttons.forEach(function(button) {
            button.setAttribute("aria-pressed", String(button.dataset.league === league));
        });
    }

    function reset() {
        clearInterval(timer);
        timer = null;
        current = null;
        results.hidden = true;
        markPressed(null);
    }

    function select(league) {
        if (!Object.prototype.hasOwnProperty.call(leagueNames, league)) {
            reset();
            return;
        }

        current = league;
        markPressed(league);

        results.hidden = false;
        title.textContent = leagueNames[league];
        updated.textContent = "";
        renderSkeleton();
        load(league);

        clearInterval(timer);
        timer = setInterval(function() {
            if (!document.hidden) { load(league, true); }
        }, REFRESH_MS);
    }

    buttons.forEach(function(button) {
        button.addEventListener("click", function() {
            var league = button.dataset.league;
            // Setting the hash to its current value fires no hashchange.
            if (location.hash.slice(1) === league) {
                select(league);
            } else {
                location.hash = league;
            }
        });
    });

    window.addEventListener("hashchange", function() {
        select(location.hash.slice(1));
    });

    document.getElementById("today").textContent = new Date().toLocaleDateString([], {
        weekday: "long",
        month: "long",
        day: "numeric"
    });

    select(location.hash.slice(1));

}());
