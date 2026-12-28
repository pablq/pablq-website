(function() {

    "use strict";

    var REFRESH_MS = 30000,
        LEAGUES = {
            mlb: { img: "baseball" },
            nhl: { img: "puck" },
            nfl: { img: "football" },
            nba: { img: "basketball" }
        },
        $ = function(id) { return document.getElementById(id); },
        tabs = document.querySelectorAll(".tab, .tile"),
        list = $("games"),
        picker = $("picker"),
        state = {
            league: null,
            games: null,        // games for state.league; null while loading
            failed: false,
            updatedAt: null,
            scores: {},         // "gameId:side" -> last score shown, for change flashes
            teams: {},          // league -> [{ abbr, location, name, color, alt }]
            favorites: read("ls.favorites", {})
        },
        timer = null;

    // Storage (fails quietly in private modes that block it)

    function read(key, fallback) {
        try {
            var value = JSON.parse(localStorage.getItem(key));
            return value === null ? fallback : value;
        } catch (e) {
            return fallback;
        }
    }

    function write(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        } catch (e) { /* not persisted */ }
    }

    // Leagues are always shown by abbreviation: "MLB", "NHL", "NFL", "NBA".
    function abbr(league) {
        return league.toUpperCase();
    }

    function isLeague(league) {
        return Object.prototype.hasOwnProperty.call(LEAGUES, league);
    }

    // Favorites and team colors

    function favoritesFor(league) {
        return state.favorites[league] || [];
    }

    // The favorite playing in this game (the one picked first, if both are).
    function favoriteIn(game) {
        var favs = favoritesFor(state.league),
            rank = function(t) {
                var i = favs.indexOf(t.abbr);
                return i < 0 ? Infinity : i;
            },
            team = rank(game.away) <= rank(game.home) ? game.away : game.home;
        return rank(team) < Infinity ? team : null;
    }

    function findTeam(league, abbr) {
        return (state.teams[league] || []).find(function(t) { return t.abbr === abbr; });
    }

    // Sets --team1/--team2 to a team's primary and secondary colors (CSS derives --c1/--c2).
    function paintTeamColors(node, league, abbr) {
        var team = findTeam(league, abbr),
            valid = function(hex) { return /^[0-9a-f]{6}$/i.test(hex || ""); };

        if (!team || !valid(team.color)) { return node; }
        node.style.setProperty("--team1", "#" + team.color);
        node.style.setProperty("--team2", "#" + (valid(team.alt) ? team.alt : team.color));
        return node;
    }

    function renderFavButton() {
        var button = $("fav-button"),
            favs = favoritesFor(state.league),
            first = findTeam(state.league, favs[0]);

        var name = first ? first.name : favs[0],
            star = el("span", null, favs.length ? "★ " : "☆ ");

        button.classList.toggle("set", favs.length > 0);
        star.setAttribute("aria-hidden", "true");
        button.replaceChildren(star, favs.length ?
            name + (favs.length > 1 ? " +" + (favs.length - 1) : "") :
            "Pick your " + abbr(state.league) + " teams");
        button.setAttribute("aria-label", favs.length ?
            "Your " + abbr(state.league) + " teams: " + name +
                (favs.length > 1 ? " and " + (favs.length - 1) + " more" : "") :
            "Pick your " + abbr(state.league) + " teams");
    }

    function setFavorites(favs) {
        state.favorites[state.league] = favs;
        write("ls.favorites", state.favorites);
        renderFavButton();
        render();
    }

    function openPicker() {
        var teamList = $("team-list"),
            favs = favoritesFor(state.league);

        $("picker-title").textContent = "Your " + abbr(state.league) + " teams";
        teamList.replaceChildren.apply(teamList, (state.teams[state.league] || []).map(function(t) {
            var label = el("label", "team-option"),
                chip = paintTeamColors(el("span", "chip"), state.league, t.abbr),
                box = el("input");

            box.type = "checkbox";
            box.value = t.abbr;
            box.checked = favs.indexOf(t.abbr) > -1;
            label.append(chip, teamName(t), box);
            return label;
        }));
        picker.showModal();
    }

    function bindPicker() {
        $("team-list").addEventListener("change", function(event) {
            var abbr = event.target.value,
                favs = favoritesFor(state.league).filter(function(a) { return a !== abbr; });
            // Keep pick order: when two favorites meet, the first picked sets the stripe.
            setFavorites(event.target.checked ? favs.concat(abbr) : favs);
        });

        $("picker-clear").addEventListener("click", function() {
            $("team-list").querySelectorAll("input").forEach(function(box) {
                box.checked = false;
            });
            setFavorites([]);
        });

        $("fav-button").addEventListener("click", openPicker);
    }

    // Rendering

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) { node.className = className; }
        if (text !== undefined) { node.textContent = text; }
        return node;
    }

    function teamName(team) {
        // Some teams have no city, e.g. location and name are both "Athletics".
        if (team.location === team.name) { return el("span", "name", team.name); }
        var name = el("span", "name", team.location + " ");
        name.appendChild(el("small", null, team.name));
        return name;
    }

    // Each icon carries the SVG plus the original hand-drawn PNGs for notebook mode.
    function setIcon(node, league) {
        var name = "/img/" + LEAGUES[league].img;
        node.style.setProperty("--img", "url(" + name + ".svg)");
        node.style.setProperty("--retro", "url(" + name + ".png)");
        node.style.setProperty("--retro-active", "url(" + name + "_active.png)");
        return node;
    }

    function icon(league) {
        return setIcon(el("span", "icon"), league);
    }

    function isToday(date) {
        return date.toDateString() === new Date().toDateString();
    }

    function startText(game) {
        var start = new Date(game.start),
            time = game.status === "TBD" ? "TBD" :
                start.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

        if (isToday(start)) { return time; }
        return start.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) +
            " · " + time;
    }

    function teamRow(game, side) {
        var team = game[side],
            other = game[side === "away" ? "home" : "away"],
            row = el("div", "row"),
            chip = paintTeamColors(el("span", "chip"), state.league, team.abbr),
            key = game.id + ":" + side,
            score = el("span", "score", team.score === null ? "" : String(team.score));

        if (game.state === "post" && other.winner && !team.winner) {
            row.classList.add("lost");
        }
        if (team.score !== null && key in state.scores && state.scores[key] !== team.score) {
            score.classList.add("changed");
        }
        state.scores[key] = team.score;

        row.append(chip, teamName(team), score);
        return row;
    }

    function card(game) {
        var mine = favoriteIn(game),
            link = el("a", "game"),
            status = el("div", "status"),
            left;

        if (game.state === "in") {
            left = el("span", "live");
            left.append(el("span", "dot"), el("span", "visually-hidden", "Live: "),
                game.status || "Live");
        } else {
            left = el("span", null, game.state === "pre" ? startText(game) : game.status);
        }
        status.appendChild(left);
        if (mine) {
            link.classList.add("mine");
            paintTeamColors(link, state.league, mine.abbr);
        }

        link.href = game.link;
        link.target = "_blank";
        link.rel = "noopener";
        link.append(status, teamRow(game, "away"), teamRow(game, "home"));

        if (game.state !== "pre" && game.notes.length) {
            var notes = el("p", "notes");
            game.notes.forEach(function(note) { notes.appendChild(el("span", null, note)); });
            link.appendChild(notes);
        }
        link.appendChild(el("span", "visually-hidden", " (opens in new tab)"));
        return link;
    }

    function emptyState(headline, detail) {
        var box = el("div", "empty");
        box.append(icon(state.league), el("p", "headline", headline), el("p", "muted", detail));
        return box;
    }

    function groupOf(game) {
        if (favoriteIn(game)) { return "Your teams"; }
        if (game.state === "in") { return "Live"; }
        if (game.state === "post") { return "Final"; }
        return isToday(new Date(game.start)) ? "Later today" : "Upcoming";
    }

    function render() {
        var games = state.games,
            order = ["Your teams", "Live", "Later today", "Upcoming", "Final"],
            groups = {};

        if (games === null) {
            if (state.failed) {
                list.replaceChildren(emptyState("Couldn't reach the scoreboard.",
                    "Retrying in 30 seconds."));
            } else {
                var grid = el("div", "grid");
                grid.setAttribute("aria-label", "Loading " + abbr(state.league) + " scores");
                grid.setAttribute("aria-busy", "true");
                grid.setAttribute("role", "status");
                for (var i = 0; i < 4; i += 1) { grid.appendChild(el("div", "skeleton")); }
                list.replaceChildren(grid);
            }
            return;
        }

        if (!games.length) {
            list.replaceChildren(emptyState("No " + abbr(state.league) + " games today.",
                "Check back tomorrow."));
            return;
        }

        games.slice()
            .sort(function(a, b) { return new Date(a.start) - new Date(b.start); })
            .forEach(function(game) {
                var name = groupOf(game);
                (groups[name] = groups[name] || []).push(game);
            });

        list.replaceChildren.apply(list, order.filter(function(name) {
            return groups[name];
        }).map(function(name) {
            var section = el("section"),
                grid = el("div", "grid");

            groups[name].forEach(function(game) {
                grid.appendChild(card(game));
            });
            section.append(el("h3", "group-title", name), grid);
            return section;
        }));
    }

    function renderMeta() {
        var meta = $("meta"),
            live = (state.games || []).filter(function(g) { return g.state === "in"; }).length,
            parts = [];

        if (state.failed && state.games) {
            parts.push("Update failed · retrying");
        } else if (state.updatedAt) {
            var minutes = Math.floor((Date.now() - state.updatedAt) / 60000);
            parts.push("Updated " + (minutes < 1 ? "just now" : minutes + " min ago"));
        }
        if (live) { parts.push(live + " live"); }

        meta.replaceChildren();
        if (live) { meta.appendChild(el("span", "dot")); }
        meta.append(parts.join(" · "));
    }

    // Data

    function load(league) {
        fetch("/sports/" + league)
            .then(function(res) {
                if (!res.ok) { throw new Error(res.status); }
                return res.json();
            })
            .then(function(games) {
                if (league !== state.league) { return; }
                state.games = games;
                state.failed = false;
                state.updatedAt = Date.now();
                render();
                renderMeta();
                announceOnce(summary(games));
            })
            .catch(function() {
                if (league !== state.league) { return; }
                // Keep scores already on screen; the next poll will replace them.
                state.failed = true;
                if (state.games === null) { render(); }
                renderMeta();
                announceOnce("Couldn't reach the scoreboard. Retrying in 30 seconds.");
            });
    }

    // Screen readers hear one line when a sport loads, not every 30-second refresh.
    function announceOnce(text) {
        if (state.announced) { return; }
        state.announced = true;
        $("announcer").textContent = text;
    }

    function summary(games) {
        var live = games.filter(function(g) { return g.state === "in"; }).length;
        if (!games.length) { return "No " + abbr(state.league) + " games today."; }
        return abbr(state.league) + ": " + games.length +
            (games.length === 1 ? " game" : " games") + (live ? ", " + live + " live." : ".");
    }

    function select(league) {
        var hero = $("hero-icon");

        state.league = league;
        state.games = null;
        state.failed = false;
        state.updatedAt = null;
        state.announced = false;
        $("announcer").textContent = "";

        tabs.forEach(function(tab) {
            if (tab.hash === "#" + league) {
                tab.setAttribute("aria-current", "page");
            } else {
                tab.removeAttribute("aria-current");
            }
        });

        $("league-title").textContent = abbr(league);
        document.title = abbr(league) + " · Latest Scores";
        setIcon(hero, league);
        hero.classList.remove("wiggle");
        void hero.offsetWidth; // restart the animation
        hero.classList.add("wiggle");

        renderFavButton();
        render();
        renderMeta();
        load(league);

        clearInterval(timer);
        timer = setInterval(function() {
            if (!document.hidden) { load(league); }
            renderMeta();
        }, REFRESH_MS);
    }

    // Nothing loads until a sport is picked: a link such as /#nhl opens that
    // sport directly; otherwise the page shows the four sport tiles.
    // moveFocus: after a tile, tab or title click, send focus to the new
    // view so keyboard and screen reader users aren't left on a hidden element.
    function route(moveFocus) {
        var league = location.hash.slice(1);

        document.body.classList.toggle("picking", !isLeague(league));
        if (isLeague(league)) {
            select(league);
            if (moveFocus === true) { $("league-title").focus(); }
        } else {
            if (moveFocus === true) { document.querySelector(".tile").focus(); }
            showTiles();
            // The title links to "#"; drop the bare "#" from the address.
            if (location.href.indexOf("#") !== -1) {
                history.replaceState(null, "", location.pathname + location.search);
            }
        }
    }

    function showTiles() {
        clearInterval(timer);
        state.league = null;
        state.games = null;
        tabs.forEach(function(tab) { tab.removeAttribute("aria-current"); });
        document.title = "Latest Scores";
    }

    window.addEventListener("hashchange", function() { route(true); });

    document.addEventListener("visibilitychange", function() {
        if (!document.hidden && state.league) { load(state.league); }
    });

    $("today").textContent = new Date().toLocaleDateString([], {
        weekday: "short",
        month: "short",
        day: "numeric"
    });

    fetch("/data/teams.json")
        .then(function(res) { return res.json(); })
        .then(function(teams) {
            state.teams = teams;
            renderFavButton();
            if (state.games) { render(); }
        })
        .catch(function() { /* picker and team colors stay empty */ });

    // Easter egg: the old favicon in the footer brings back the original
    // hand-drawn sketches (and favicon) this site started with.
    function bindNotebookMode() {
        var relic = $("relic");

        tabs.forEach(function(tab) {
            setIcon(tab.querySelector(".icon"), tab.hash.slice(1));
        });

        relic.addEventListener("click", function() {
            var on = document.documentElement.classList.toggle("notebook");
            relic.setAttribute("aria-pressed", String(on));
            $("favicon").href = on ? "/favicon.ico" : "/favicon.svg";
            $("favicon").type = on ? "image/x-icon" : "image/svg+xml";
            toast(on ?
                "✏️ The original sketches, back from the notebook." :
                "Back to the present.");
        });
    }

    function toast(text) {
        var old = document.querySelector(".toast"),
            node = el("div", "toast", text);
        if (old) { old.remove(); }
        node.setAttribute("role", "status");
        document.body.appendChild(node);
        setTimeout(function() { node.remove(); }, 3200);
    }

    bindNotebookMode();
    bindPicker();
    route();

}());
